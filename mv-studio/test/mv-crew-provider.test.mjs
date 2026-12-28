import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {crewConnection,crewReceipt} from '../mv-crew-provider.mjs';
import {newMvProject} from '../public/mv-create-domain.js';

const legacy = {key:'previous-credential',model:'deepseek-test'};
const crewEnv = {MV_DISABLE_MODELS:'1',MV_CREW_ENABLED:'1',MV_CREW_BAILIAN_KEY:'crew-test-only'};
const envModels = {MV_CREW_DIRECTOR_MODEL:'qwen-test-d',MV_CREW_CAMERA_MODEL:'qwen-test-c',MV_CREW_EDIT_MODEL:'qwen-test-e'};

test('百炼导演组必须明确启用，通用音乐、视频密钥不能绕过模型开关',()=>{
  assert.equal(crewConnection({},legacy).service,'deepseek');
  for(const env of [
    {MV_DISABLE_MODELS:'1'},
    {...crewEnv,MV_CREW_ENABLED:undefined},
    {...crewEnv,MV_CREW_ENABLED:'true'},
    {...crewEnv,MV_CREW_BAILIAN_KEY:' ',BAILIAN_MUSIC_API_KEY:'test',DASHSCOPE_API_KEY:'test'},
    {...crewEnv,MV_CREW_ENABLED:'0',MV_DISABLE_MODELS:'0'},
    {...crewEnv,MV_CREW_CAMERA_MODEL:'https://invalid.example/model'},
    {...crewEnv,MV_CREW_EDIT_MODEL:'sk-invalid'}
  ]) assert.equal(crewConnection(env,legacy),null);
  const custom=crewConnection({...crewEnv,...envModels},legacy);
  assert.equal(custom.key,crewEnv.MV_CREW_BAILIAN_KEY);
  assert.deepEqual(custom.models,{director:'qwen-test-d',camera:'qwen-test-c',edit:'qwen-test-e'});
  const standard=crewConnection(crewEnv);
  assert.deepEqual(standard.models,{director:'qwen4-max',camera:'qwen3.8-max',edit:'qwen3.8-flash'});
});

test('只返回请求标识、模型和已报告的用量，不能把任意响应字段交给前端',()=>{
  const config=crewConnection(crewEnv);
  const record=crewReceipt('edit',config,new Response(null,{headers:{'x-request-id':'sk-hidden'}}),{
    id:config.key,model:'private/path',request_id:'valid-id',usage:{
      prompt_tokens:30,completion_tokens:-1,total_tokens:'invalid',other:config.key
    }
  });
  assert.deepEqual(record,{role:'edit',model:config.models.edit,requestId:'valid-id',usage:{prompt_tokens:30}});
  assert.equal(crewReceipt('edit',config,{},{}).requestId,null);
});

function silence(){
  const frames=8*8000, buffer=Buffer.alloc(44+frames*2);
  buffer.write('RIFF');buffer.writeUInt32LE(buffer.length-8,4);buffer.write('WAVEfmt ',8);
  buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);
  buffer.writeUInt32LE(8000,24);buffer.writeUInt32LE(16000,28);buffer.writeUInt16LE(2,32);
  buffer.writeUInt16LE(16,34);buffer.write('data',36);buffer.writeUInt32LE(frames*2,40);
  return buffer;
}

