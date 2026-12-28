import test from 'node:test';
import assert from 'node:assert/strict';
import {trialShots,filmTimeline,validTimeline,matchesFilm,restoreFilm,exportId,filmChanges,applyFilm,evidenceSummary} from './web/film-review.js';

const song='mix-4f60fd45-6bf1-40bf-90d7-fab12c7cc4fc';
const fixture=()=>({start:31.44,end:48.96,ratio:'16:9',style:0,scene:0,shots:[
  {start:31.44,end:36.101,scene:0,lens:0,locked:true},
  {start:36.101,end:40.851,scene:null,lens:3},
  {start:40.851,end:44.414,scene:2,lens:3},
  {start:44.414,end:48.96,scene:0,lens:5}
]});
const report=()=>({verdict:'revise',issues:[{id:'shot-2',at:6.2,status:'accepted'},{id:'shot-3',at:10.3,status:'accepted'}],
  changes:[{id:'shot-2',scene:3,lens:1,story:'车窗的雨滴',locked:true},
    {id:'shot-3',scene:1,lens:4,story:'蓝色的星环',start:5}]});
const selected=(...numbers)=>new Set(numbers.map(i=>'shot-'+i));

test('gallery parses export IDs only from same-site canonical MP4 paths',()=>{
  const id='8'.repeat(32);
  assert.equal(exportId('/exports/'+id+'.mp4'),id);
  for(const bad of ['https://invalid.test/exports/'+id+'.mp4','/exports/a/../'+id+'.mp4',
    '/exports/'+id+'.mp4?x','/exports/'+id+'f.mp4','/exports/'+id+'.mp3']){
    assert.equal(exportId(bad),undefined);
  }
});
test('saved recipe uses absolute song seconds and does not copy local filenames, lyrics or clip data',()=>{
  const state=fixture();
  state.lyrics=[{text:'private'}];
  state.shots[1].clip={src:'blob:private',name:'private.mp4'};
  const timeline=filmTimeline(state,song);
  assert.ok(validTimeline(timeline));assert.equal(timeline.shots[1].clip,true);
  assert.equal(JSON.stringify(timeline).includes('private'),false);
  assert.equal(restoreFilm(timeline),null);
  assert.deepEqual(filmChanges(timeline,report()).map(c=>c.id),['shot-3']);
  assert.equal(applyFilm(state,song,timeline,report(),selected(2,3)),null);
  assert.equal(state.shots[2].scene,2);
});
test('direct link carries cuts, selected look and locks and validates contiguous timing',()=>{
  const t=filmTimeline(fixture(),song);
  assert.ok(validTimeline(t));
  const replay=restoreFilm(t);
  assert.equal(replay.crew,'0.0,0.3,2.3,0.5');
  assert.equal(replay.crewLocks,'1000');
  assert.equal(replay.start,31.44);
  t.shots[1].start=36.1;
  assert.equal(restoreFilm(t),null);
  assert.equal(filmChanges(t,report()).length,0);
});
test('apply only selected changes at relative film times, ignore extra model fields, allow one undo',()=>{
  const state=fixture(),before=structuredClone(state),t=filmTimeline(state,song);
  const cmd=applyFilm(state,song,t,report(),selected(3));
  assert.equal(cmd.at,40.851);
  assert.equal(cmd.count,1);
  assert.equal(cmd.current(song),true);
  assert.deepEqual(state.shots[2],{...before.shots[2],scene:1,lens:4});
  for(const i of [0,1,3])assert.deepEqual(state.shots[i],before.shots[i]);
  assert.equal(cmd.undo(song),true);
  assert.equal(cmd.undo(song),false);
  assert.deepEqual(state,before);
  assert.equal(applyFilm(state,song,t,report(),selected(2,3)).count,2);
  assert.equal(state.shots[1].locked,undefined);
});
test('ignore rejected or manual issues, foreign, protected, duplicate, out-of-time or invalid instructions',()=>{
  const t=filmTimeline(fixture(),song);
  for(const change of [
    r=>{r.issues[1].status='rejected';},r=>{r.issues[1].status='manual';},r=>{r.issues[1].status='unknown';},
    r=>{r.issues[1].at=40.9;},r=>{r.issues[1].at=2;},r=>{r.changes.push(r.changes[1]);},
    r=>{r.changes[1].scene=4;},r=>{r.changes[1].scene='3';},r=>{r.changes[1].lens=-1;},
    r=>{r.changes[1].lens=6;},r=>{r.changes[1].id='shot-03';},
    r=>{r.changes[1].id='shot-1';r.issues[1]={id:'shot-1',at:0};},
    r=>{r.changes[1].scene=2;r.changes[1].lens=3;}
  ]){
    const r=report();change(r);
    assert.deepEqual(filmChanges(t,r).map(x=>x.id),['shot-2']);
  }
  assert.deepEqual(filmChanges(t,{...report(),verdict:'keep'}),[]);
});
test('mismatched film, current lock, clip and later edits stop application or undo',()=>{
  const state=fixture(),t=filmTimeline(state,song);
  assert.ok(!matchesFilm(t,state,'different'));
  for(const mutate of [s=>s.ratio='9:16',s=>s.style=2,s=>s.shots[0].locked=false,s=>s.shots[1].locked=true,
    s=>s.shots[1].scene=2,s=>s.shots[1].clip={},s=>s.shots[1].lens=4,s=>s.shots.pop()]){
    const changed=fixture();mutate(changed);
    assert.equal(applyFilm(changed,song,t,report(),selected(2)),null);
    const revised=fixture(),cmd=applyFilm(revised,song,t,report(),selected(2));
    mutate(revised);
    const after=structuredClone(revised);
    assert.equal(cmd.undo(song),false);
    assert.deepEqual(revised,after);
  }
});
test('technical measurements stay separate from creative observations',()=>{
  assert.equal(evidenceSummary({}), '');
  const evidence={cuts:[{observed:.5},{observed:null}],black:[],still:[{}],hasAudio:true,audioStartDeltaMs:-12};
  const text=evidenceSummary(evidence);
  assert.match(text,/1 \/ 2/);assert.match(text,/12 ms/);assert.match(text,/疑似静止 1 段/);
  assert.match(evidenceSummary({...evidence,hasAudio:false}),/缺少音轨/);
});


