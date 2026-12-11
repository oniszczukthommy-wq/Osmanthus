import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {createMVDirector} from '../mv-director.mjs';

const source = fs.readFileSync(new URL('../../music-workbench/validation/track-edit-e2e-20261024/refine-mv.js',
                                       import.meta.url), 'utf8');
function client(fetch) {
  const window = {};
  vm.runInNewContext(source, {window, fetch});
  return window.RefineMV;
}
const plain = value => JSON.parse(JSON.stringify(value));
const id = randomUUID(), origin = randomUUID(), linkId = randomUUID();
const shots = [0, 5, 10, 15].map((start, i) =>
  ({id: 'shot-' + (i + 1), name: '片段 ' + (i + 1), start, end: start + 5}));
const song = {id, origin, active: 'original', lines: [], versions: [], handoffs: {}};

test('Only the validated song/handoff identifiers reach director list and detail', t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'refine-mv-test-'));
  const audio = path.join(data, 'song.wav');
  fs.writeFileSync(audio, Buffer.alloc(512));
  const director = createMVDirector({data, audioPath: () => audio});
  t.after(() => {director.close(); fs.rmSync(data, {recursive:true, force:true});});
  const project = {id:randomUUID(), source:{id:'song.wav', duration:20}, title:'测试',
                   musicHandoff:{id:linkId, project_id:origin, privatePath:'/test/private', fingerprint:'secret'}};
  const session = director.open(project);
  for (const copy of [session, director.get(session.id), director.list()[0]]) {
    assert.deepEqual(copy.musicLink, {projectId:origin, handoffId:linkId});
    assert.equal(Object.hasOwn(copy, 'project'), false);
    assert.doesNotMatch(JSON.stringify(copy), /secret|privatePath/);
  }
  const invalid = director.open({...project,id:randomUUID(), musicHandoff:{...project.musicHandoff,id:'../x'}});
  assert.equal(Object.hasOwn(invalid, 'musicLink'), false);
});

test('Load matches origin, editor ID or recorded handoff, only requesting linked details', async () => {
  const sessions = [origin, id, randomUUID(), randomUUID()].map((projectId, i) => ({
    id:randomUUID(), title:'MV ' + i, plan:{shots},
    musicLink:{projectId, handoffId:i === 2 ? linkId : randomUUID()},
  }));
  const requests = [];
  const mv = client(async (url, options) => {
    requests.push(url);
    assert.equal(options.redirect, 'error');
    assert.equal(options.mode, 'same-origin');
    const session = sessions.find(x=>url.endsWith('/'+x.id));
    return {ok:true, json:async()=>session ? {session} : {sessions:[...sessions, {...sessions[0],id:'../x'}]}};
  });
  const matches = await mv.load({...song, handoffs:{[linkId]:'original'}});
  assert.equal(matches.length, 3);
  assert.deepEqual(requests, ['/mv/api/mv-director', ...sessions.slice(0,3).map(s=>'/mv/api/mv-director/'+s.id)]);
  assert.equal(matches[2].linkId, linkId);
  assert.equal(matches[2].url, '/mv/mv-workspace.html?session='+sessions[2].id);
  assert.equal(matches[0].shots.length, 4);
});

test('Compare both branches after the common ancestor, respecting exclusive end boundaries', () => {
  const mv = client();
  const state = {...song, active:'new', handoffs:{[linkId]:'old'}, versions:[
    {id:'parent', base:'original', start:0, end:5},
    {id:'old', base:'parent', start:5, end:6},
    {id:'new', base:'parent', start:16, end:18},
  ]};
  const session = {shots, linkId, lyrics:[]};
  const reasons = input => Array.from(mv.impact(session,input), x => !!x.reason);
  assert.deepEqual(reasons(state), [false,true,false,true]);
  assert.deepEqual(reasons({...state, active:'old'}), [false,false,false,false]);
  assert.deepEqual(reasons({...state, active:'original'}), [true,true,false,false]);
  assert.deepEqual(reasons({...state, active:'parent'}), [false,true,false,false]);
  assert.throws(()=>reasons({...state, active:'missing'}), /版本记录/);
  assert.throws(()=>reasons({...state, versions:[{id:'new',base:'new',start:1,end:2}]}), /版本记录/);
});

