import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mediaTools } from '../runtime-config.mjs';
import { createScoreAssist, sampleTimes } from '../score-assist.mjs';
import { createTextUsage } from '../text-usage.mjs';

const enabled = {
  MV_SCORE_ASSIST: '1',
  MV_SCORE_ARK_KEY: 'fixture-ark',
  MV_SCORE_BAILIAN_KEY: 'fixture-ali',
};
const jpeg = Buffer.from([255, 216, 255, 224, 255, 217]);
const transcript = { task: 'asr', provider: 'ali' };
const blocked = (e) => e.status === 409 && e.uncertain === true && e.retryBlocked === true;
const cueReply = () =>
  Response.json({
    choices: [
      {
        finish_reason: 'stop',
        message: {
          content: JSON.stringify({ kind: null, time: null, description: '画面中没有完整动作。' }),
        },
      },
    ],
  });

function sound() {
  const wav = Buffer.alloc(32044);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  wav.writeInt16LE(12, 44);
  return wav;
}

function fixture(t, limits = {}) {
  const data = fs.mkdtempSync(path.join(tmpdir(), 'score-assist-test-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const material = { id: randomUUID(), kind: 'video', duration: 5, sha256: 'a'.repeat(64) };
  const asset = { file: path.join(data, 'sample.mp4'), material };
  const request = { materialId: material.id, task: 'cue', provider: 'ark', time: 2.125, approved: true };
  const calls = [],
    frames = [],
    audio = [];
  const usage = createTextUsage({ data, environment: limits });
  const config = {
    data,
    usage,
    environment: enabled,
    ffmpeg: 'ffmpeg',
    materials: { asset: (id) => (id === material.id ? asset : null) },
    readFrame: async (ffmpeg, file, time, signal) => {
      frames.push({ file, time, signal });
      return jpeg;
    },
    extractAudio: async (ffmpeg, file, duration) => {
      audio.push({ file, duration });
      return sound();
    },
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push({ url, body });
      return body.input
        ? Response.json({ output: { sentence: { text: '测试。', begin_time: 100, end_time: 850 } } })
        : cueReply();
    },
  };
  const make = (overrides) => createScoreAssist({ ...config, ...overrides });
  return { data, asset, material, request, calls, frames, audio, usage, make, api: make() };
}

// Reopen from a fresh Node process with neither media readers nor provider access.
function replay(f, request) {
  const moduleUrl = new URL('../score-assist.mjs', import.meta.url).href;
  const code = `
    import {createScoreAssist} from ${JSON.stringify(moduleUrl)};
    const {data,asset,request,environment}=JSON.parse(process.argv[1]);
    const forbidden=()=>{throw Error('cache miss');};
    const api=createScoreAssist({data,environment,materials:{asset:()=>asset},
      usage:{check:forbidden,run:forbidden},readFrame:forbidden,extractAudio:forbidden,fetchImpl:forbidden});
    try { process.stdout.write(JSON.stringify(await api.submit(request))); }
    catch(e) { process.stdout.write(JSON.stringify({status:e.status,uncertain:e.uncertain,retryBlocked:e.retryBlocked})); }
  `;
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        code,
        JSON.stringify({ data: f.data, asset: f.asset, request, environment: enabled }),
      ],
      { encoding: 'utf8', env: {}, timeout: 10000 }
    )
  );
}

