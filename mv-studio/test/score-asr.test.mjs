import test from 'node:test';
import assert from 'node:assert/strict';
import { createScoreAsr } from '../score-asr.mjs';

const model = 'qwen-audio-3.1-asr-flash';
const path = '/api/v1/services/aigc/multimodal-generation/generation';
const sentence = (begin_time, end_time, text) => ({ begin_time, end_time, text, sentence_end: true });
const make = (fetchImpl, workspace = '') => createScoreAsr({ key: 'fixture', workspace, fetchImpl });
const result = (output) => make(async () => Response.json({ output }));

function wav(seconds = 5, { pipe = false, silence = false } = {}) {
  const length = Math.round(seconds * 16000) * 2;
  const b = Buffer.alloc(56 + length);
  b.write('RIFF');
  b.writeUInt32LE(pipe ? 0xffffffff : b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('LIST', 36);
  b.writeUInt32LE(3, 40);
  b.write('abc', 44); // odd-length ancillary chunk with padding
  b.write('data', 48);
  b.writeUInt32LE(pipe ? 0xffffffff : length, 52);
  if (length && !silence) b.writeInt16LE(123, 56);
  return b;
}

test('posts only to the Beijing endpoint and reads nested duplicated timestamps once', async () => {
  let request;
  const input = wav(5, { pipe: true });
  const text = '桂花开了。';
  const row = { text, sentence: sentence(120, 4157, text) };
  const asr = make(async (url, init) => {
    request = { url, init };
    return Response.json({ output: { ...row, output: row } });
  });
  assert.deepEqual(await asr.transcribe(input, 5), {
    model,
    text,
    segments: [{ start: 0.12, end: 4.157, text }],
  });
  const { url, init } = request;
  assert.equal(url, 'https://dashscope.aliyuncs.com' + path);
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(init.headers.Authorization, 'Bearer fixture');
  assert.equal(init.headers['X-DashScope-SSE'], 'enable');
  const data = 'data:audio/wav;base64,' + input.toString('base64');
  assert.deepEqual(JSON.parse(init.body), {
    model,
    input: { messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data } }] }] },
    parameters: { format: 'wav', sample_rate: '16000' },
  });
});

test('allows workspace IDs only, never configurable URLs or redirect targets', async () => {
  for (const workspace of ['ws-abc-123', 'llm-abc01']) {
    let seen;
    await make(async (url) => {
      seen = url;
      return Response.json({ output: { text: '' } });
    }, workspace).transcribe(wav(), 5);
    assert.equal(seen, 'https://' + workspace + '.cn-beijing.maas.aliyuncs.com' + path);
  }
  for (const workspace of [
    'http://example.org',
    'ws-abc.example.org',
    'ws-a@evil',
    'ws-/a',
    'llm-a#',
    'ws-abc\n',
    'ws-',
    'ws-' + 'a'.repeat(61),
    {},
    null,
  ]) {
    assert.throws(() => make(() => assert.fail(), workspace), { code: 'ASR_WORKSPACE' });
  }
});

test('collects final SSE sentences, keeps repeated lyrics, and reads cumulative text once', async () => {
  const first = sentence(100, 1300, '花开。');
  const second = sentence(2100, 3200, '花开。');
  const rows = [
    { text: '花', sentence: { ...first, text: '花', sentence_end: false, end_time: null } },
    { text: '花开。', sentence: first },
    { text: '花开。花开。', sentence: second, sentences: [second, first] },
    { text: '花开。花开。', sentence: second },
  ];
  const sse = rows
    .map((output) => 'event:result\r\ndata:' + JSON.stringify({ output }) + '\r\n\r\n')
    .join('');
  const asr = make(async () => new Response(': ping\n\n' + sse + 'data: [DONE]\n\n'));
  assert.deepEqual(await asr.transcribe(wav(), 5), {
    model,
    text: '花开。花开。',
    segments: [
      { start: 0.1, end: 1.3, text: '花开。' },
      { start: 2.1, end: 3.2, text: '花开。' },
    ],
  });
});

test('clips timestamps to audio bounds, uses word timing and ignores malformed intervals', async () => {
  const asr = result({
    sentences: [
      sentence(5100, 5600, '无效'),
      sentence(1000, 50, '无效'),
      sentence(-200, 1100, '第一。'),
      { words: [{ text: '第二', punctuation: '。', begin_time: 900, end_time: 5600, fixed: true }] },
      sentence(3000, 4000, '  '),
      sentence('X', 5000, '无效'),
    ],
  });
  assert.deepEqual(await asr.transcribe(wav(), 4.95), {
    model,
    text: '第一。第二。',
    segments: [
      { start: 0, end: 0.9, text: '第一。' },
      { start: 0.9, end: 4.95, text: '第二。' },
    ],
  });
});