test('Only affected lyrics and visible timing change, even when the same line spans shots', () => {
  const mv = client();
  const lyrics = [{text:'甲',start:2,end:8}, {text:'乙',start:13,end:14}];
  const state = {...song,lines:[{...lyrics[0],end:9}, {...lyrics[1],text:'丙'}]};
  const effects = mv.impact({shots,linkId,lyrics},state);
  assert.deepEqual(Array.from(effects, x=>x.reason), ['', '字幕时间有变化', '歌词有变化', '']);
  const moved = mv.impact({shots,linkId,lyrics}, {...song,lines:[lyrics[0],{...lyrics[1],start:15,end:16}]});
  assert.deepEqual(Array.from(moved, x=>!!x.reason), [false,false,true,true]);
  const stale = mv.impact({shots:[{...shots[0],lyrics:[lyrics[0]]}],lyrics:[],planStale:true},song);
  assert.match(stale[0].reason,/歌词/);
});

test('Only current local clips and selected valid material versions, never user-supplied external paths', () => {
  const mv = client();
  const task = randomUUID(), material = randomUUID(), selected = randomUUID();
  const clip = '/files/wan3-tasks/' + task + '/video.mp4', local = '/files/materials/' + material + '.mov';
  const session = {shots, shotVideos:{'shot-1':clip, 'shot-2':clip, 'shot-3':clip},
    importedShots:{'shot-2':{selected,valid:true,versions:[{id:selected,materialId:material,url:local}]}}};
  assert.deepEqual(plain(mv.files(session)), [{name:'镜头-01.mp4',url:'/mv'+clip},{name:'镜头-02.mov',url:'/mv'+local}]);
  assert.equal(mv.files({...session,planStale:true}).length,0);
  session.importedShots['shot-2'].valid=false;
  assert.equal(mv.files(session).length,1);
  session.importedShots['shot-2'].valid=true;
  session.importedShots['shot-2'].versions[0].materialId=randomUUID();
  assert.equal(mv.files(session).length,1);
  for (const url of ['https://example.org'+clip,'/'+clip,clip+'?query',clip+'#x',clip+'\n',clip+'/..',clip+'%2f',
                     '/files/uploads/'+task+'.mp4', '/files/materials/'+task+'.png', local]) {
    assert.equal(mv.files({shots,shotVideos:{'shot-1':url}}).length,0);
  }
  const generated={id:task,url:'/files/mv-director/'+task+'/mv.mp4'};
  assert.equal(mv.files({shots,generated})[0].url,'/mv'+generated.url);
  assert.equal(mv.files({shots,generated:{...generated,id:randomUUID()}}).length,0);
});

test('A second chorus timing edit needs a lip review only there. The quote is read-only.', async()=>{
  const requests=[];
  const mv=client(async(url,options)=>{
    requests.push([url,options]);
    return {ok:true,json:async()=>({estimate:{shot_id:'shot-3',estimatedCostCny:2.41,available:true}})};
  });
  const lyrics=[{text:'别走',start:1,end:3},{text:'别走',start:11,end:14}];
  const session={id:randomUUID(),linkId,shots,lyrics};
  const flags=mv.impact(session,{...song,lines:[lyrics[0],{...lyrics[1],start:11.5}]});
  assert.deepEqual(Array.from(flags,x=>x.checkMouth),[false,false,true,false]);
  assert.equal((await mv.lipEstimate(session,'shot-3')).price,2.41);
  assert.equal(requests[0][0],'/mv/api/mv-director/'+session.id+'/relip-quote?shot_id=shot-3');
  assert.equal(requests[0][1].method,undefined);
  await assert.rejects(mv.lipEstimate(session,'other'));
  await assert.rejects(mv.lipEstimate({...session,planStale:true},'shot-3'));
  assert.equal(requests.length,1);
});

test('Shortening an arrangement flags the deleted tail, including shots without captions',()=>{
  const mv=client();
  const state={...song,duration:10,original_duration:20,active:'edit',
    versions:[{id:'edit',operation:'sections',base:'original',start:0,end:10,duration:10}]};
  const affected=mv.impact({linkId,shots,lyrics:[]},state);
  assert.equal(affected[3].durationDelta,-10);
  assert.match(affected[3].reason,/曲尾/);
  assert.equal(affected[3].checkMouth,false);
});
