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