test('reduced roll can be applied to the zero-lens neon take, rendered, saved, restored and undone',async()=>{
  const {frameAt}=await import('./web/beat-plan.js');
  const state=fixture();state.map={beats:[41,42,43]};
  const before=structuredClone(state),t=filmTimeline(state,song);
  const review=report();
  Object.assign(review.changes[1],{scene:2,lens:0,steady:true});
  assert.equal('steady' in frameAt(state,41),false);
  const cmd=applyFilm(state,song,t,review,selected(3));
  assert.ok(cmd);
  assert.equal(state.shots[2].steady,true);
  assert.equal(frameAt(state,41).steady,true);
  assert.equal('steady' in frameAt(state,39),false);
  const updated=filmTimeline(state,song);
  assert.equal(restoreFilm(updated).original[2].steady,true);
  delete updated.shots[2].steady;
  assert.equal(matchesFilm(updated,state,song),false);
  assert.equal(cmd.undo(song),true);
  assert.deepEqual(state,before);
});
test('steady only changes the approved lens, and missing or disabled values retain the original motion',async()=>{
  const {frameAt}=await import('./web/beat-plan.js');
  const state=fixture();state.map={beats:[41,42,43]};
  const take=state.shots[2];
  take.lens=0;
  const t=filmTimeline(state,song),review=report();
  for(const invalid of [{scene:3,lens:0,steady:true},{scene:2,lens:1,steady:true},{scene:2,lens:0,steady:'yes'}]){
    Object.assign(review.changes[1],invalid);
    assert.equal(applyFilm(state,song,t,review,selected(3)),null);
  }
  Object.assign(review.changes[1],{scene:2,lens:0,steady:true});
  assert.ok(applyFilm(state,song,t,review,selected(3)));
  const steady=filmTimeline(state,song);
  assert.equal(filmChanges(steady,review).some(c=>c.id==='shot-3'),false);
  Object.assign(review.changes[1],{scene:1,lens:4,steady:false});
  const swap=applyFilm(state,song,steady,review,selected(3));
  assert.ok(swap);
  assert.equal('steady' in take,false);
  assert.ok(swap.undo(song));
  assert.equal(take.steady,true);
  take.lens=4;
  assert.equal('steady' in frameAt(state,41),false);
  assert.equal('steady' in filmTimeline(state,song).shots[2],false);
  Object.assign(take,{lens:0,clip:{}});
  assert.equal('steady' in frameAt(state,41),false);
});


test('caption timing uses film seconds and distinguishes lyric spacing from a dropped line',async()=>{
  const {captionEvidence}=await import('./web/film-review.js');
  const lyrics=[{start:40.8,end:44.48},{start:45.92,end:48.96}];
  const t={start:31.44,end:48.96,style:0};
  const gap=captionEvidence(lyrics,t,13.5);
  assert.equal(gap.gap,true);assert.equal(gap.start.toFixed(2),'13.04');
  assert.equal(gap.end.toFixed(2),'14.48');
  assert.equal(captionEvidence(lyrics,t,14.53).gap,false);
  assert.equal(captionEvidence(lyrics,{...t,style:2},14.53),null);
});

test('filmstrip uses MP4 times and seeks to an actionable or manual finding, never a rejected one',async()=>{
  const {filmCells}=await import('./web/film-review.js');
  const t=filmTimeline(fixture(),song);
  const cells=filmCells(t,[{id:'shot-2',at:5,status:'rejected'},{id:'shot-3',at:9.5,status:'accepted'},{id:'shot-4',at:13.5,status:'manual'}]);
  assert.equal(cells.length,4);
  assert.equal(cells[0].start,0);
  assert.ok(Math.abs(cells[1].seek-4.721)<.00001);
  assert.equal(cells[2].seek,9.5);
  assert.equal(cells[3].seek,13.5);
  assert.ok(cells.every(c=>c.midpoint>c.start&&c.midpoint<t.end-t.start));
  assert.deepEqual(filmCells(null),[]);
});

test('preview changes just one camera, without touching saved timing or original shots',()=>{
  const state=fixture(),before=structuredClone(state),timeline=filmTimeline(state,song);
  const plan=trialShots(timeline,state,{...report().changes[1],scene:2,lens:0,steady:true});
  assert.deepEqual([plan.at,plan.from,plan.to],[2,40.851-31.44,44.414-31.44]);
  assert.deepEqual(plan.shots[2],{start:40.851,end:44.414,scene:2,lens:0,steady:true});
  plan.shots[1].lens=0;
  assert.deepEqual(state,before);
  assert.deepEqual(filmTimeline(state,song),timeline);
});

test('trial rejects locked, imported, out of date and invalid cameras',()=>{
  const state=fixture(),change=report().changes[1],timeline=filmTimeline(state,song);
  assert.equal(trialShots(timeline,state,{...change,id:'shot-1'}),null);
  assert.equal(trialShots(timeline,state,{...change,lens:99}),null);
  state.shots[2].lens=2;
  assert.equal(trialShots(timeline,state,change),null);
  state.shots[2].clip={src:'local'};
  assert.equal(trialShots(filmTimeline(state,song),state,change),null);
});
