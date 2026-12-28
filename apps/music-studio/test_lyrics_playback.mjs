import assert from 'node:assert/strict';
import {lyricSource,lineAt,lyricSyncMessage,lyricScrollTop} from './lyrics.js';
const current={id:'one',title:'原工程',source_sha256:'hash'},state={playing:false,currentTime:12},legacy={paused:true,currentTime:4};
const native={id:'two',kind:'preview',time:66.4,song:{title:'正在试听的歌',lyrics:'新的歌词'}};
const source=lyricSource(current,null,state,legacy,native);assert.equal(source.id,'two');assert.equal(source.kind,'candidate');assert.equal(source.time,66.4);assert.equal(source.lyrics,'新的歌词');
const pure=lyricSource(current,null,state,legacy,{...native,song:{instrumental:true}});assert.equal(pure.instrumental,true);
const engine=lyricSource(current,{id:'stale',stage:'generating'},state,legacy,{id:'one',kind:'engine',time:123});assert.equal(engine.kind,'project');assert.equal(engine.time,123);assert.equal(engine.id,'one');
assert.equal(lineAt([],12),-1);assert.equal(lineAt([{start:20,end:24}],12),-1);assert.equal(lineAt([{start:20,end:24}],22),0);assert.equal(lineAt([{start:20,end:24}],24),-1);
assert.match(lyricSyncMessage(source,{stage:'error',error:'缺少歌词对齐组件'},true),/无法跟随.*缺少歌词对齐组件/);
assert.equal(lyricSyncMessage(source,{stage:'ready',lines:[{start:1,end:3}]},true),'');
assert.match(lyricSyncMessage(source,{stage:'ready',lines:[]},true),/时间轴为空/);
assert.match(lyricSyncMessage(source,null,false),/播放这首歌/);
assert.match(lyricSyncMessage(source,null,true,true),/音频就绪/);
assert.match(lyricSyncMessage({...source,kind:'generation'},null,true),/歌曲音频就绪/);
assert.equal(lyricSyncMessage({...source,instrumental:true},null,true),'');
assert.equal(lyricScrollTop({scrollTop:100,clientHeight:300,getBoundingClientRect:()=>({top:200})},{clientHeight:40,getBoundingClientRect:()=>({top:500})}),270);
console.log('PASS actual native and engine clocks select matching lyric identities; instrumental skips alignment; silence has no invented active line');

import {matchedWords,lyricFocus} from './studio-lyrics.js';
const phase={start:1,end:4,words:[{text:'晚',start:1,end:1.3},{text:'风',start:1.4,end:2},{text:'来啦',start:2.4,end:4}]};
assert.deepEqual(matchedWords('晚风，来啦！',phase).map(w=>w.text),['晚','风，','来啦！']);
assert.deepEqual(matchedWords('“晚 风，来啦！”',phase).map(w=>w.text).join(''),'“晚 风，来啦！”');
assert.equal(matchedWords('晚风来了',phase),null);
assert.equal(matchedWords('晚风来啦',{}),null);
for(const change of [{start:1.18},{start:2.5},{end:5},{end:2.8},{end:NaN},{text:'……'}]){
  assert.equal(matchedWords('晚风来啦',{...phase,words:phase.words.map((word,i)=>i===1?{...word,...change}:word)}),null);
}
const repeats=[{index:1,start:1,end:3},{index:3,start:5,end:7},{index:4,start:9,end:11}];
assert.deepEqual(lyricFocus(repeats,-1,0),{row:1,next:3});
assert.deepEqual(lyricFocus(repeats,1,2),{row:1,next:3});
assert.deepEqual(lyricFocus(repeats,-1,4),{row:1,next:3});
assert.deepEqual(lyricFocus(repeats,-1,8),{row:3,next:4});
assert.deepEqual(lyricFocus(repeats,4,10),{row:4,next:-1});
assert.equal(lineAt([{start:1,end:4,intervals:[[1,2],[2.4,4]]}],2.2),-1);
console.log('PASS word timing integrity, punctuation, repeated lines and seeking between rests');
