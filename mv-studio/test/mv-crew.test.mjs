import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createMVDirector} from '../mv-director.mjs';
import {createTextUsage} from '../text-usage.mjs';

const input = {revision:0, selection:{mode:'lyrics',from:1,to:2}, idea:'沿海骑行', ratio:'9:16', productionMode:'narrative', confirmed:true};
const lyrics = [
  {start:0, end:3, text:'前文不发送'},
  {start:3, end:9, text:'等一盏灯'},
  {start:10, end:16, text:'风追着你'},
  {start:16, end:23, text:'后文不发送'}
];
const roles = [['brief','story'],['look','camera'],['summary','review']];
const success = (value, end='stop') => new Response(JSON.stringify({
  choices:[{finish_reason:end,message:{content:JSON.stringify(value)}}]
}));

function fixture(t, {key='test-only', limit=12, respond, analyze, lines=lyrics, duration=30}={}) {
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'mv-crew-')), file=path.join(data,'song.wav');
  fs.writeFileSync(file, 'private-audio-bytes');
  const usage=createTextUsage({data, environment:{MV_TEXT_TOTAL_LIMIT:limit, MV_TEXT_RATE_PER_MINUTE:limit}});
  const calls=[];
  const fetchImpl=usage.wrapFetch(async (url, options) => {
    const payload=JSON.parse(options.body);
    const context=JSON.parse(payload.messages[1].content);
    const n=calls.length;
    calls.push({url, payload, context});
    const [heading,field]=roles[n%3];
    const answer={[heading]:heading+' 全局', shots:context.slots.map(s=>({id:s.id,[field]:s.id+' '+field}))};
    return respond ? respond(n, answer, options) : success(answer);
  });
  const director=createMVDirector({
    data,key,model:'configured-text',audioPath:()=>file,fetchImpl,
    analyze:analyze||((_file,_ff,range)=>{
      const beats=Array.from({length:Math.floor(range.duration*2)},(_,i)=>range.start+i/2);
      return {rhythm:{bpm:120,confidence:.91,beats,accents:beats.filter((_,i)=>i%4===0)}};
    })
  });
  t.after(()=>{director.close();fs.rmSync(data,{force:true,recursive:true});});
  const session=director.open({
    id:randomUUID(),title:'private-project-title',source:{id:randomUUID()+'.wav',duration},
    lyrics:lines,manualLyrics:'private-manual-lyrics'
  });
  const crew=(patch={},signal)=>director.crew(session.id,{...input,...patch},signal);
  return {director,session,crew,data,file,calls,usage};
}

test('分镜、摄影和剪辑共享试排镜号与上下文，只发送选中歌词，保留原工程', async t=>{
  const {director,session,crew,calls,data,usage}=fixture(t);
  const preview=await director.timing(session.id,{revision:0,selection:input.selection});
  const result=await crew();
  assert.equal(calls.length,3);
  assert.equal(usage.status().usedTotal,3);
  assert.equal(result.model,'configured-text');
  assert.equal(result.shots.length,preview.slots.length);
  assert.deepEqual(result.shots,preview.slots.map((s,i)=>({
    id:'shot-'+(i+1),story:'shot-'+(i+1)+' story',camera:'shot-'+(i+1)+' camera',review:'shot-'+(i+1)+' review'
  })));
  const [story,cinematography,edit]=calls.map(c=>c.context);
  assert.equal(story.idea,input.idea);
  assert.equal(story.ratio,'9:16');
  assert.equal(story.productionMode,'narrative');
  assert.deepEqual(story.lyrics,lyrics.slice(1,3));
  assert.equal(story.slots[0].musicCue.bpm,120);
  assert.deepEqual(story.slots.map(({start,end})=>({start,end})), preview.slots.map(({start,end})=>({start,end})));
  assert.equal(cinematography.director.brief,result.brief);
  assert.equal(cinematography.director.shots[0].story,result.shots[0].story);
  assert.deepEqual(edit.director,cinematography.director);
  assert.equal(edit.photography.look,result.look);
  assert.equal(edit.photography.shots.at(-1).camera,result.shots.at(-1).camera);
  assert.equal(result.summary,'summary 全局');
  for(const [i,{payload,context,url}] of calls.entries()){
    assert.equal(url,'https://api.deepseek.com/chat/completions');
    assert.equal(payload.model,result.model);
    assert.equal(payload.messages[0].role,'system');
    assert.match(payload.messages[0].content,[/分镜导演/,/摄影美术/,/剪辑审片/][i]);
    assert.deepEqual(context.slots,story.slots);
    assert.doesNotMatch(JSON.stringify(payload),/private-|前文|后文|test-only|\.wav|https:/);
  }
  assert.deepEqual(director.get(session.id),session);
  for(const name of ['jobs','media','versions'])assert.deepEqual(fs.readdirSync(path.join(data,'mv-director',name)),[]);
});

