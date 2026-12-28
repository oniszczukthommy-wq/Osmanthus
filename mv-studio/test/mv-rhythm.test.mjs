import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createMVDirector} from '../mv-director.mjs';
import {musicFeatures,PCM_RATE} from '../mv-rhythm.mjs';
import {musicSlots,selectMusicRange,videoRecipe} from '../public/mv-director-domain.js';

function pcm(seconds, sample) {
  const buf=Buffer.alloc(seconds*PCM_RATE*2);
  for(let i=0;i<buf.length/2;i++) buf.writeInt16LE(Math.round(25000*sample(i/PCM_RATE)),2*i);
  return buf;
}
function clickTrack(bpm,seconds=22) {
  return pcm(seconds,time=>{
    if (time<.24) return 0;
    const beat=(time-.24)*bpm/60, elapsed=(beat%1)*60/bpm;
    const strength=Math.floor(beat)%4 ? .35 : 1;
    return strength*Math.sin(2*Math.PI*elapsed*220)*Math.exp(-elapsed*50);
  });
}
function wave(bytes) {
  const h=Buffer.alloc(44);
  h.write('RIFF'); h.writeUInt32LE(bytes.length+36,4); h.write('WAVEfmt ',8); h.writeUInt32LE(16,16);
  h.writeUInt16LE(1,20); h.writeUInt16LE(1,22); h.writeUInt32LE(PCM_RATE,24);
  h.writeUInt32LE(2*PCM_RATE,28); h.writeUInt16LE(2,32); h.writeUInt16LE(16,34);
  h.write('data',36); h.writeUInt32LE(bytes.length,40);
  return Buffer.concat([h,bytes]);
}
function assertCoverage(slots,range) {
  assert.equal(slots[0].start,range.start);
  assert.equal(slots.at(-1).end,range.end);
  for(const [i,s] of slots.entries()) {
    assert.equal(s.id,`shot-${i+1}`);
    if(i)assert.equal(slots[i-1].end,s.start);
    assert.equal(s.duration,+(s.end-s.start).toFixed(3));
    assert(s.duration>=2 && s.duration<=10);
    if (s.musicCue?.impactAt!=null)assert(s.musicCue.impactAt>0 && s.musicCue.impactAt<s.duration);
  }
}

test('BPM、选区绝对时间和强拍由实际音频决定，起音偏移与重音位置可核对',()=>{
  for(const bpm of [72,84,101,120,123.45,160,180]) {
    const range={start:13.55,end:35.55,duration:22};
    const {rhythm:r}=musicFeatures(clickTrack(bpm),range);
    assert(Math.abs(r.bpm-bpm)<.1);
    assert(r.confidence>.6 && r.confidence<=1);
    assert(Math.abs(r.beats[0]-13.79)<.02);
    assert(r.beats.every((t,i)=>t>=range.start && t<range.end && Math.abs(t-(13.79+i*60/bpm))<.03));
    assert.deepEqual(r.accents,r.beats.filter((_,i)=>i%4===0));
  }
});

