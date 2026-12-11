import test from 'node:test';
import assert from 'node:assert/strict';
import { createScoreCue } from '../score-cue.mjs';

const frames = [0, 0.375, 1.2].map((time, i) => ({ time, jpeg: Buffer.from([255, 216, 255, i, 255, 217]) }));
const input = { provider: 'ark', duration: 1.5, frames };
const door = { kind: 'door', time: 0.375, description: '门从打开到完全合上。' };
const empty = { kind: null, time: null, description: '没有可确认的完整动作。' };
const reply = (cue, finish_reason = 'stop') =>
  new Response(
    JSON.stringify({
      choices: [{ finish_reason, message: { content: JSON.stringify(cue) } }],
    })
  );
function fixture(fetchImpl = async () => reply(door), extra = {}) {
  const calls = [];
  const api = createScoreCue({
    arkKey: 'offline-ark',
    aliKey: 'offline-ali',
    ...extra,
    fetchImpl: async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      return fetchImpl(url, init);
    },
  });
  return { calls, analyze: api.analyze };
}

test('uses the selected Beijing endpoint, matching credentials and time-labelled JPEGs only', async () => {
  for (const [provider, workspace, host, model] of [
    ['ark', '', 'https://ark.cn-beijing.volces.com/api/v3', 'doubao-seed-2-1-lite-260915'],
    ['ali', '', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen3.8-flash'],
    ['ali', 'ws-123', 'https://ws-123.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', 'qwen3.8-flash'],
  ]) {
    const { analyze, calls } = fixture(undefined, { workspace });
    assert.deepEqual(
      await analyze({ ...input, provider, path: 'private-file', url: 'https://other.invalid' }),
      { ...door, model, provider }
    );
    assert.equal(calls.length, 1);
    const [{ url, init, body }] = calls;
    assert.equal(url, host + '/chat/completions');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers.Authorization, 'Bearer offline-' + provider);
    assert.doesNotMatch(init.body, /offline-|private-file|other\.invalid/);
    assert.equal(body.model, model);
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.deepEqual(body.thinking, provider === 'ark' ? { type: 'disabled' } : undefined);
    assert.equal(body.enable_thinking, provider === 'ali' ? false : undefined);
    const [system, user] = body.messages;
    assert.match(system.content, /不猜名称/);
    assert.match(system.content, /没有明确动作/);
    assert.equal(user.content.length, 1 + 2 * frames.length);
    for (const [i, frame] of frames.entries()) {
      assert.equal(user.content[1 + 2 * i].text, `采样时间 ${frame.time} 秒`);
      assert.deepEqual(user.content[2 + 2 * i], {
        type: 'image_url',
        image_url: {
          url: 'data:image/jpeg;base64,' + frame.jpeg.toString('base64'),
        },
      });
    }
  }
});

test('accepts only the closed set of cues, including no action, and handles eight samples', async () => {
  const eight = Array.from({ length: 8 }, (_, i) => ({ time: i / 10, jpeg: frames[0].jpeg }));
  for (const cue of [
    empty,
    ...['door', 'swoosh', 'step', 'chime', 'impact'].map((kind) => ({
      kind,
      time: 0.7,
      description: '动作已完成。',
    })),
  ]) {
    const { analyze } = fixture(async () => reply(cue));
    assert.deepEqual(await analyze({ ...input, frames: eight }), {
      ...cue,
      provider: 'ark',
      model: 'doubao-seed-2-1-lite-260915',
    });
  }
});

test('rejects unsupported providers, missing keys and unsafe workspace labels before any request', async () => {
  for (const [provider, config] of [
    ['toString', {}],
    ['other', {}],
    ['ark', { arkKey: ' ' }],
    ['ali', { aliKey: 'test\r\nx-foo: bar' }],
    ...['-bad', 'bad-', 'evil.invalid/', 'host:443', 'a@b', 'a#b', 'x'.repeat(64), 23].map((workspace) => [
      'ali',
      { workspace },
    ]),
  ]) {
    const { analyze, calls } = fixture(undefined, config);
    await assert.rejects(analyze({ ...input, provider }), (e) => [400, 503].includes(e.status));
    assert.equal(calls.length, 0);
  }
});