test('opt-in and service-specific keys are required, and global model disable wins', async (t) => {
  const f = fixture(t);
  for (const environment of [
    {},
    { ...enabled, MV_SCORE_ASSIST: '0' },
    { ...enabled, MV_DISABLE_MODELS: '1' },
    { MV_SCORE_ASSIST: '1', ARK_API_KEY: 'unrelated', DASHSCOPE_API_KEY: 'unrelated' },
  ]) {
    const api = f.make({ environment });
    assert.deepEqual(api.capabilities(), { ark: false, ali: false, asr: false, localAsr: false });
    await assert.rejects(api.submit(f.request), { status: 503 });
    await assert.rejects(api.submit({ ...f.request, ...transcript }), { status: 503 });
  }
  assert.deepEqual(f.make({ environment: { ...enabled, MV_SCORE_ARK_KEY: '' } }).capabilities(), {
    ark: false,
    ali: true,
    asr: true,
    localAsr: false,
  });
  assert.deepEqual(f.make({ environment: { ...enabled, MV_SCORE_BAILIAN_KEY: '' } }).capabilities(), {
    ark: true,
    ali: false,
    asr: false,
    localAsr: false,
  });
  assert.equal(f.frames.length + f.audio.length + f.calls.length + f.usage.status().usedTotal, 0);
});

test('requires explicit consent, whitelisted task and provider, and a valid local video before extraction', async (t) => {
  const f = fixture(t);
  for (const approved of [undefined, false, 1, 'true']) {
    await assert.rejects(f.api.submit({ ...f.request, approved }), { status: 403 });
  }
  for (const patch of [
    { task: 'generate' },
    { provider: 'toString' },
    { provider: 'https://example.invalid' },
    { task: 'asr', provider: 'ark' },
    { materialId: '../sample.mp4' },
    { time: -1 },
    { time: 5.1 },
    { time: NaN },
    { time: '1' },
    { time: undefined },
  ])
    await assert.rejects(f.api.submit({ ...f.request, ...patch }), { status: 400 });
  await assert.rejects(f.api.submit({ ...f.request, materialId: randomUUID() }), { status: 404 });
  f.material.kind = 'audio';
  await assert.rejects(f.api.submit(f.request), { status: 404 });
  f.material.kind = 'video';
  for (const duration of [0.099, 60.001, NaN]) {
    f.material.duration = duration;
    await assert.rejects(f.api.submit(f.request), { status: 400 });
  }
  assert.equal(f.frames.length + f.audio.length + f.calls.length + f.usage.status().usedTotal, 0);
});

test('samples around the playhead, preserving an off-grid selection near a cut and clipping to the available frames', async (t) => {
  assert.deepEqual(sampleTimes(2.125, 5), [1.125, 1.625, 2.125, 2.625, 3.125]);
  assert.deepEqual(sampleTimes(0.123, 5), [0, 0.123, 0.5, 1, 1.5, 2]);
  assert.deepEqual(sampleTimes(5, 5), [2.966, 3.466, 3.966, 4.466, 4.966]);
  const short = sampleTimes(0.05, 0.1);
  assert.ok(short.includes(0.05) && short.length >= 3 && short.at(-1) < 0.1);
  assert.deepEqual(
    short,
    [...new Set(short)].sort((a, b) => a - b)
  );
  const f = fixture(t);
  await f.api.submit({ ...f.request, time: 0.123 });
  assert.deepEqual(
    f.frames.map((frame) => frame.time),
    [0, 0.123, 0.5, 1, 1.5, 2]
  );
  assert.ok(f.frames.every((frame) => frame.file === f.asset.file && frame.signal instanceof AbortSignal));
  assert.equal(f.audio.length, 0);
  assert.equal(f.calls.length, 1);
});

test('identical concurrent requests cost one attempt, with a durable cross-process cache keyed by source, provider and samples', async (t) => {
  const f = fixture(t);
  const [a, b] = await Promise.all([f.api.submit(f.request), f.api.submit({ ...f.request })]);
  assert.deepEqual(a, b);
  assert.equal(a.cached, false);
  assert.equal(f.frames.length, 5);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(replay(f, f.request), { ...a, cached: true });
  await assert.rejects(f.api.submit({ ...f.request, approved: false }), { status: 403 });
  assert.equal(f.usage.status().usedTotal, 1);
  await f.api.submit({ ...f.request, provider: 'ali' });
  await f.api.submit({ ...f.request, time: 3 });
  f.material.sha256 = 'b'.repeat(64);
  await f.api.submit(f.request);
  assert.equal(f.calls.length, 4);
  assert.equal(f.usage.status().usedTotal, 4);
  for (const file of fs.readdirSync(path.join(f.data, 'score-assist'))) {
    assert.match(file, /^[a-f0-9]{64}\.json$/);
    assert.doesNotMatch(
      fs.readFileSync(path.join(f.data, 'score-assist', file), 'utf8'),
      /fixture-|base64|sample\.mp4/
    );
  }
});

