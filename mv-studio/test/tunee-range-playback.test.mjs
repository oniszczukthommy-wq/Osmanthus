import test from 'node:test';
import assert from 'node:assert/strict';
import {createRangePlayer} from '../public/tunee-range.js';

class AudioMock extends EventTarget {
  constructor(){super();this.src='/sample.mp3';this.currentSrc=this.src;this.currentTime=0;this.ended=false;this.paused=true;this.calls=[];}
  play(){this.paused=false;return new Promise((resolve,reject)=>this.calls.push({resolve,reject}));}
  pause(){this.paused=true;this.dispatchEvent(new Event('pause'));}
}
test('用原生播放器暂停时，选段试听应同时停止且可再次开始',async()=>{
  const audio=new AudioMock(),reports=[],player=createRangePlayer(audio,()=>({start:1,end:10}),s=>reports.push(s));
  const started=player.toggle();audio.calls[0].resolve();await started;
  assert.equal(player.isActive(),true);
  audio.pause();
  assert.equal(player.isActive(),false);
  assert.equal(reports.at(-1),'已停止试听');
  const resumed=player.toggle();audio.calls[1].resolve();await resumed;
  assert.equal(player.isActive(),true);
  player.dispose();
});
test('过期的首次播放请求完成时，不应暂停用户重新启动的试听',async()=>{
  const audio=new AudioMock(),player=createRangePlayer(audio,()=>({start:1,end:10}));
  const old=player.toggle();await player.toggle();
  const latest=player.toggle();audio.calls[1].resolve();await latest;
  audio.calls[0].resolve();await old;
  assert.equal(player.isActive(),true);
  assert.equal(audio.paused,false);
  player.dispose();
});
test('试听到选段末尾时停止并回到选段起点',async()=>{
  const audio=new AudioMock(),reports=[],player=createRangePlayer(audio,()=>({start:2,end:6}),s=>reports.push(s));
  const started=player.toggle();audio.calls[0].resolve();await started;
  audio.currentTime=6;audio.dispatchEvent(new Event('timeupdate'));
  assert.equal(player.isActive(),false);
  assert.equal(audio.paused,true);
  assert.equal(audio.currentTime,2);
  assert.equal(reports.at(-1),'已试听选中片段');
  player.dispose();
});