test('rejects invalid durations, counts, ordering, timestamps and JPEG envelopes locally', async () => {
  const { analyze, calls } = fixture();
  const change = (patch) => [frames[0], { ...frames[1], ...patch }, frames[2]];
  for (const patch of [
    { duration: NaN },
    { duration: 0 },
    { duration: Infinity },
    { duration: 1.1 },
    { frames: frames.slice(1) },
    { frames: Array(9).fill(frames[0]) },
    { frames: null },
    ...[0, -1, 1.3, NaN, Infinity, '0.3'].map((time) => ({ frames: change({ time }) })),
    ...[null, 'jpeg', Buffer.alloc(4), Buffer.from([255, 216, 1, 2]), Buffer.alloc(1_000_001)].map(
      (jpeg) => ({ frames: change({ jpeg }) })
    ),
  ])
    await assert.rejects(analyze({ ...input, ...patch }), (e) => e.code === 'CUE_INVALID_INPUT');
  assert.equal(calls.length, 0);
});

test('rejects fabricated times, unpaired nulls, extra fields, malformed and truncated replies without another POST', async () => {
  const invalid = [
    null,
    [],
    {},
    { ...door, kind: 'unknown' },
    { ...door, time: 0.37499 },
    { ...door, time: '0.375' },
    { ...door, time: null },
    { ...door, kind: null },
    { ...door, provider: 'ali' },
    { ...door, description: '   ' },
    { ...door, description: 'x'.repeat(121) },
    { ...door, description: '<img src=x>' },
    { ...door, description: 3 },
  ];
  for (const send of [
    ...invalid.map((value) => async () => reply(value)),
    async () => reply(door, 'length'),
    async () => new Response('not json'),
    async () => new Response('x'.repeat(64_001)),
    async () => new Response('{"choices":[{"finish_reason":"stop","message":{"content":"not json"}}]}'),
  ]) {
    const { analyze, calls } = fixture(send);
    await assert.rejects(analyze(input), (e) => e.status === 502 && e.code === 'CUE_INVALID_REPLY');
    assert.equal(calls.length, 1);
  }
});

test('HTTP and redirect errors never expose the provider response or switch services', async () => {
  for (const status of [302, 401, 429, 503]) {
    const { analyze, calls } = fixture(async () => new Response('sensitive-provider-text', { status }));
    await assert.rejects(analyze(input), (e) => {
      assert.equal(e.status, status === 429 ? 429 : 502);
      assert.doesNotMatch(String(e) + JSON.stringify(e), /sensitive-provider-text|offline-/);
      return true;
    });
    assert.equal(calls.length, 1);
  }
});

test('network uncertainty, including interrupted response bodies, blocks repeat submissions of identical frames', async () => {
  for (const send of [
    async () => {
      throw new DOMException('private error', 'TimeoutError');
    },
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(Error('private error'));
          },
        })
      ),
    async () => ({ redirected: true, ok: true }),
  ]) {
    const { analyze, calls } = fixture(send);
    const blocked = (e) => e.uncertain && e.retryBlocked && !/private error|offline-/.test(String(e));
    await assert.rejects(analyze(input), blocked);
    await assert.rejects(
      analyze({ ...input, frames: frames.map((f) => ({ ...f, jpeg: Buffer.from(f.jpeg) })) }),
      blocked
    );
    assert.equal(calls.length, 1);
  }
});

test('concurrent identical analyses share a single provider attempt', async () => {
  let release;
  const { analyze, calls } = fixture(
    () =>
      new Promise((resolve) => {
        release = resolve;
      })
  );
  const first = analyze(input),
    second = analyze(input);
  assert.equal(calls.length, 1);
  release(reply(door));
  assert.deepEqual(await first, await second);
  assert.equal(calls.length, 1);
});
