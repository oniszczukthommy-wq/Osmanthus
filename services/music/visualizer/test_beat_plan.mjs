import test from 'node:test';
import assert from 'node:assert/strict';
import {arrange,atTime,buildShots,captionAt,dims,directorShots,fitRate,frameAt,mediaTime,wrapWords} from './web/beat-plan.js';
const map={beats:Array.from({length:200},(_,i)=>i*.5),bpm:120};
test('shots cover non-zero source selection without shifting the original beat grid',()=>{
  for(const density of [2,4,8]){
    const shots=buildShots(map,31.44,48.96,density);
    assert.equal(shots[0].start,31.44);
    assert.equal(shots.at(-1).end,48.96);
    for(const [i,s] of shots.entries()){
      assert.ok(s.end>s.start);
      if(i) {
        assert.equal(shots[i-1].end,s.start);
        assert.ok(map.beats.includes(s.start));
      }
      assert.equal(atTime(shots,s.start),i);
    }
  }
});
test('preview and export share source seconds, deterministic scene and accent',()=>{
  const shots=buildShots(map,21,38,4);
  const state={shots,map,scene:1};
  const frame=frameAt(state,23);
  assert.equal(frame.u,0);
  assert.equal(frame.kick,1);
  assert.equal(frame.scene,1);
  assert.deepEqual(frame,frameAt(state,21+48/24));
});
test('rehearsal cuts survive director handoff with no invented zero-length slots',()=>{
  const shots=directorShots(31.44,48.96,'36.101,40.851,44.414');
  assert.deepEqual(shots.map(s=>s.start),[31.44,36.101,40.851,44.414]);
  assert.equal(shots.at(-1).end,48.96);
  for(const bad of ['','0','36,36','40,32','38.2,','<script>','48.96','60','NaN','36,,42'])
    assert.equal(directorShots(31.44,48.96,bad),null);
  assert.equal(directorShots(0,4,'single').length,1);
});
test('lyric arrangement keeps user footage, respects silences and repeated words',()=>{
  const shots=buildShots(map,0,8);
  const lyrics=[{start:0,end:2,text:'下雨'},{start:3,end:4,text:'下雨'},{start:4,end:6,text:'星空'}];
  shots[0].clip={};shots[0].scene=1;
  arrange(shots,lyrics,null);
  assert.equal(shots[0].scene,1);
  assert.equal(shots[1].scene,3);
  assert.equal(shots[2].scene,1);
  assert.equal(captionAt(lyrics,2),null);
  assert.equal(captionAt(lyrics,3.1).start,3);
});
test('portrait lyrics break at phrase boundary and preserve Chinese words',()=>{
  assert.deepEqual(wrapWords('再转一圈 再转一圈',8),['再转一圈','再转一圈']);
  assert.deepEqual(wrapWords('让这场小雨 下久一点',8),['让这场小雨','下久一点']);
  assert.deepEqual(wrapWords('你明明带了伞 我明明住对面',8),['你明明带了伞','我明明住对面']);
  assert.deepEqual(wrapWords('谁都不肯先说 再见',8),['谁都不肯先说','再见']);
});
test('free tempo and aspect ratios',()=>{
  const shots=buildShots({beats:[],bpm:null},0,8);
  assert.equal(shots.length,3);
  assert.deepEqual(dims('9:16',1080),[1080,1920]);
  assert.deepEqual(dims('16:9',720),[1280,720]);
  assert.deepEqual(dims('1:1',720),[720,720]);
});
test('short video sources fill a shot with bounded speed and stable time mapping',()=>{
  assert.equal(mediaTime(5,1.5,2),1.5);
  assert.equal(mediaTime(1,1,2),.5);
  for(const duration of [.2,.8,1,2,4,12]){
    const rate=fitRate(duration,4);
    assert.ok(rate>=.5&&rate<=1);
    for(let i=0;i<96;i++)assert.ok(mediaTime(duration,i/24,4)<duration);
  }
});