test('均分歌词只传文字，不声称时间精确；节拍不足时不给假拍点', async t=>{
  const {director,session,crew,calls}=fixture(t,{analyze:()=>({})});
  const next=director.setLyrics(session.id,{text:'一起走\n一起唱',start:4,span:9});
  await crew({revision:next.revision,selection:{mode:'range',start:4,end:13},productionMode:'legacy'});
  assert.equal(calls[0].context.lyricsSource,'manual-even');
  assert.deepEqual(calls[0].context.lyrics,[{text:'一起走'},{text:'一起唱'}]);
  assert.equal(calls[0].context.slots.length,1);
  assert.equal(calls[0].context.slots[0].musicCue,undefined);
});

test('禁用、无确认、过时版本、未知输入、过长选段都不发请求', async t=>{
  const disabled=fixture(t,{key:''});
  await assert.rejects(disabled.crew(),{status:503});
  assert.equal(disabled.usage.status().usedTotal,0);
  const {crew,usage}=fixture(t,{duration:160,analyze:()=>({})});
  for(const bad of [
    {confirmed:false},{confirmed:1},{confirmed:'true'},{confirmed:undefined},{idea:'长'.repeat(3001)},
    {idea:{}},{model:'other'},{ratio:'9:7'},{selection:{mode:'full',url:'file.wav'}},
    {productionMode:'bogus'},{selection:{mode:'range',start:0,end:2.01,file:'secret'}},
    {selection:{mode:'range',start:-1,end:20}},{selection:{mode:'full'}},
    {selection:{mode:'range',start:0,end:110}}
  ]) await assert.rejects(crew(bad),{status:400});
  await assert.rejects(crew({revision:2}),{status:409});
  assert.equal(usage.status().usedTotal,0);
  const large=fixture(t,{lines:Array.from({length:8},()=>({start:0,end:2,text:'歌'.repeat(600)}))});
  await assert.rejects(large.crew({selection:{mode:'range',start:0,end:8}}),{status:400});
  assert.equal(large.calls.length,0);
});

test('额度不足时中止接力，不请求剩余角色或写入新任务', async t=>{
  const {usage,crew,calls,director,session}=fixture(t,{limit:1});
  await assert.rejects(crew(),{status:429});
  assert.equal(usage.status().usedTotal,1);
  assert.equal(calls.length,1);
  assert.deepEqual(director.get(session.id),session);
});

test('模型输出缺镜、错序、无效字段、超长、截断、超限、网络异常都不能重试或继续接力', async t=>{
  for(const [i,respond] of [
    a=>{a.shots.pop();return success(a);},
    a=>{a.shots.reverse();return success(a);},
    a=>{a.shots[0].id=null;return success(a);},
    a=>success({...a,extra:1}),
    a=>{a.shots[0].story='';return success(a);},
    a=>{a.shots[0].camera='拍'.repeat(81);return success(a);},
    a=>{a.shots[0].review='看'.repeat(81);return success(a);},
    a=>success(a,'length'),
    ()=>new Response('private-untrusted-provider-response'),
    ()=>new Response('x'.repeat(64001)),
    ()=>{throw Error('private-upstream-error');}
  ].entries()) {
    const stage=[0,1,2,0,0,1,2,2,1,0,2][i];
    const {crew,calls,director,session}=fixture(t,{respond:(n,a)=>n===stage?respond(a):success(a)});
    await assert.rejects(crew(),e=>e.status===502&&!/private-/.test(e.message));
    assert.equal(calls.length,stage+1);
    assert.deepEqual(director.get(session.id),session);
  }
});

test('重复提交、用户离开和工程切换不会引发额外文字调用', async t=>{
  for(const change of ['abort','lyrics','source','close']){
    const pending=Promise.withResolvers(), started=Promise.withResolvers();
    const {director,session,crew,calls,file}=fixture(t,{respond:async(n,a)=>{
      started.resolve();
      await pending.promise;
      return success(a);
    }});
    const controller=new AbortController();
    const task=crew({},controller.signal);
    await started.promise;
    await assert.rejects(crew(),{status:409});
    if(change==='abort')controller.abort();
    if(change==='lyrics')director.setLyrics(session.id,{text:'更新歌词',start:0,span:6});
    if(change==='source')fs.writeFileSync(file,'replaced');
    if(change==='close')director.close();
    pending.resolve();
    await assert.rejects(task,{status:409});
    assert.equal(calls.length,1);
  }
});

test('协作 HTTP 接口遵循模型开关和请求体积限制', async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'crew-http-'));
  const previous={MV_DATA_DIR:process.env.MV_DATA_DIR,MV_DISABLE_MODELS:process.env.MV_DISABLE_MODELS};
  process.env.MV_DATA_DIR=data;
  process.env.MV_DISABLE_MODELS='1';
  const {createServer}=await import('../server.mjs');
  const server=createServer();
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    for(const [k,v] of Object.entries(previous)) if(v==null)delete process.env[k];else process.env[k]=v;
    fs.rmSync(data,{recursive:true,force:true});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const caps=await (await fetch(base+'/api/capabilities')).json();
  assert.equal(caps.mvDirectorCrew,false);
  const request=payload=>fetch(base+'/api/mv-director/'+randomUUID()+'/crew',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
  });
  assert.equal((await request(input)).status,503);
  assert.equal((await request({...input,idea:'x'.repeat(25000)})).status,413);
});
