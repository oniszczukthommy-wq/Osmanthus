import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkReferenceFile,stageReference} from './reference-track.js';

test('reject invalid, oversized and unauthorized recordings before any request',async()=>{
  const unsupported = [{name:'a.mp3',size:0}, {name:'a.wav',size:10*1024*1024+1}, {name:'a.aac',size:2}];
  for(const file of unsupported) assert.throws(()=>checkReferenceFile(file));
  let calls = 0;
  const file={name:'试奏.WAV',size:2};
  await assert.rejects(stageReference(file,0.8,false,()=>calls++),/有权/);
  await assert.rejects(stageReference(file,0.7,true,()=>calls++),/相似度/);
  assert.equal(calls,0);
});

test('local staging sends binary and UTF-8 metadata to the same origin only',async()=>{
  const file={name:'试奏.WAV',size:2};
  for(const similarity of [0.2,0.8,1.3,1.5]){
    const reference=await stageReference(file,similarity,true,async(path,request)=>{
      assert.equal(path,'/api/creation/reference');
      assert.equal(request.body,file);
      assert.equal(decodeURIComponent(request.headers['X-Reference-Name']),file.name);
      assert.equal(Object.keys(request.headers).length,2);
      return {ok:true,json:async()=>({id:'local-id',name:file.name,duration:35})};
    });
    assert.deepEqual(reference,{id:'local-id',name:file.name,similarity,authorized:true});
  }
});

test('failed local staging surfaces the error instead of silently dropping the reference',async()=>{
  await assert.rejects(stageReference({name:'a.mp3',size:4},0.8,true,async()=>({
    ok:false,json:async()=>({error:'曲目不可读'})
  })),/曲目不可读/);
});

test('Bailian enforces byte limits, rights and reference modes before staging', async () => {
  const file = {name:'节奏.wav', size:320*1024};
  const send = () => assert.fail('unexpected request');
  assert.throws(()=>checkReferenceFile({...file,size:file.size-1},'bailian'),/320/);
  assert.throws(()=>checkReferenceFile({...file,size:25*1024*1024+1},'bailian'),/25/);
  checkReferenceFile({...file,size:25*1024*1024},'bailian');
  await assert.rejects(stageReference(file,'vocal',false,send,'bailian'),/阿里百炼/);
  await assert.rejects(stageReference(file,0.8,true,send,'bailian'),/参考方式/);
  await assert.rejects(stageReference(file,'mix',true,send,'bailian'),/参考方式/);
});

test('Bailian references preserve their individual role and never include legacy similarity', async () => {
  const file={name:'试奏.WAV',size:12*1024*1024};
  for (const mode of ['style','melody','vocal','arrange']) {
    const ref = await stageReference(file,mode,true,async (path,req) => {
      assert.equal(path,'/api/creation/reference?provider=bailian');
      assert.equal(req.body,file);
      assert.equal(decodeURIComponent(req.headers['X-Reference-Name']),file.name);
      return {ok:true,json:async()=>({id:'local-id',name:file.name})};
    },'bailian');
    assert.deepEqual(ref,{id:'local-id',name:file.name,provider:'bailian',mode,authorized:true});
  }
});
