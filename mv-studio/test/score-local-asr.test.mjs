import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createScoreAssist } from '../score-assist.mjs';
import { createMaterialStore, MATERIAL_LIMITS } from '../materials.mjs';
import { createMediaProcessing } from '../media-processing.mjs';
import { CANVAS_ASR_ENGINE, CANVAS_AUDIO_LIMITS, canvasAsrEngine } from '../canvas-audio-tools.mjs';
import { mediaTools } from '../runtime-config.mjs';
import { inspectWav } from '../score-asr.mjs';

const { ffmpeg, ffprobe } = mediaTools();
const { probe } = createMediaProcessing({ ffmpeg, ffprobe });
const offline = { MV_DISABLE_MODELS: '1', MV_SCORE_ASSIST: '0' };
const request = (materialId) => ({ task: 'asr', provider: 'local', materialId });
const ready = {
  status: 'ready',
  engine: CANVAS_ASR_ENGINE,
  duration: 1,
  language: 'zh',
  language_probability: 0.99,
  text: '桂花开了。',
  segments: [
    { start: 0.1, end: 0.65, text: '桂花' },
    { start: 0.6, end: 1, text: '开了。' },
  ],
};

function fixture(t) {
  const data = fs.mkdtempSync(path.join(tmpdir(), 'score-local-test-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const materials = createMaterialStore({ data, probe });
  const forbidden = () => assert.fail('local requests must not use cloud services or their quota');
  const make = (options = {}) =>
    createScoreAssist({
      data,
      materials,
      ffmpeg,
      environment: offline,
      fetchImpl: forbidden,
      usage: { check: forbidden, run: forbidden },
      ...options,
    });
  async function register({ speech, padded = false, silent = false, duration = 1 } = {}) {
    const filename = path.join(data, randomUUID() + '.mp4');
    execFileSync(
      ffmpeg,
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=128x96:r=15',
        ...(speech
          ? ['-i', speech]
          : [
              '-f',
              'lavfi',
              '-i',
              silent ? 'anullsrc=r=16000:cl=mono' : 'sine=frequency=440:sample_rate=16000',
            ]),
        '-t',
        String(duration),
        '-c:v',
        'mpeg4',
        '-c:a',
        'aac',
        '-shortest',
        filename,
      ],
      { timeout: 20000 }
    );
    const bytes = fs.readFileSync(filename);
    const free = Buffer.alloc(padded ? CANVAS_AUDIO_LIMITS.assetBytes : 0);
    if (padded) {
      free.writeUInt32BE(free.length);
      free.write('free', 4);
    }
    return materials.upload('sample.mp4', Buffer.concat([bytes, free]));
  }
  return { data, make, materials, register };
}

test('local Whisper accepts a registered >16 MB video, extracts privately, shares requests and persists only text', async (t) => {
  const f = fixture(t);
  const clip = await f.register({ padded: true });
  assert.ok(clip.bytes > CANVAS_AUDIO_LIMITS.assetBytes && clip.bytes < MATERIAL_LIMITS.video);
  let count = 0,
    audioPath,
    observed;
  const api = f.make({
    localWorkerRunner: async ({ audioFile, maxBytes, maxSeconds }) => {
      count++;
      audioPath = audioFile;
      observed = { maxBytes, maxSeconds, ...inspectWav(fs.readFileSync(audioFile), 60) };
      return ready;
    },
  });
  assert.deepEqual(api.capabilities(), { ark: false, ali: false, asr: false, localAsr: true });
  const req = request(clip.id);
  assert.deepEqual(await api.submit(req, true), { cached: false });
  const [a, b] = await Promise.all([api.submit(req), api.submit({ ...req, time: 0.8 })]);
  assert.deepEqual(a, b);
  assert.equal(count, 1);
  assert.equal(observed.maxBytes, 16_000_000);
  assert.equal(observed.maxSeconds, 60);
  assert.equal(observed.silent, false);
  assert.ok(observed.seconds >= 0.9 && observed.seconds <= clip.duration);
  assert.equal(fs.existsSync(audioPath), false);
  assert.equal(a.cached, false);
  assert.equal(a.provider, 'local');
  assert.equal(a.result.text, ready.text);
  assert.equal(a.result.model, CANVAS_ASR_ENGINE);
  assert.deepEqual(a.result.segments, [
    { start: 0.1, end: 0.6, text: '桂花' },
    { ...ready.segments[1], end: Math.min(1, observed.seconds) },
  ]);
  assert.deepEqual(f.materials.get(clip.id), clip);
  const cache = path.join(f.data, 'score-assist');
  assert.equal(fs.readdirSync(cache).length, 1);
  assert.doesNotMatch(
    fs.readFileSync(path.join(cache, fs.readdirSync(cache)[0]), 'utf8'),
    /\.mp4|\.wav|WHISPER|base64/
  );
  const reopened = f.make({ environment: { ...offline, MV_ASR_PYTHON: path.join(f.data, 'missing') } });
  assert.equal(reopened.capabilities().localAsr, false);
  assert.deepEqual(await reopened.submit(req, true), { ...a, cached: true });
  assert.deepEqual(await reopened.submit({ ...req, provider: 'ali' }, true), { cached: false });
  await assert.rejects(reopened.submit({ ...req, provider: 'ali' }), { status: 403 });
  f.materials.remove(clip.id);
  await assert.rejects(reopened.submit(req, true), { status: 404 });
});

test('missing Whisper and invalid local inputs do not extract or route to another model', async (t) => {
  const f = fixture(t),
    id = randomUUID();
  const material = { id, kind: 'video', bytes: MATERIAL_LIMITS.video, duration: 60, sha256: 'e'.repeat(64) };
  const api = f.make({
    materials: { asset: (key) => (key === id ? { material } : null) },
    environment: { ...offline, MV_ASR_PYTHON: path.join(f.data, 'missing') },
    extractAudio: () => assert.fail('unexpected extraction'),
  });
  assert.equal(api.capabilities().localAsr, false);
  await assert.rejects(api.submit(request(id)), { status: 503 });
  await assert.rejects(api.submit(request('../file.mp4')), { status: 400 });
  await assert.rejects(api.submit({ ...request(id), task: 'cue', approved: true }), { status: 400 });
  await assert.rejects(api.submit(request(randomUUID())), { status: 404 });
  for (const [key, value, status] of [
    ['kind', 'audio', 404],
    ['bytes', 80_000_001, 413],
    ['bytes', 0, 413],
    ['duration', 60.001, 400],
    ['duration', NaN, 400],
  ]) {
    const previous = material[key];
    material[key] = value;
    await assert.rejects(api.submit(request(id)), { status });
    material[key] = previous;
  }
});

test('failed local ASR is retryable, different jobs are bounded and silence has no fabricated cues', async (t) => {
  const f = fixture(t);
  const first = await f.register(),
    second = await f.register({ silent: true });
  let count = 0;
  const api = f.make({
    localWorkerRunner: async () => {
      count++;
      if (count === 1) throw Error('private worker error');
      return { status: 'empty' };
    },
  });
  const job = api.submit(request(first.id));
  await assert.rejects(api.submit(request(second.id)), { status: 429 });
  await assert.rejects(job, (e) => e.status === 422 && !e.message.includes('private'));
  assert.deepEqual(fs.readdirSync(path.join(f.data, 'score-assist')), []);
  const empty = { text: '', segments: [], model: CANVAS_ASR_ENGINE };
  assert.deepEqual((await api.submit(request(first.id))).result, empty);
  assert.deepEqual((await api.submit(request(second.id))).result, empty);
  assert.equal(count, 2);
});

test('coincident starts preserve untimed text without creating invalid captions', async (t) => {
  const f = fixture(t),
    clip = await f.register();
  const api = f.make({
    localWorkerRunner: async () => ({
      ...ready,
      segments: ready.segments.map((s) => ({ ...s, start: 0.1 })),
    }),
  });
  assert.deepEqual((await api.submit(request(clip.id))).result, {
    text: ready.text,
    segments: [],
    model: CANVAS_ASR_ENGINE,
  });
});

if (process.env.MV_ASR_TEST_FIXTURES) {
  test(
    'real local Whisper transcribes a registered video offline and reopens from cache',
    { timeout: 180000 },
    async (t) => {
      const f = fixture(t),
        speech = path.join(process.env.MV_ASR_TEST_FIXTURES, 'command.wav');
      const api = f.make({
        environment: {
          ...offline,
          MV_ASR_PYTHON: process.env.MV_ASR_PYTHON,
          MV_ASR_MODEL: process.env.MV_ASR_MODEL,
          MV_ASR_VARIANT: process.env.MV_ASR_VARIANT,
        },
      });
      if (!fs.existsSync(speech) || !api.capabilities().localAsr)
        return t.skip('本机 Whisper 或语音样本未就绪');
      const clip = await f.register({ speech, duration: 60 });
      const answer = await api.submit(request(clip.id));
      assert.equal(answer.result.model, canvasAsrEngine(process.env.MV_ASR_VARIANT || 'base'));
      assert.ok(answer.result.text.trim().length > 0);
      assert.ok(answer.result.segments.length);
      assert.ok(
        answer.result.segments.every(
          ({ start, end, text }) => start >= 0 && end > start && end <= clip.duration && text.trim()
        )
      );
      assert.deepEqual(
        await f
          .make({ environment: { ...offline, MV_ASR_VARIANT: process.env.MV_ASR_VARIANT } })
          .submit(request(clip.id), true),
        { ...answer, cached: true }
      );
    }
  );
}

test('score cache keys, silent results and persisted transcripts distinguish base and small', async (t) => {
  const f = fixture(t),
    clip = await f.register(),
    silent = await f.register({ silent: true });
  let calls = 0;
  const make = (variant) =>
    f.make({
      environment: { ...offline, MV_ASR_VARIANT: variant },
      localWorkerRunner: async ({ engine }) => {
        calls++;
        return { ...ready, engine };
      },
    });
  const base = make('base'),
    small = make('small');
  assert.equal((await base.submit(request(clip.id))).result.model, CANVAS_ASR_ENGINE);
  assert.deepEqual(await small.submit(request(clip.id), true), { cached: false });
  const second = await small.submit(request(clip.id));
  assert.equal(second.result.model, canvasAsrEngine('small'));
  assert.equal(second.cached, false);
  assert.equal((await make('base').submit(request(clip.id), true)).result.model, CANVAS_ASR_ENGINE);
  assert.deepEqual(await make('small').submit(request(clip.id), true), { ...second, cached: true });
  assert.equal((await small.submit(request(silent.id))).result.model, canvasAsrEngine('small'));
  assert.equal(calls, 2);
});
