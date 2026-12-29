import test from 'node:test';
import assert from 'node:assert/strict';
import {newCreation,creationRange,looks,shotInstruction} from '../public/mv-creation-path.js';
import {startWorkflow,workflowState,musicProfile,selectDirection,prepareScript,distributeLines,movieCaptions,changeAsset,filmAssets,updateShot,availableTakes,activeTake,workflowText} from '../public/mv-workflow-domain.js';
import {movieFrames,videoSize} from '../public/mv-workflow-media.js';

const song={title:'片段',source:{duration:100},lyrics:[
  {start:12,end:15,text:'第一句'},{start:15,end:22,text:'第二句'},
  {start:22,end:25,text:'跨镜头的歌词'},{start:25,end:31,text:'第四句'}
],plan:{summary:'片段',characters:[{id:'character-1',name:'她',description:'浅色风衣'}],scenes:[{id:'scene-1',name:'街角'}],shots:[
  {id:'s',start:12,end:32,description:'从窗口向外望'}
]}};
function make(){
  const d=newCreation(song,creationRange(song,12,20));startWorkflow(d);return d;
}
test('a single draft advances through workflow and keeps chat edits and locks',()=>{
  const d=make();
  assert.equal(d.workflow.step,0);assert.equal(d.stage,'route');
  prepareScript(song,d);
  assert.equal(d.workflow.step,1);assert.equal(d.stage,'cut');
  const first=d.shots[0];first.locked=true;
  const instruction=shotInstruction('第二镜改成水面','',d.shots);
  Object.assign(d.shots[1],instruction.changes);
  selectDirection(d,1,looks[1]);assert.equal(d.workflow.dirty,true);
  prepareScript(song,d);assert.equal(d.shots[0],first);
  assert.equal(d.shots[1].description,'水面');
  assert.throws(()=>updateShot(d,0,{description:'覆盖'}),/锁定/);
  assert.match(workflowText(d),/水面/);
  assert.equal(startWorkflow(d).step,1);
  delete d.workflow;assert.equal(workflowState(d).step,3);
});
test('styling an existing narrative keeps its cast, scene, shot media and corrected lyrics',()=>{
  const d=make();prepareScript(song,d);
  d.shots[0].take=1;d.shots[1].localVideo='my-clip';
  updateShot(d,0,{lyric:'改过的歌词'});
  selectDirection(d,0,looks[0]);prepareScript(song,d);
  assert.equal(d.subject,'她');assert.equal(d.place,'街角');
  assert.equal(d.shots[0].asset,'s');assert.equal(d.shots[0].take,1);
  assert.equal(d.shots[0].lyric,'改过的歌词');
  assert.equal(d.shots[1].localVideo,'my-clip');
  assert.match(workflowText(d),/雨夜电影/);
  selectDirection(d,2,looks[2]);prepareScript(song,d);
  assert.equal(d.shots[0].asset,null);assert.equal(d.shots[0].take,undefined);
});
test('role-specific changes are shared and asset history stays independent',()=>{
  const d=make();prepareScript(song,d);
  changeAsset(song,d,'character-1','阿音','黑色短发','photo');
  changeAsset(song,d,'scene-1','屋顶','天台','city');
  const [cast,scene]=filmAssets(song,d);
  assert.equal(cast.history[0].name,'她');assert.equal(cast.photo,'photo');
  assert.equal(scene.name,'屋顶');assert.equal(scene.history[0].name,'街角');
  assert.match(workflowText(d),/阿音/);
  assert.equal(song.plan.characters[0].name,'她');
});
test('lyrics crossing cut boundaries are assigned once, manual corrections affect the timeline',()=>{
  const d=make();prepareScript(song,d);
  assert.deepEqual(d.shots.flatMap(s=>s.lyric.split('\n').filter(Boolean)),song.lyrics.map(l=>l.text));
  assert.equal(distributeLines(song.lyrics,d.shots).flat().length,song.lyrics.length);
  updateShot(d,0,{lyric:'修改上句\n修改下句'});
  const result=movieCaptions(song,d);
  assert.equal(result[0].text,'修改上句');assert.equal(result[0].end,result[1].start);
  assert.equal(song.lyrics[0].text,'第一句');
  assert.ok(musicProfile(song,d.range).includes('4 句歌词'));
});
test('only matching shot history can become an active take; still and reclip never leak footage',()=>{
  const d=make();prepareScript(song,d);const shot=d.shots[1];
  const songWithHistory={...song,outputs:[{id:'v1',url:'take1',duration:20},{id:'v2',url:'take2',duration:20}],
    unit:{reports:{v1:{storyboard:{shots:d.shots}},v2:{storyboard:{shots:d.shots}}}}};
  assert.equal(availableTakes(songWithHistory,shot).length,2);
  assert.equal(activeTake(songWithHistory,shot).url,'take2');
  assert.equal(activeTake(songWithHistory,{...shot,take:0}).offset,shot.start-12);
  assert.equal(activeTake(songWithHistory,{...shot,still:true}),null);
  assert.equal(activeTake(songWithHistory,{...shot,start:shot.start+1}),null);
  assert.equal(activeTake(songWithHistory,{...shot,asset:null}),null);
});
test('24 fps schedule uses absolute source time, the chosen take offset and precise last frame',()=>{
  const range={start:31.44,end:48.96,duration:17.52};
  const list=movieFrames([{offset:0,end:36.101},{offset:4.661,end:43.226},{offset:11.786,end:48.96}],range);
  const all=list.flat();assert.equal(all.length,421);assert.equal(all[0].at,31.44);
  assert.ok(Math.abs(all.at(-1).time+all.at(-1).duration-range.duration)<1e-6);
  for(const s of all)assert.ok(Math.abs(s.input-s.time)<1e-6);
  assert.deepEqual(videoSize('9:16',1080),[1080,1920]);
  assert.deepEqual(videoSize('16:9'),[1280,720]);
  assert.throws(()=>videoSize('NaN'),/画幅/);
});
