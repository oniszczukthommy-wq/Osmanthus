import test from 'node:test';
import assert from 'node:assert/strict';
import {checkUnit,createUnit,unitConfig} from '../mv-unit.mjs';
import {eligible,level,runSequence} from '../public/mv-unit-flow.js';
import {offlineBoard,buildHistory} from '../public/mv-unit-local.js';

const config=unitConfig({MV_CREW_BAILIAN_KEY:'test-only-key',MV_UNIT_ENABLED:'1'});
const slots=[0,1].map(i=>({id:'shot-'+(i+1),duration:4,start:10+i*4,end:14+i*4,lyrics:[]}));
const project={source:{duration:107},lyrics:[]};
const pitch={idea:'雨夜',ratio:'16:9',selection:{mode:'range',start:10,end:18},references:[],confirmed:true};
const every=fields=>slots.map(({id})=>({id,...fields}));
const issue={id:'shot-2',kind:'technical',at:6,problem:'穿过玻璃',evidence:'手与玻璃重叠',fix:'换机位'};
const blind={summary:'检查手部',observations:every({visual:'人物',audio:'歌声'}),issues:[issue]};
const route={decisions:[{id:issue.id,action:'retake',corroborated:true,owner:'camera',reason:'两帧均能看见',instruction:'换机位'}]};
const reviewInput={confirmed:true,output:'v1',locked:['shot-1']};

function session(){
  return {id:'session',revision:1,project,range:{start:10,end:18,duration:8},generated:{id:'v1',revision:1,sha256:'v1',source_sha256:'song'},source_sha256:'song',
    plan:{shots:slots.map(i=>({...i,description:'旧镜头'}))},previews:{'shot-1':{},'shot-2':{}}};
}
function rig(replies){
  const requests=[],jobs=new Map();
  const service=createUnit({config,saveJob:j=>jobs.set(j.id,structuredClone(j)),getJob:id=>jobs.get(id),
    source:()=>'/song',planTiming:async()=>({slots,analysis:{}}),ffmpeg:'ffmpeg',run:async()=>Buffer.alloc(2048),
    asset:id=>({file:'/movie',sha256:id,source_sha256:'song'}),requireOpen(){},validPreviews:s=>{delete s.previews['shot-2'];},
    async fetchImpl(url,args){
      const request=JSON.parse(args.body);
      requests.push(request);
      const next=replies.shift();
      if(next===false)return new Response('{"error":{"code":"Arrearage"}}',{status:400});
      const choice={finish_reason:'stop',message:{content:JSON.stringify(next)}};
      return Response.json({model:request.model,id:'test-'+requests.length,usage:{prompt_tokens:7},choices:[choice]});
    }});
  return {requests,jobs,call:(s,kind,input,props={})=>service(s,{kind,id:'job-'+requests.length,session_id:s.id,revision:s.revision,input,...props})};
}

test('offline defaults, role opt-in and exact review targets',()=>{
  assert.equal(unitConfig({}),null);
  assert.equal(unitConfig({MV_UNIT_ENABLED:'1',MV_CREW_BAILIAN_KEY:'dummy',MV_DISABLE_MODELS:'1'}),null);
  assert.equal(unitConfig({MV_UNIT_ENABLED:'1',MV_CREW_BAILIAN_KEY:'dummy',MV_UNIT_REVIEW_MODEL:'qwen4-max'}),null);
  const s=session();
  for(const mod of [{confirmed:false},{output:'old'},{locked:['fake']},{locked:['shot-2','shot-2']},{unexpected:true}]){
    assert.throws(()=>checkUnit(s,'unit-review',{...reviewInput,...mod},config));
  }
  assert.throws(()=>checkUnit(s,'unit-pitch',{...pitch,selection:{mode:'full'}},config));
  assert.throws(()=>checkUnit(s,'unit-board',{confirmed:true,index:0,draftId:'old'},config));
});