test('keeps full text when only the final timestamp arrives, without inventing earlier timestamps', async () => {
  const asr = result({ output: { text: '早。晚。', sentence: sentence(2100, 2600, '晚。') } });
  assert.deepEqual(await asr.transcribe(wav(), 5), {
    model,
    text: '早。晚。',
    segments: [{ start: 2.1, end: 2.6, text: '晚。' }],
  });
});

test('a single final response with two pauses uses word times for each subtitle', async () => {
  const words = [
    { text: '第一遍', begin_time: 120, end_time: 700 },
    { text: '照旧', punctuation: '。', begin_time: 700, end_time: 1200 },
    { text: '第二遍', begin_time: 1400, end_time: 1800 },
    { text: '轻点', punctuation: '，', begin_time: 1800, end_time: 2500 },
    { text: '片尾', begin_time: 3840, end_time: 4120 },
    { text: '留钢琴', punctuation: '。', begin_time: 4120, end_time: 4800 },
  ];
  const text = '第一遍照旧。第二遍轻点，片尾留钢琴。';
  const response = await result({
    text,
    sentence: { text, words, begin_time: 120, end_time: 4800 },
  }).transcribe(wav(), 5);
  assert.deepEqual(response.segments, [
    { start: 0.12, end: 1.2, text: '第一遍照旧。' },
    { start: 1.4, end: 2.5, text: '第二遍轻点，' },
    { start: 3.84, end: 4.8, text: '片尾留钢琴。' },
  ]);
  const partial = await result({
    text,
    sentence: { text, words: words.slice(1), begin_time: 120, end_time: 4800 },
  }).transcribe(wav(), 5);
  assert.deepEqual(partial.segments, [{ start: 0.12, end: 4.8, text }]);
});

test('zero PCM avoids an API call, and empty upstream results are not subtitles', async () => {
  const empty = { model, text: '', segments: [] };
  const local = make(() => assert.fail('unexpected network call'));
  assert.deepEqual(await local.transcribe(wav(5, { silence: true }), 5), empty);
  assert.deepEqual(await result({ text: '', sentences: [] }).transcribe(wav(), 5), empty);
});

test('validates channels, sample rate, sample width, chunks, reported and actual length before fetch', async () => {
  let calls = 0;
  const asr = make(async () => {
    calls++;
    return Response.json({ output: { text: '' } });
  });
  for (const [offset, value] of [
    [0, 0],
    [4, 1],
    [20, 3],
    [22, 2],
    [24, 8000],
    [34, 8],
    [52, 1000000],
  ]) {
    const bad = wav();
    if (offset === 52) bad.writeUInt32LE(value, offset);
    else bad.writeUInt16LE(value, offset);
    await assert.rejects(asr.transcribe(bad, 5), { code: 'ASR_INVALID_WAV' });
  }
  for (const claimed of [NaN, 0, -1, Infinity]) {
    await assert.rejects(asr.transcribe(wav(), claimed), { code: 'ASR_INVALID_WAV' });
  }
  await assert.rejects(asr.transcribe(Buffer.alloc(2), 1), { code: 'ASR_INVALID_WAV' });
  await assert.rejects(asr.transcribe(wav(60.01), 59), { code: 'ASR_TOO_LONG' });
  await assert.rejects(asr.transcribe(wav(), 61), { code: 'ASR_TOO_LONG' });
  assert.equal(calls, 0);
  await asr.transcribe(wav(60), 60);
  assert.equal(calls, 1);
});

test('upstream failures, malformed responses, timeouts and redirects are sanitized and never retried', async () => {
  for (const [reply, status] of [
    [() => new Response('private-upstream', { status: 403 }), 502],
    [() => new Response('private-upstream'), 502],
    [() => Response.json({ message: 'private-upstream', code: 'Error' }), 502],
    [
      () => ({ ok: true, redirected: true, json: async () => ({ output: { text: 'private-upstream' } }) }),
      502,
    ],
    [
      () => {
        throw new Error('private-upstream');
      },
      502,
    ],
    [
      () => {
        throw new DOMException('private-upstream', 'TimeoutError');
      },
      504,
    ],
  ]) {
    let calls = 0;
    const asr = make(async () => {
      calls++;
      return reply();
    });
    await assert.rejects(asr.transcribe(wav(), 5), (error) => {
      assert.equal(error.status, status);
      assert.doesNotMatch(error.stack + JSON.stringify(error), /private-upstream|fixture/);
      return true;
    });
    assert.equal(calls, 1);
  }
});