test('a second instance cannot bill the same operation while the first is in flight', async (t) => {
  const f = fixture(t);
  let release, started;
  const entered = new Promise((resolve) => {
    started = resolve;
  });
  const first = f.make({
    fetchImpl: () =>
      new Promise((resolve) => {
        release = resolve;
        started();
      }),
  });
  const submission = first.submit(f.request);
  await entered;
  try {
    assert.ok(blocked(replay(f, f.request)));
    await assert.rejects(f.api.submit(f.request), blocked);
  } finally {
    release(cueReply());
  }
  await submission;
  assert.equal((await f.api.submit(f.request)).cached, true);
  assert.equal(f.calls.length, 0);
  assert.equal(f.usage.status().usedTotal, 1);
});

test('a slower extractor rechecks the shared cache after another worker finishes the same operation', async (t) => {
  const f = fixture(t);
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const slow = f.make({
    readFrame: async () => {
      await gate;
      return jpeg;
    },
  });
  const delayed = slow.submit(f.request);
  const first = await f.api.submit(f.request);
  release();
  assert.equal(first.cached, false);
  assert.deepEqual(await delayed, { ...first, cached: true });
  assert.equal(f.calls.length, 1);
  assert.equal(f.usage.status().usedTotal, 1);
});

test('local-only lookup does not extract or transmit anything, even after restart with both keys removed', async (t) => {
  const f = fixture(t);
  const offline = f.make({ environment: {} });
  assert.deepEqual(await offline.submit({ ...f.request, approved: false }, true), { cached: false });
  assert.equal(f.frames.length, 0);
  assert.equal(f.calls.length, 0);
  const first = await f.api.submit(f.request);
  assert.deepEqual(await offline.submit({ ...f.request, approved: false }, true), { ...first, cached: true });
  assert.equal(f.calls.length, 1);
  assert.equal(f.usage.status().usedTotal, 1);
});

test('silent PCM produces an empty transcript without using a provider ticket', async (t) => {
  const f = fixture(t);
  const api = f.make({ extractAudio: async () => sound().fill(0, 44) });
  const response = await api.submit({ ...f.request, ...transcript });
  assert.deepEqual(response.result.segments, []);
  assert.equal(f.calls.length, 0);
  assert.equal(f.usage.status().usedTotal, 0);
});

test('timeout uncertainty persists across restarts and never triggers automatic provider fallback', async (t) => {
  for (const patch of [{}, transcript]) {
    const f = fixture(t);
    let posts = 0;
    const api = f.make({
      fetchImpl: async () => {
        posts++;
        throw new DOMException('private upstream detail', 'TimeoutError');
      },
    });
    const request = { ...f.request, ...patch };
    await assert.rejects(api.submit(request), (e) => blocked(e) && !e.message.includes('private'));
    await assert.rejects(api.submit(request), blocked);
    assert.ok(blocked(replay(f, request)));
    assert.equal(posts, 1);
    assert.equal(f.usage.status().usedTotal, 1);
  }
});

