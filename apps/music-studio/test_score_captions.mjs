import test from 'node:test';
import assert from 'node:assert/strict';
import './score-captions.js';

const { validate, parse, format, split, merge, warnings } = globalThis.ScoreCaptions;
const cue = (start = 0, end = 1, text = '桂花') => ({ start, end, text });
const source = [
  cue(0.125, 1.001, '如果风知道\nHold on'),
  cue(1.501, 2.805, '再来一次'),
  cue(3.01, 4.999, '再来一次'),
];
const bad = (fn) => assert.throws(fn, /[\u4e00-\u9fa5]/u);

test('accepts millisecond boundaries without changing caller-owned rows', () => {
  const rows = [
    Object.freeze({ ...cue(0.0001, 0.0401, ' 今夜 '), ignored: true }),
    cue(0.0401, 0.0801, '🌙'),
  ];
  assert.deepEqual(validate(Object.freeze(rows), 0.08), [cue(0, 0.04, '今夜'), cue(0.04, 0.08, '🌙')]);
  assert.deepEqual(validate([], 5), []);
  assert.deepEqual(validate([cue(0, 0.04, '🌙'.repeat(120))], 0.04), [cue(0, 0.04, '🌙'.repeat(120))]);
  assert.equal(
    validate(
      Array.from({ length: 200 }, (_, i) => cue(i / 10, i / 10 + 0.1)),
      20
    ).length,
    200
  );
});
test('rejects invalid time ranges, missing values, overlap and descending input', () => {
  for (const invalid of [
    null,
    12,
    {},
    [null],
    Array(1),
    [cue(-0.001, 0.5)],
    [cue(0, 1.001)],
    [cue(1, 0)],
    [cue(0, 0)],
    [cue(0.2, 0.239)],
    [cue(0, '1')],
    [cue(0, true)],
    [cue(NaN, 1)],
    [cue(0, Infinity)],
    [cue(0, 0.5), cue(0.499, 0.8)],
    [cue(0.5, 0.8), cue(0, 0.5)],
    Array(201).fill(cue()),
  ])
    bad(() => validate(invalid, 1));
  for (const duration of [0, -1, undefined, NaN, Infinity, '1']) bad(() => validate([], duration));
});
test('rejects unsupported text, hidden controls and more than two lines', () => {
  for (const text of [
    false,
    null,
    123,
    '',
    '  ',
    '三\n行\n字',
    '\0',
    '\t你好',
    '“\u202eABC”',
    '\udf00',
    '字'.repeat(121),
    '字'.repeat(119) + '\n文',
  ])
    bad(() => validate([cue(0, 1, text)], 2));
});
test('SRT and WebVTT preserve text, start/end gaps, repeated chorus and BOM/CRLF', () => {
  const rows = [...source, cue(5, 6.289, '🌙 <i>100% &amp; \\N</i>')];
  for (const ext of ['srt', 'vtt']) {
    const body = format(rows, ext);
    assert.deepEqual(parse('\ufeff' + body.replace(/\n/g, '\r\n'), '.' + ext.toUpperCase(), 7), rows);
  }
  assert.match(format(rows, 'srt'), /^1\n00:00:00,125 --> 00:00:01,001/u);
  assert.match(format(rows, 'vtt'), /^WEBVTT\n\n00:00:00.125 --> 00:00:01.001/u);
  assert.equal(format(rows, 'txt'), rows.map((r) => r.text).join('\n') + '\n');
});
test('accepts plain captions with optional SRT sequence and VTT identifiers or notes', () => {
  assert.deepEqual(parse('00:00:00.125 --> 00:00:01.001\n如果风知道\nHold on', 'srt', 2), source.slice(0, 1));
  assert.deepEqual(
    parse('WEBVTT 中文\n\nNOTE 校对记录\n谁也不显示\n\nopening\n00:00.000 --> 00:01.000\n桂花', 'vtt', 1),
    [cue()]
  );
  assert.deepEqual(parse('1\n00:00:59,960 --> 00:01:00,000\n结束', 'srt', 60), [cue(59.96, 60, '结束')]);
});
test('invalid blocks are never silently dropped or folded into adjacent captions', () => {
  const ok = '1\n00:00:00,000 --> 00:00:01,000\n正确';
  for (const text of [
    '',
    '1\n00:00:00,000 --> 00:00:01,000',
    '1\n00:00:60,000 --> 00:01:02,000\n错',
    ok + '\n\n2\n00:wrong --> 00:00:03,000\n错误',
    ok + '\n2\n00:00:02,000 --> 00:00:03,000\n缺空行',
    ok + '\n\n' + ok,
    '1\n00:00:00,000 --> 00:00:02,000\n甲\n乙\n丙',
  ])
    bad(() => parse(text, 'srt', 90));
  bad(() => parse(ok, 'vtt', 2));
  bad(() => parse(ok, 'exe', 2));
  bad(() => parse('WEBVTT\n\nNOTE nothing', 'vtt', 2));
  bad(() => format([cue()], 'html'));
});
test('LRC expands repeated timestamp groups, supports metadata and infers the last end', () => {
  const text = '\ufeff[ti:桂花]\r\n[ar:测试]\r\n[00:00.5][00:02.123]回来吧\r\n[00:01.66][00:03.8]再见';
  assert.deepEqual(parse(text, 'lrc', 4), [
    cue(0.5, 1.66, '回来吧'),
    cue(1.66, 2.123, '再见'),
    cue(2.123, 3.8, '回来吧'),
    cue(3.8, 4, '再见'),
  ]);
  assert.deepEqual(parse('[00:00]风\n[00:01.980]\n[00:02]雪', 'lrc', 3), [
    cue(0, 1.98, '风'),
    cue(2, 3, '雪'),
  ]);
});
test('LRC uses three decimal digits and timed blanks to preserve gaps and stop points', () => {
  const text = format(source, 'lrc');
  assert.match(text, /^\[00:00\.125\]如果风知道 Hold on\n\[00:01\.001\]/);
  assert.deepEqual(parse(text, 'lrc', 6), [cue(0.125, 1.001, '如果风知道 Hold on'), ...source.slice(1)]);
  assert.equal(format([cue(0, 1), cue(1, 2)], 'lrc'), '[00:00.000]桂花\n[00:01.000]桂花\n[00:02.000]\n');
});
test('LRC rejects malformed, reversed or clashing marks and invalid end markers', () => {
  for (const text of [
    '[ti:无时间]',
    '[00:01.00]风\n[00:00.30]雪',
    '[00:62]风',
    '[00:01]风\n[00:01]雪',
    '[00:00.00]风\n[00:03.44]',
    '[00:00]风\n没有时间',
    '[00:01.981]尾句',
    '[offset:100]\n[00:00]风',
  ])
    bad(() => parse(text, 'lrc', 2));
});
test('manual split honors a UTF-16 cursor and playhead, preserving other rows', () => {
  const rows = [cue(0, 2, '明🌙夜来'), cue(3, 4, '副歌')];
  assert.deepEqual(split(rows, 0, 0.7774, 3, 4), [cue(0, 0.777, '明🌙'), cue(0.777, 2, '夜来'), rows[1]]);
  assert.equal(rows[0].text, '明🌙夜来');
  for (const text of ['🌙好', 'e\u0301好', '👩‍🎤好']) bad(() => split([cue(0, 2, text)], 0, 1, 1, 2));
  bad(() => split([cue(0, 2, '👩‍🎤好')], 0, 1, 2, 2));
});
test('automatic split favors word boundaries and punctuation near the playhead', () => {
  assert.deepEqual(split([cue(0, 2, '一二三，五六七八九')], 0, 1, null, 2), [
    cue(0, 1, '一二三，'),
    cue(1, 2, '五六七八九'),
  ]);
  assert.deepEqual(split([cue(0, 2, 'Never go back')], 0, 1, 0, 2), [
    cue(0, 1, 'Never'),
    cue(1, 2, 'go back'),
  ]);
  assert.deepEqual(split([cue(0, 0.08, '小雨')], 0, 0.04, 1, 0.08), [
    cue(0, 0.04, '小'),
    cue(0.04, 0.08, '雨'),
  ]);
});
test('split and merge enforce the same constraints as the persistent timeline', () => {
  for (const playhead of [0, 0.039, 0.961, 1, Infinity, NaN]) bad(() => split([cue()], 0, playhead, 1, 1));
  bad(() => split([cue(0, 1, '雨')], 0, 0.4, undefined, 1));
  bad(() => split([cue()], -1, 0.4, 1, 1));
  bad(() => merge([cue()], 0, 1));
  bad(() => merge([cue(0, 0.5, '雨'.repeat(80)), cue(0.5, 1, '夜'.repeat(80))], 0, 1));
  bad(() =>
    split(
      Array.from({ length: 200 }, (_, i) => cue(i / 10, i / 10 + 0.1)),
      0,
      0.05,
      1,
      20
    )
  );
  const rows = [cue(0, 1, 'Hello'), cue(1.2, 2, '桂花'), cue(2, 3, '季节')];
  assert.deepEqual(merge(rows, 1, 3), [rows[0], cue(1.2, 3, '桂花季节')]);
  assert.deepEqual(merge([cue(0, 1, 'Hello'), cue(1.1, 2, 'world')], 0, 2), [cue(0, 2, 'Hello world')]);
  assert.equal(rows.length, 3);
});
test('reading speed and line length are non-blocking, independent warnings', () => {
  assert.deepEqual(warnings(cue(0, 1, '桂花')), []);
  assert.equal(warnings(cue(0, 1, '一二三四五六七八九十')).length, 1);
  assert.equal(warnings(cue(0, 3, '一二三四五六七八九十一二三四五六七')).length, 1);
  assert.equal(warnings(cue(0, 1, '一二三四五六七八九十一二三四五六七')).length, 2);
  assert.deepEqual(warnings(cue(0, 3, '一二三四五六七八九十\n一二三四五六七')), []);
});