test('静音、持续音、无周期噪声及证据不足的短片段不虚构拍点',()=>{
  let state=123;
  const noise=()=>((state=(state*1664525+1013904223)>>>0)/2**32-.5);
  for(const bytes of [pcm(20,()=>0),pcm(20,t=>Math.sin(t*2*Math.PI*330)),pcm(20,noise),clickTrack(120,2)]) {
    const range={start:10,end:10+bytes.length/PCM_RATE/2,duration:bytes.length/PCM_RATE/2};
    const a=musicFeatures(bytes,range);
    assert.deepEqual(a.rhythm,{bpm:null,confidence:0,beats:[],accents:[]});
    const slots=musicSlots({source:{duration:40}},range,a);
    assertCoverage(slots,range);
    assert(slots.every(x=>!x.musicCue));
  }
});
test('同一节拍上优先靠近歌词分句，均分字幕不冒充真实乐句，低置信度回退',()=>{
  const range={start:21,end:41,duration:20};
  const lyrics=Array.from({length:4},(_,i)=>({start:21.06+i*5,end:26+i*5,text:'重复歌词'}));
  const song={source:{duration:50},lyrics};
  const beats=Array.from({length:40},(_,i)=>21+i*.5);
  const analysis={rhythm:{bpm:120,confidence:.8,beats,accents:beats.filter((_,i)=>i%4===0)}};
  const aligned=musicSlots(song,range,analysis);
  assertCoverage(aligned,range);
  assert.deepEqual(aligned.map(s=>s.start),[21,26,31,36]);
  assert(aligned.slice(1).every(s=>s.musicCue.entry.includes('乐句')));
  const even=musicSlots({...song,lyricsSource:'manual-even'},range,analysis);
  assert(even.every(s=>!s.musicCue.entry.includes('乐句')));
  assert.deepEqual(even.map(s=>s.start),musicSlots({...song,lyrics:[]},range,analysis).map(s=>s.start));
  const weak=musicSlots(song,range,{rhythm:{...analysis.rhythm,confidence:.15}});
  assert.deepEqual(weak,musicSlots(song,range,{}));
});
test('整首十分钟与任意短选段均连续覆盖，边界镜头符合供应商限制',()=>{
  const song={source:{duration:620}};
  for(const duration of [2,3.99,4,7.63,10,10.001,10.89,15.67,18.992,125.97,600]) {
    const range=selectMusicRange(song,{mode:'range',start:7.125,end:7.125+duration});
    const beats=Array.from({length:Math.floor(duration*2)},(_,i)=>7.27+i*.5);
    const slots=musicSlots(song,range,{rhythm:{bpm:120,confidence:.91,beats,accents:beats.filter((_,i)=>i%4===0)}});
    assertCoverage(slots,range);
    for(const shot of slots) {
      const recipe=videoRecipe({...shot,description:'镜头平移'},{materialId:'ref'},'9:16');
      assert(recipe.duration>=2 && recipe.duration<=10);
      assert(recipe.duration>=shot.duration);
    }
    if(duration<=10)assert.equal(slots.length,1);
  }
});
test('导演计划和视频请求使用同一音乐重音，整篇改写后保持时间且不重写旧工程', async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'os-mv-rhythm-'));
  const file=path.join(data,'click.wav');
  fs.writeFileSync(file,wave(clickTrack(120,32)));
  const calls=[];
  const fetchImpl=async(_url,options)=>{
    const messages=JSON.parse(options.body).messages;
    const context=JSON.parse(messages[1].content);
    calls.push({context,system:messages[0].content});
    const content=JSON.stringify({summary:'沿海骑行',style:'电影质感',characters:[],
      scenes:[{name:'路面',description:'雨后地面'}],
      shots:(context.slots||context.plan.shots).map(s=>({id:s.id,name:'车轮',description:'车轮从水洼旁掠过',sceneId:'scene-1',characterIds:[],musicCue:{impactAt:999}}))});
    return {ok:true,text:async()=>JSON.stringify({choices:[{finish_reason:'stop',message:{content}}]})};
  };
  const d=createMVDirector({data,key:'test-only',ffmpeg:process.env.FFMPEG_BIN||'ffmpeg',audioPath:()=>file,fetchImpl});
  t.after(()=>{d.close();fs.rmSync(data,{recursive:true,force:true});});
  let session=d.open({id:randomUUID(),title:'夜行',source:{id:randomUUID()+'.wav',duration:32},lyrics:[]});
  async function run(kind,input) {
    const job=d.start({session_id:session.id,revision:session.revision,request_id:randomUUID(),kind,input});
    await d.refresh(job.id);
    assert.equal(d.job(job.id).status,'ready',d.job(job.id).message);
    session=d.get(session.id);
  }
  const selection={mode:'range',start:4,end:29};
  const preview=await d.timing(session.id,{selection,revision:session.revision});
  assert.equal(calls.length,0);
  assert.deepEqual(d.get(session.id),session);
  assert.deepEqual(fs.readdirSync(path.join(data,'mv-director/jobs')),[]);
  await run('prepare',{selection,idea:'雨夜',ratio:'16:9',references:[]});
  const {context,system}=calls[0];
  assert.match(system,/impactAt/);
  assert.equal(session.analysis.rhythm.bpm,120);
  assert(session.analysis.rhythm.beats[0]>=4);
  assert.equal(context.analysis.rhythm.beats,undefined);
  assert.equal(context.analysis.rhythm.bpm,120);
  assertCoverage(session.plan.shots,session.range);
  assert.deepEqual(preview.slots,session.plan.shots.map(s=>({start:s.start,end:s.end,
    accent:s.musicCue.impactAt==null?null:+(s.start+s.musicCue.impactAt).toFixed(3)})));
  assert.deepEqual(session.plan.shots.map(s=>s.musicCue),context.slots.map(s=>s.musicCue));
  const shot=session.plan.shots[0], recipe=videoRecipe(shot,{materialId:'frame'},'16:9');
  assert(recipe.prompt.includes(`第${shot.musicCue.impactAt}秒`));
  const oldRecipe=videoRecipe({...shot,musicCue:undefined},{materialId:'frame'},'16:9');
  assert.equal(oldRecipe.prompt,shot.description+'。保持首帧的主体外貌、服装、场景和画风。自然连续运动，画面不添加文字。');
  await run('revise',{target:'all',instruction:'雨后清晨'});
  assert.deepEqual(session.plan.shots.map(s=>s.musicCue),context.slots.map(s=>s.musicCue));
  assert.equal(calls.length,2);
});

