import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCrew,applyHandoff,crewPlan} from './web/beat-crew.js';
import {arrange,directorShots,frameAt} from './web/beat-plan.js';

const fixture=()=>({
  scene:0,shots:directorShots(30,38,'32,34,36'),
  map:{bpm:120,beats:Array.from({length:100},(_,i)=>i/2)},
  lyrics:[{start:30,end:32,text:'落在窗外的雨'},{start:32,end:34,text:'月下的你'}],
  trace:{fps:2,frames:Array.from({length:80},(_,i)=>[i===67?230:i>=64&&i<68?175:58,80])}
});

test('director handoff accepts only complete scene.camera sequences',()=>{
  const {shots}=fixture(),before=structuredClone(shots);
  for(const raw of [null,3,'','3.1,2.1,0.2','0.0,0.1,1.2,4.3','2.1,2.6,1.1,3.5','2.1,-.3,1.1,3.5','1.0,2.0,3.0,1.0,2.0','0z1,1.3,2.0,3.3','3.0,0.1,3.3,0.5\n']){
    assert.equal(applyHandoff(shots,raw,'1111'),false);
    assert.deepEqual(shots,before);
  }
  assert.ok(applyHandoff(shots,'0.2,1.3,2.1,3.5'));
  assert.deepEqual(shots.map(x=>[x.scene,x.lens]),[[0,2],[1,3],[2,1],[3,5]]);
  assert.deepEqual(shots.map(x=>x.start),[30,32,34,36]);
  assert.ok(applyHandoff(directorShots(0,2,'single'),'0.5','1'));
});
test('director locks require a valid plan and complete binary mask',()=>{
  const state=fixture(),{shots}=state;
  for(const mask of [null,undefined,'',1010,'1','01011','01x0','0.01']){
    assert.ok(applyHandoff(shots,'0.2,1.3,2.1,3.5',mask));
    assert.ok(shots.every(s=>!s.locked));
  }
  assert.ok(applyHandoff(shots,'0.2,1.3,2.1,3.5','0101'));
  assert.deepEqual(shots.map(s=>s.locked),[false,true,false,true]);
  const locked=structuredClone(shots[1]);
  applyCrew(state,crewPlan(state,{mode:'pulse'}));
  assert.deepEqual(shots[1],locked);
});
test('cue extraction uses absolute source time and makes the peak drive art and camera',()=>{
  const state=fixture(),before=structuredClone(state);
  const {rows}=crewPlan(state);
  assert.deepEqual(rows.map(r=>r.cue.count),[4,4,4,4]);
  assert.equal(rows[1].cue.focus,33.5);
  assert.equal(rows[1].cue.high,true);
  assert.equal(rows[1].after.lens,4);
  assert.deepEqual(rows.slice(0,2).map(r=>r.after.scene),[3,1]);
  assert.equal(crewPlan(state,{mode:'pulse'}).rows[1].after.scene,2);
  assert.deepEqual(state,before);
});
test('locked and imported shots survive crew proposals and quick arrange',()=>{
  const state=fixture(),{shots}=state;
  shots[0].locked=true;shots[0].scene=1;
  shots[1].clip={name:'keep this take'};shots[1].scene=3;
  const preserved=structuredClone(shots.slice(0,2)),clip=shots[1].clip;
  const plan=crewPlan(state,{mode:'pulse'});
  assert.equal(plan.protected,2);
  assert.equal(plan.changes.some(row=>row.hold),false);
  applyCrew(state,plan);
  arrange(shots,state.lyrics,state.trace);
  assert.deepEqual(shots.slice(0,2),preserved);
  assert.equal(shots[1].clip,clip);
});
test('one-shot edit, preview/export frame and undo share the same source cuts',()=>{
  const state=fixture(),before=structuredClone(state.shots);
  const plan=crewPlan(state,{focus:1,one:true});
  assert.equal(plan.changes.length,1);
  const cmd=applyCrew(state,plan);
  assert.equal(cmd.count,1);
  const f=frameAt(state,33);
  assert.equal(f.scene,plan.rows[1].after.scene);
  assert.equal(f.lens,plan.rows[1].after.lens);
  for(const [i,s] of state.shots.entries()){
    if(i!==1)assert.deepEqual(s,before[i]);
    assert.deepEqual([s.start,s.end],[before[i].start,before[i].end]);
  }
  assert.equal(cmd.undo(),1);
  assert.equal(cmd.undo(),0);
  assert.deepEqual(state.shots,before);
});
test('reviewer resolves neighboring collisions without touching locked camera choices',()=>{
  const state=fixture();
  state.shots[0].scene=1;state.shots[0].lens=4;state.shots[0].locked=true;
  const {rows}=crewPlan(state,{focus:1,one:true});
  assert.ok(rows[1].corrected);
  assert.notDeepEqual(rows[0].after,rows[1].after);
  assert.deepEqual(rows[0].before,rows[0].after);
});
test('undo and stale plans cannot overwrite manual edits, imported clips, locks or a new timeline',()=>{
  const state=fixture(),{shots}=state;
  const plan=crewPlan(state,{mode:'pulse'});
  assert.ok(plan.changes.length>=3);
  const cmd=applyCrew(state,plan);
  plan.changes[0].shot.clip={};
  plan.changes[1].shot.locked=true;
  const other=plan.changes[2].shot;other.lens=(other.lens+1)%6;
  const before=structuredClone(shots);
  assert.equal(cmd.undo(),cmd.count-3);
  for(const row of plan.changes.slice(0,3))assert.deepEqual(row.shot,before[shots.indexOf(row.shot)]);
  state.shots=fixture().shots;
  assert.equal(applyCrew(state,plan).count,0);
});
test('uniform scene follows the reference when browsing and accepts absent audio data',()=>{
  const state=fixture();
  state.shots[2].scene=3;state.map={beats:[]};state.trace=null;state.lyrics=[];
  const a=crewPlan(state,{mode:'match',reference:2,focus:1});
  const b=crewPlan(state,{mode:'match',reference:2,focus:3});
  assert.deepEqual(a,b);
  assert.ok(a.rows.every(row=>row.after.scene===3&&row.cue.level===null&&!row.cue.high));
  const before=structuredClone(state.shots);
  const cmd=applyCrew(state,a);
  assert.notEqual(cmd.count,0);
  cmd.undo();
  assert.deepEqual(state.shots,before);
});
