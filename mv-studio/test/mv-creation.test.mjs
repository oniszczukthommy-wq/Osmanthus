import test from 'node:test';
import assert from 'node:assert/strict';
import {newCreation,creationRange,filmDirection,cutToMusic,cueText,looks,shotInstruction,applyNotes,reviewCuts,creationText} from '../public/mv-creation-path.js';

const song={title:'片段',source:{duration:106.07},lyrics:[
  {start:11,end:12,text:'尾字'},{start:12,end:19,text:'长句'},
  {start:19,end:26,text:'第二句'},{start:26,end:31,text:'第三句'}
],plan:{summary:'原场景',characters:[{name:'演员'}],scenes:[{name:'商场'}],shots:[
  {id:'old',start:11,end:19,description:'原有分镜'}
]}};
function prepare(){
  const d=newCreation(song,creationRange(song,11,20));
  Object.assign(d,filmDirection(song,d));
  d.shots=cutToMusic(song,d);
  return d;
}
test('clip is bounded at both ends, keeps source clock and does not leak an old plan',()=>{
  assert.equal(creationRange(song,100,15).end,106.07);
  assert.equal(creationRange(song,0,120).duration,60);
  assert.throws(()=>creationRange({source:{duration:2}},0,2),/3 秒/);
  assert.equal(creationRange(song,-1,1).duration,3);
  const d=prepare();assert.equal(d.shots[0].lyric,'长句');
  assert.equal(d.shots[0].asset,'old');
  assert.equal(d.shots[0].start,11);assert.equal(d.shots.at(-1).end,31);
  assert.equal(cueText(song,d.range),'尾字，长句');
  const other=newCreation(song,creationRange(song,63,28));
  assert.equal(filmDirection(song,other).original,false);
  assert.deepEqual(reviewCuts(d.shots,d.range),[]);
});
test('new source, role-first and automatic performance use the same creation brief',()=>{
  const d=newCreation(null);d.idea='乐队在舞台上';
  Object.assign(d,filmDirection(null,d));
  assert.equal(d.kind,1);assert.equal(d.original,false);
  d.range=creationRange(song,21,16);d.shots=cutToMusic(song,d);
  assert.match(d.shots[0].description,/乐队/);
  assert.equal(d.shots.some(s=>s.asset),false);
  assert.match(creationText(song,d),/21.00/);
  d.look=looks[2];d.kind=d.look.kind;
  assert.equal(filmDirection(song,d).place,looks[2].place);
});
test('explicit shot numbers override the selection, locked shots reject edits',()=>{
  const {shots}=prepare();
  const change=shotInstruction('把第二镜改成低角度拍雨','shot-1',shots);
  assert.equal(change.id,'shot-2');assert.equal(change.changes.description,'低角度拍雨');
  Object.assign(shots[0],shotInstruction('锁定第一镜','',shots).changes);
  assert.equal(shots[0].locked,true);
  assert.match(shotInstruction('第一镜改成下雪','shot-2',shots).error,/锁定/);
  assert.equal(shotInstruction('解锁','shot-1',shots).changes.locked,false);
  assert.match(shotInstruction('第十镜改成下雪','shot-1',shots).error,/没有/);
  assert.match(shotInstruction('低角度','',shots).error,/选中/);
});
test('local review, repair and recheck preserve other shots, timing and locked content',()=>{
  const {shots,range}=prepare();
  shots[1].description=shots[0].description;
  const issues=reviewCuts(shots,range);assert.equal(issues.length,1);
  shots[1].locked=true;
  assert.deepEqual(applyNotes(shots,issues),shots);
  shots[1].locked=false;
  const revised=applyNotes(shots,issues);
  assert.equal(revised[0],shots[0]);assert.equal(revised[2],shots[2]);
  assert.equal(revised[1].start,shots[1].start);assert.equal(revised[1].end,shots[1].end);
  assert.deepEqual(reviewCuts(revised,range),[]);
  revised[2].musicCue={impactAt:2.75};
  const notes=reviewCuts(revised,range);
  assert.match(notes[0].msg,/2.8/);
  assert.deepEqual(reviewCuts(applyNotes(revised,notes),range),[]);
  revised[1].start+=.5;assert.match(reviewCuts(revised,range)[0].msg,/时间/);
});