test('仅启用百炼文字导演组，三种真实 HTTP 路由能力隔离，三个独立角色调用共用限额',async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'mv-crew-provider-'));
  const realFetch=globalThis.fetch;
  const env={...crewEnv,...envModels,MV_ENV_FILE:'',MV_DATA_DIR:temp,MV_TEXT_TOTAL_LIMIT:'3',
    MV_TEXT_DAILY_LIMIT:'10',MV_TEXT_RATE_PER_MINUTE:'8',MV_TEXT_MAX_CONCURRENT:'2',
    DEEPSEEK_API_KEY:'deepseek-test-only',DASHSCOPE_API_KEY:'dashscope-test-only'};
  const before=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  Object.assign(process.env,env);
  const sent=[];
  let server;
  t.after(async()=>{
    if(server?.listening)await new Promise(done=>server.close(done));
    globalThis.fetch=realFetch;
    for(const [key,val] of Object.entries(before)){
      if(val==null)delete process.env[key];else process.env[key]=val;
    }
    fs.rmSync(temp,{force:true,recursive:true});
  });
  globalThis.fetch=async (url,options)=>{
    const payload=JSON.parse(options.body);
    const context=JSON.parse(payload.messages[1].content);
    const i=sent.length;
    sent.push({url,options,payload,context});
    const [head,field]=[['brief','story'],['look','camera'],['summary','review']][i];
    const content=JSON.stringify({[head]:head,shots:context.slots.map(s=>({id:s.id,[field]:field}))});
    return new Response(JSON.stringify({model:payload.model+'-version',id:'chatcmpl-'+i,
      usage:{prompt_tokens:100+i,completion_tokens:50,total_tokens:150+i},
      choices:[{finish_reason:'stop',message:{content}}]}),{headers:{'x-request-id':'provider-'+i}});
  };
  const {createServer}=await import('../server.mjs');
  server=createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const post=(route,data)=>realFetch(base+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  const caps=await (await realFetch(base+'/api/capabilities')).json();
  assert.equal(caps.mvDirectorCrew,true);
  assert.deepEqual(caps.mvCrewModels,crewConnection(env).models);
  assert.equal(caps.deepseek,false);
  assert.equal(caps.aliyunVideo.available,false);
  assert.equal(caps.canvas.visualAnalysis,false);
  const uploaded=await realFetch(base+'/api/upload',{method:'POST',headers:{'x-filename':'demo.wav'},body:silence()});
  assert.equal(uploaded.status,201);
  const {source}=await uploaded.json();
  const project=newMvProject({source,start:0,end:8,title:'本地测试',lyrics:'风来',
    timedLyrics:[{start:1,end:6,text:'风来'}]},randomUUID());
  await post('/api/canvas-projects',{project});
  const {session}=await (await post('/api/mv-director/open',{project_id:project.id})).json();
  const endpoint='/api/mv-director/'+session.id+'/crew';
  const body={revision:session.revision,selection:{mode:'full'},idea:'一条路',ratio:'16:9',confirmed:true};
  assert.equal((await post(endpoint,{...body,confirmed:false})).status,400);
  assert.equal((await post(endpoint,{...body,model:'qwen-client'})).status,400);
  assert.equal(sent.length,0);
  const response=await post(endpoint,body);
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.calls.length,3);
  assert.doesNotMatch(JSON.stringify([caps,result]),/test-only|Authorization|Bearer/);
  const models=Object.values(caps.mvCrewModels);
  for(const [i,{url,options,payload,context}] of sent.entries()){
    assert.equal(url,'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
    assert.equal(options.headers.Authorization,'Bearer '+env.MV_CREW_BAILIAN_KEY);
    assert.equal(options.redirect,'error');
    assert.equal(payload.model,models[i]);
    assert.equal(payload.enable_thinking,false);
    assert.equal(payload.thinking,undefined);
    assert.equal(payload.response_format.type,'json_object');
    assert.equal(context.director?.brief,i>=1?'brief':undefined);
    assert.equal(context.photography?.look,i>=2?'look':undefined);
    assert.equal(context.calls,undefined);
    assert.deepEqual(result.calls[i],{role:['director','camera','edit'][i],model:models[i]+'-version',
      usage:{prompt_tokens:100+i,completion_tokens:50,total_tokens:150+i},requestId:'provider-'+i});
  }
  assert.equal((await post(endpoint,body)).status,429);
  assert.equal(sent.length,3);
  assert.equal(fs.readdirSync(path.join(temp,'text-usage','total')).length,3);
});
