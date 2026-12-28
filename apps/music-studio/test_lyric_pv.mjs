import test from 'node:test';
import assert from 'node:assert/strict';
import {phraseLine, pvLines, cutTimes} from './lyric-pv.js';

test('PV uses explicit phrase breaks, leaves short cues intact and groups a seven-character line',()=>{
  assert.deepEqual(phraseLine('晚风吹过桂花树',2.4),['晚风吹过','桂花树']);
  assert.deepEqual(phraseLine('晚风/吹过/桂花树',2.4),['晚风','吹过','桂花树']);
  assert.deepEqual(phraseLine('海边的雨',1.3),['海边的雨']);
  assert.deepEqual(phraseLine('A blue night',2.1),['A blue night']);
});

test('PV selection keeps absolute times, punctuation and repeated chorus rows without mutating the song',()=>{
  const lines=[{start:6,end:8,text:'回来'},{start:2,end:4,text:'回来'},
    {start:1,end:2,text:'空白'},{start:4,end:6,text:'A | B!'},
    {start:7,end:8,text:' '},{start:8,end:9,text:'尾奏'}];
  const shown=pvLines(lines,2,7);
  assert.deepEqual(shown.map(l=>[l.start,l.text]),[[2,'回来'],[4,'A ｜ B！'],[6,'回来']]);
  assert.equal(lines[0].start,6);
  assert.equal(lines[3].text,'A | B!');
});

test('PV cuts can use aligned words and never invent word times',()=>{
  const cue={text:'晚风，吹过',start:9,end:11,words:[
    {text:'晚风',start:9,end:10},{text:'吹过',start:10.25,end:11}]};
  assert.deepEqual(cutTimes(cue,['晚风，','吹过']),{1:1.25});
  assert.deepEqual(cutTimes(cue,['晚风，吹','过']),{});
  assert.deepEqual(cutTimes(cue,['逆风，','吹过']),{});
  assert.deepEqual(cutTimes({...cue,words:[]},['晚风，','吹过']),{});
});