test('music hears only the selected clip, writer proposes 3 options and production follows the chosen direction',async()=>{
  const {requests,call}=rig([
    {summary:'轻快',shots:every({cue:'呼吸'})},
    {directions:['甲','乙','丙'].map(title=>({title,logline:'雨夜告别',shots:every({beat:'转身'})}))},
    {style:'电影质感',characters:[],scenes:[{name:'街角',description:'夜'}]},
    {shots:every({name:'远景',sceneId:'scene-1',characterIds:[],description:'推镜'})},
    {summary:'重拍切入',shots:every({description:'转身离开'})}
  ]);
  const s={id:'s',project,revision:0};
  await call(s,'unit-pitch',pitch);
  assert.equal(level(s),'pitch');
  assert.equal(requests[0].messages[1].content[0].type,'input_audio');
  assert.doesNotMatch(JSON.stringify(requests[0]),/雨夜/);
  await call(s,'unit-board',{confirmed:true,index:1,draftId:s.unit.draft.id});
  assert.equal(level(s),'board');
  assert.equal(s.unit.production.title,'乙');
  assert.deepEqual(s.unit.production.calls.map(c=>c.role),['music','writer','art','camera','edit']);
  assert.equal(s.plan.shots[1].start,14);
  assert.equal(s.plan.shots[0].description,'转身离开');
  assert.doesNotMatch(JSON.stringify(s),/test-only-key|base64/);
});

test('blind MP4 review, evidence-based dispatch, isolated retake and contradictory comparison',async()=>{
  const {requests,call}=rig([blind,route,{shots:[{id:issue.id,description:'背影',reason:'避开手部'}]},
    {...blind,issues:[]},{checks:[{id:issue.id,result:'resolved',evidence:'已改善'}]},
    {checks:[{id:issue.id,result:'unresolved',evidence:'仍重叠'}]}]);
  const s=session();
  await call(s,'unit-review',reviewInput);
  const payload=requests[0].messages[1].content;
  assert.equal(payload[0].type,'video_url');
  assert.doesNotMatch(JSON.stringify(payload),/旧镜头|穿过玻璃|locked/);
  assert.equal(requests[1].messages[1].content.some(c=>c.type==='image_url'),true);
  assert.equal(s.unit.reports.v1.issues[0].automatic,true);
  await call(s,'unit-fix',{confirmed:true,output:'v1',ids:['shot-2'],note:'保留室内'});
  assert.equal(s.generated,null);
  assert.ok(s.previews['shot-1']);
  assert.equal(s.plan.shots[0].description,'旧镜头');
  assert.equal(s.plan.shots[1].description,'背影');
  assert.equal(s.unit.repairs.v1.patches[0].owner,'camera');
  s.generated={id:'v2',sha256:'v2',source_sha256:'song',revision:2};
  await call(s,'unit-review',{...reviewInput,output:'v2'});
  const r=s.unit.reports.v2;
  assert.equal(r.comparison[0].result,'uncertain');
  assert.equal(r.needsAttention,true);
  assert.equal(r.comparison[0].filmResult,'resolved');
  assert.equal(r.comparison[0].conflict,true);
  assert.throws(()=>checkUnit(s,'unit-review',{...reviewInput,output:'v2'},config));
});

test('resume after refusal reuses only a verified blind review of that output',async()=>{
  const {requests,call,jobs}=rig([blind,false,route]);
  const s=session();
  await assert.rejects(call(s,'unit-review',reviewInput),/计费/);
  assert.equal(s.unit.reports.v1,undefined);
  assert.equal(jobs.get('job-0').checkpoint.sha256,'v1');
  await call(s,'unit-review',reviewInput,{retry_of:'job-0'});
  assert.equal(requests.length,3);
  assert.equal(requests[2].messages[1].content.some(m=>m.type==='video_url'),false);
  assert.equal(s.unit.reports.v1.calls.length,2);
});