test('preserves leading time-like lyric text and normalizes Windows line endings', () => {
  const rows = [cue(0, 1, '[00:30] 是歌词')];
  assert.deepEqual(parse(format(rows, 'lrc'), 'lrc', 2), rows);
  assert.deepEqual(validate([cue(0, 1, '换行\r\nnext')], 1), [cue(0, 1, '换行\nnext')]);
  bad(() => parse('1\n00:00:00,000 --> 00:00:01,000\n真\u0000假', 'srt', 2));
});
test('a checked script can replace words by index without sliding repeated chorus times', () => {
  const { proofread } = globalThis.ScoreCaptions;
  const rows = [cue(0.1, 1.23, '我听见復割'), cue(2, 4, '我听见復割')];
  const after = proofread(rows, '我听见副歌\r\n我听见鼓声\n', 4);
  assert.deepEqual(after, [cue(0.1, 1.23, '我听见副歌'), cue(2, 4, '我听见鼓声')]);
  assert.equal(rows[0].text, '我听见復割');
  for (const invalid of ['一句', '一\n\n二', '\n', '一\n二\n三']) bad(() => proofread(rows, invalid, 4));
});
test('automatic split avoids cutting the word for chorus in half, explicit cursor wins', () => {
  const rows = [cue(0, 4, '第二遍副歌把鼓声调轻一点。')];
  assert.notEqual(split(rows, 0, 1.25, null, 4)[0].text, '第二遍副');
  assert.equal(split(rows, 0, 1.25, 4, 4)[0].text, '第二遍副');
});
