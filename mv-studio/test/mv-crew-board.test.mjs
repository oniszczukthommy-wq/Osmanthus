import {test} from 'node:test';
import assert from 'node:assert/strict';
import {localBoard,briefText,retake,changeShot,applyTeam,sampleURL,angles} from '../public/mv-crew-board.js';
const sample={
  slots:[{start:31.44,end:36.101,accent:33.13},{start:36.101,end:40.851,accent:null},
    {start:40.851,end:44.414,accent:43.23},{start:44.414,end:48.96,accent:null}],
  lines:[{start:29,end:31.73,text:'星空'},{start:31.44,end:36.15,text:'落日无声'},
    {start:36.13,end:40.851,text:'末班地铁刚好经过这里'},{start:41,end:44,text:'雨落在车窗上'}]
};
test('副歌按原曲时间取重叠最多的歌词，均分歌词不作演唱定位',()=>{
  const {shots}=localBoard(sample);
  assert.deepEqual(shots.map(s=>s.scene),[0,3,3,0]);
  assert.equal(shots[0].lyric,'落日无声');
  assert.equal(shots[1].accent,null);
  assert.ok(localBoard({...sample,manual:true}).shots.every(s=>s.lyric===''));
  assert.equal(briefText('原稿',{shots}).includes('镜内 1.69 秒'),true);
});
test('补充视觉意向会影响本机分镜，单镜和无歌词片段可独立使用',()=>{
  const {shots}=localBoard({slots:sample.slots.slice(0,1),lines:[],idea:'在霓虹中穿行'});
  assert.equal(shots[0].scene,2);
  assert.equal(shots[0].camera,angles(2)[0]);
  assert.equal(new URLSearchParams(sampleURL('mix-test','1:1',shots).split('?')[1]).get('cuts'),'single');
  assert.equal(sampleURL('','1:1',shots),'');
});
test('只调整当前机位并避开相邻重复，用户文案不被场景切换覆盖',()=>{
  const board=localBoard(sample);
  const duplicate=changeShot(board,1,{lens:board.shots[2].lens});
  assert.equal(duplicate.shots[1].duplicate,2);
  const alt=retake(duplicate,1);
  assert.equal(alt.shots[1].duplicate,null);
  assert.deepEqual(alt.shots[0],board.shots[0]);
  const own=changeShot(alt,1,{story:'手写分镜'});
  const next=changeShot(own,1,{scene:1});
  assert.equal(next.shots[1].story,'手写分镜');
  assert.equal(next.shots[1].camera,angles(1)[next.shots[1].lens]);
});
test('传到剪辑页的只有数字场景、切点和锁定，无想法、歌词和云端文案',()=>{
  const board=localBoard(sample);
  board.shots[0].locked=true;
  assert.equal(retake(board,0),board);
  const q=new URLSearchParams(sampleURL('mix-test','9:16',board.shots).split('?')[1]);
  assert.deepEqual([...q.keys()],['song','start','end','ratio','cuts','crew','crewLocks']);
  assert.equal(q.get('cuts'),'36.101,40.851,44.414');
  assert.equal(q.get('crewLocks'),'1000');
  assert.match(q.get('crew'),/^[0-3]\.[0-5](,[0-3]\.[0-5]){3}$/);
  assert.equal(q.get('start'),'31.44');
  assert.equal(q.get('end'),'48.96');
});
test('有序联合提案保留锁定镜头和真实切点，失配回复不得写入',()=>{
  const board=localBoard(sample);
  board.shots[0].locked=true;
  const reply={model:'mock',brief:'故事',look:'蓝色',summary:'总结',shots:board.shots.map(({id})=>({id,story:'落日',camera:'侧面近景',review:'保留构图',start:0}))};
  const accepted=applyTeam(board,reply);
  assert.deepEqual(accepted.shots[0],board.shots[0]);
  assert.equal(accepted.shots[1].start,36.101);
  assert.equal(accepted.shots[1].story,'落日');
  assert.ok(briefText('原稿',accepted).includes('保留构图'));
  const revised=changeShot(accepted,1,{story:'改写'});
  assert.doesNotMatch(briefText('原稿',revised).split('\n').find(l=>l.includes('镜02')),/保留构图/);
  assert.throws(()=>applyTeam(board,{...reply,shots:reply.shots.reverse()}),/不匹配/);
});
test('锁定提示单独传递，写回保留原文，3000 字上限拒绝静默截断',()=>{
  const board=localBoard(sample);
  const original=' 原始文字\n';
  assert.equal(briefText(original,board,true),original);
  board.shots[1].locked=true;
  const request=briefText(original,board,true);
  assert.match(request,/保留.*镜02/);
  assert.doesNotMatch(request,/镜01|镜03/);
  assert.ok(briefText(original,board).startsWith(original));
  assert.throws(()=>briefText('x'.repeat(2998),board),/超出/);
});