test('manual checks, external and locked footage cannot be automatically replaced',async()=>{
  for(const reason of ['manual','locked','import','material','creative']){
    const s=session(),input=structuredClone(reviewInput),decision=structuredClone(route),first=structuredClone(blind);
    if(reason==='manual')decision.decisions[0].action='manual';
    if(reason==='import')s.importedShots={'shot-2':{selected:'user'}};
    if(reason==='material')s.previews['shot-2'].selectedMaterial=true;
    if(reason==='locked')input.locked.push('shot-2');
    if(reason==='creative')first.issues[0].kind=reason;
    const {call}=rig([first,decision]);
    await call(s,'unit-review',input);
    const r=s.unit.reports.v1;
    assert.equal(r.issues[0].automatic,false);
    if(reason!=='creative'){
      assert.equal(eligible(r).length,0);
      assert.throws(()=>checkUnit(s,'unit-fix',{confirmed:true,output:'v1',ids:['shot-2']},config));
    }
  }
});

test('reject invalid shot reassignment and out of bounds evidence without changing the script',async()=>{
  const s=session();
  const {call}=rig([{...blind,issues:[{...issue,at:1}]},blind,route,{shots:[{id:'shot-1',description:'错镜头',reason:'错误'}]}]);
  await assert.rejects(call(s,'unit-review',reviewInput),/时间点/);
  await call(s,'unit-review',reviewInput);
  const before=structuredClone(s);
  await assert.rejects(call(s,'unit-fix',{confirmed:true,output:'v1',ids:['shot-2']}),/编号/);
  assert.deepEqual(s,before);
});

test('one automatic pass, one repair, one recheck, no recursive retakes or overspending',async()=>{
  const log=[];
  function flow(limit,stopAt){
    let result=0;
    return runSequence({initial:{},first:'unit-pitch',input:pitch,auto:true,limit,locked:[],subtitles:false,stopped:()=>log.at(-1)===stopAt&&!!stopAt,
      quote:async()=>({imageCost:log.at(-1)==='preview'?0:.2,videoCost:1,total:log.at(-1)==='preview'?1:1.2,canComplete:true}),
      run:async(kind,fields,s)=>{
        log.push(kind);assert.equal(fields.confirmed,true);
        if(kind==='unit-pitch')s.unit={draft:{id:'d'},reports:{}};
        if(kind==='render')s.generated={id:'v'+(++result)};
        if(kind==='unit-review')s.unit.reports[s.generated.id]={issues:[{id:'ok',editable:true,automatic:true},{id:'maybe',editable:true,automatic:false}]};
        if(kind==='unit-fix')assert.deepEqual(fields.ids,['ok']);
        return s;
      }});
  }
  await flow(2.4);
  assert.deepEqual(log,['unit-pitch','unit-board','preview','render','unit-review','unit-fix','preview','render','unit-review']);
  log.length=0;
  await assert.rejects(flow(1.19),/上限/);
  assert.deepEqual(log,['unit-pitch','unit-board']);
  log.length=0;
  await flow(3,'preview');
  assert.deepEqual(log,['unit-pitch','unit-board','preview']);
});

test('local drafting preserves the original work, including existing renders',()=>{
  const s={...session(),...project},before=structuredClone(s);
  const draft=offlineBoard(s,{start:10,end:26,idea:'雨夜',approach:1,ratio:'9:16'});
  assert.equal(draft.local,true);
  assert.equal(draft.plan.style,'现场表演');
  assert.equal(draft.plan.shots.at(-1).end,26);
  assert.deepEqual(s,before);
  assert.throws(()=>offlineBoard(s,{start:0,end:107,idea:'',ratio:'16:9'}),/60/);
});

test('collaboration replay follows reviewed parents and leaves unrelated renders out',()=>{
  const cut={id:'shot-2',start:4,end:8};
  const job={id:cut.id,owner:'camera'};
  const s={outputs:[{id:'v1'},{id:'other'},{id:'v2'}],
    unit:{reports:{v1:{issues:[issue],cuts:[cut]},v2:{parentId:'v1',cuts:[cut],issues:[]}},
      repairs:{v1:{tasks:[issue],patches:[job]}}}};
  const steps=buildHistory(s);
  assert.deepEqual(steps.map(x=>x.index),[0,2]);
  assert.equal(steps[0].dispatch,issue);
  assert.equal(steps[1].patch,job);
  delete s.unit.reports.v1;
  assert.deepEqual(buildHistory(s),[]);
});