test('a zero allowance and exhausted allowances block extraction, while a cache hit remains free', async (t) => {
  const zero = fixture(t, { MV_TEXT_DAILY_LIMIT: 0 });
  for (const patch of [{}, transcript]) {
    await assert.rejects(zero.api.submit({ ...zero.request, ...patch }), {
      status: 429,
      code: 'TEXT_USAGE_LIMIT',
    });
  }
  assert.equal(zero.frames.length + zero.audio.length + zero.calls.length + zero.usage.status().usedTotal, 0);
  const f = fixture(t, { MV_TEXT_TOTAL_LIMIT: 1 });
  await f.api.submit(f.request);
  assert.equal((await f.api.submit(f.request)).cached, true);
  await assert.rejects(f.api.submit({ ...f.request, ...transcript }), { status: 429 });
  assert.equal(f.frames.length, 5);
  assert.equal(f.audio.length, 0);
  assert.equal(f.calls.length, 1);
  assert.equal(f.usage.status().usedTotal, 1);
});

test('decode errors do not spend quota or leave an uncertain provider ticket', async (t) => {
  const f = fixture(t);
  const broken = f.make({
    readFrame: async () => {
      throw Error('local decoder error');
    },
  });
  await assert.rejects(broken.submit(f.request), { status: 422 });
  assert.equal(f.calls.length + f.usage.status().usedTotal, 0);
  assert.equal((await f.api.submit(f.request)).cached, false);
});

test('losing the final quota slot after extraction leaves no false pending ticket', async (t) => {
  const f = fixture(t, { MV_TEXT_TOTAL_LIMIT: 1 });
  let reserved = false;
  const slow = f.make({
    readFrame: async () => {
      if (!reserved) {
        reserved = true;
        await f.usage.run(async () => {});
      }
      return jpeg;
    },
  });
  await assert.rejects(slow.submit(f.request), { status: 429, code: 'TEXT_USAGE_LIMIT' });
  assert.equal(f.calls.length, 0);
  const increased = createTextUsage({ data: f.data, environment: { MV_TEXT_TOTAL_LIMIT: 2 } });
  assert.equal((await f.make({ usage: increased }).submit(f.request)).cached, false);
  assert.equal(f.calls.length, 1);
  assert.equal(increased.status().usedTotal, 2);
});

test('FFmpeg extracts only sampled JPEGs for cues and only mono WAV for ASR; transcript caching ignores the playhead', async (t) => {
  const f = fixture(t);
  const { ffmpeg } = mediaTools();
  try {
    execFileSync(ffmpeg, ['-version'], { stdio: 'ignore', timeout: 10000 });
  } catch {
    return t.skip('FFmpeg is not available');
  }
  f.material.duration = 1;
  execFileSync(
    ffmpeg,
    [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=128x96:rate=30:duration=1',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      '-c:v',
      'mpeg4',
      '-c:a',
      'aac',
      '-ac',
      '2',
      '-shortest',
      f.asset.file,
    ],
    { timeout: 20000 }
  );
  const api = f.make({ ffmpeg, readFrame: undefined, extractAudio: undefined });
  const cue = await api.submit({ ...f.request, time: 0.333, provider: 'ali' });
  const asr = await api.submit({ ...f.request, ...transcript });
  assert.equal(cue.result.kind, null);
  assert.deepEqual(asr.result.segments, [{ start: 0.1, end: 0.85, text: '测试。' }]);
  assert.equal((await api.submit({ ...f.request, ...transcript, time: 0 })).cached, true);
  assert.equal(f.calls.length, 2);
  const [vision, speech] = f.calls;
  assert.match(vision.url, /\/chat\/completions$/);
  assert.match(speech.url, /\/multimodal-generation\/generation$/);
  const images = vision.body.messages[1].content.filter((part) => part.type === 'image_url');
  assert.equal(images.length, sampleTimes(0.333, 1).length);
  assert.ok(images.every((part) => part.image_url.url.startsWith('data:image/jpeg;base64,/9j/')));
  assert.doesNotMatch(JSON.stringify(vision.body), /input_audio|audio\/wav/);
  assert.doesNotMatch(JSON.stringify(speech.body), /image_url|image\/jpeg/);
  const wav = Buffer.from(speech.body.input.messages[0].content[0].input_audio.data.split(',')[1], 'base64');
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(f.usage.status().usedTotal, 2);
});
