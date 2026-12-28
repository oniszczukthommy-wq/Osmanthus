import assert from 'node:assert/strict';
import test from 'node:test';
import {captions, clipLines, highlight} from './web/captions.js';

test('empty LRC time tags end lyrics without inserting blank lines', () => {
  const lines = captions('[00:01]词\n[00:03]\n[00:07]\n[00:07]歌\n[00:09]', 'lrc', 12);
  assert.deepEqual(lines, [{text:'词', start:1, end:3}, {text:'歌', start:7, end:9}]);
  assert.deepEqual(clipLines(lines, 2, 8), [{text:'词', start:0, end:1}, {text:'歌', start:5, end:6}]);
  assert.deepEqual(clipLines(lines, 3, 7), []);
});

test('import and crop several subtitle formats on the source timeline', () => {
  for (const [format, body] of [
    ['srt', '1\n00:01:02,000 --> 00:01:05,000\n字幕'],
    ['vtt', 'WEBVTT\n\n01:02.000 --> 01:05.000\n<b>字幕</b>'],
    ['ass', 'Dialogue: 0,0:01:02.00,0:01:05.00,Default,,0,0,0,,字幕'],
  ]) assert.deepEqual(clipLines(captions(body, format, 100), 60, 64), [{text:'字幕', start:2, end:4}]);
});

test('recommended clips stay inside short tracks and follow the loud section', () => {
  const spectrum = {fps:30, frames:Array.from({length:150}, (_, i) => [i>=60 && i<120 ? 100 : 0])};
  const song = {duration:5, lyrics:[]};
  assert.deepEqual(highlight(song, spectrum, 30), {start:0, end:5});
  assert.deepEqual(highlight(song, spectrum, 2), {start:2, end:4});
});