test('本地试排合并重复请求、限制并发、拒绝过期工程及被替换的音频',async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'mv-timing-concurrent-'));
  const audio=path.join(data,'song.wav');
  fs.writeFileSync(audio,'original');
  const pending=[];
  const d=createMVDirector({data,audioPath:()=>audio,analyze:()=>new Promise(resolve=>pending.push(resolve))});
  t.after(()=>{d.close();fs.rmSync(data,{recursive:true,force:true});});
  const s=d.open({id:randomUUID(),source:{id:randomUUID()+'.wav',duration:30},lyrics:[]});
  const preview=(start,revision=0)=>d.timing(s.id,{revision,selection:{mode:'range',start,end:start+12}});
  const p=preview(0),same=preview(0),other=preview(2);
  assert.equal(pending.length,2);
  await assert.rejects(preview(3),{status:429});
  pending[0]({});
  assert.deepEqual(await p,await same);
  assert.equal((await p).bpm,null);
  assert((await p).slots.every(s=>s.accent===null));
  d.setLyrics(s.id,{lines:[{start:4,end:9,text:'新歌词'}]});
  pending[1]({});
  await assert.rejects(other,{status:409});
  await assert.rejects(preview(0),{status:409});
  const changed=preview(4,1);
  fs.writeFileSync(audio,'swapped');
  pending[2]({});
  await assert.rejects(changed,{status:409});
  await assert.rejects(preview(4,1),{status:409});
  assert.equal(pending.length,3);
});

test('关闭模型后，试排 HTTP 接口按歌词和整曲选段，保留原始工程与选段',async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'mv-timing-http-'));
  const previous={MV_DATA_DIR:process.env.MV_DATA_DIR,MV_DISABLE_MODELS:process.env.MV_DISABLE_MODELS};
  process.env.MV_DATA_DIR=data;process.env.MV_DISABLE_MODELS='1';
  const {createServer}=await import('../server.mjs');
  const server=createServer();
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    for(const [k,v] of Object.entries(previous))if(v==null)delete process.env[k];else process.env[k]=v;
    fs.rmSync(data,{recursive:true,force:true});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const post=(route,data)=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const {newMvProject}=await import('../public/mv-create-domain.js');
  const res=await fetch(base+'/api/upload',{method:'POST',headers:{'x-filename':'demo.wav'},body:wave(clickTrack(120,24))});
  assert.equal(res.status,201);
  const {source}=await res.json();
  const project=newMvProject({source,start:0,end:10,title:'试排',lyrics:'一句\n两句',timedLyrics:[
    {start:3,end:9,text:'一句'},{start:10,end:16,text:'两句'}]},randomUUID());
  await post('/api/canvas-projects',{project});
  const {session}=await (await post('/api/mv-director/open',{project_id:project.id})).json();
  const endpoint=`/api/mv-director/${session.id}/timing`;
  const req=selection=>post(endpoint,{revision:session.revision,selection});
  const preview=await req({mode:'lyrics',from:0,to:1});
  assert.equal(preview.status,200);
  const result=await preview.json();
  assert.deepEqual(Object.keys(result).sort(),['bpm','confidence','slots']);
  assert.equal(result.bpm,120);
  assert.equal(result.slots[0].start,2.82);
  assert.equal(result.slots.at(-1).end,16.3);
  assert(result.slots.every(s=>s.accent>s.start&&s.accent<s.end));
  assert.equal((await (await req({mode:'full'})).json()).slots.at(-1).end,24);
  assert.equal((await req({mode:'range',start:-1,end:16})).status,400);
  assert.equal((await post(endpoint,{selection:{mode:'full'},revision:55})).status,409);
  assert.equal((await post(endpoint,{selection:{mode:'full'},revision:0,file:'/tmp/no'})).status,400);
  const state=JSON.parse(fs.readFileSync(path.join(data,'mv-director/sessions',session.id+'.json'),'utf8'));
  assert.equal(state.revision,session.revision);
  assert.deepEqual(state.range,session.range);
  assert.equal(state.plan,null);
  assert.deepEqual(fs.readdirSync(path.join(data,'mv-director/jobs')),[]);
});
