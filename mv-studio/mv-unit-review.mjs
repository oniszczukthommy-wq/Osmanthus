import {valid,text,list,issueSet} from "./mv-unit-schema.mjs";

const reviewPrompt=`你是独立音乐视频审片师。这是含原声的成片。逐镜按时间顺序写明看到的具体动作与听到的变化，重点看角色造型、光向、运动变形、物体接触、构图连续性、可见手指以及音画节奏。不要因它是短选段、无对白或未加字幕而挑错。不能根据看不清的帧杜撰。不要把审美偏好当技术错误。切换镜头时新物体入画很正常；区分靠墙和悬浮、合理屈膝和肢体错误、遮挡裁切和缺损。不确定的细节不要推断。仔细考虑能否用替换单镜显著改善故事理解或自然度。还要以导演视角看人物是否有反应、视线是否连得上、景别是否重复、高潮处切点是否有力量。不要只检查瑕疵。能让影片更动人的具体建议标为 creative，不强行凑问题。听不清时明确说听不清，不凭画面猜测环境音或曲式。有可验证依据才提出，最多三个，每镜至多一项，没有就返回空数组。at 是从视频开头算起的秒数，必须在该镜内。各项文字控制在90字内。
{"summary":"审片结论","observations":[{"id":"shot-1","visual":"实际所见","audio":"实际所闻"}],"issues":[{"id":"shot-1","at":1.2,"kind":"technical 或 creative","problem":"问题","evidence":"具体可查的画面或听觉依据","fix":"最小修正建议"}]}`;
const dispatchPrompt=`审片意见可能误判。对照镜头创意、原片截帧与上下文，逐条决定是否值得重拍，你会看到同一镜头多个时间点的画面。逐一核对问题描述，注意道具支点、手部接触变化。裁切、遮挡、换镜出现道具、靠墙或屈膝均不可单独证明畸形或悬空。看不清转 manual，静帧不得用于确认音频错误。可交付的改进须保留时长、原声、人物及场景关联，仅通过重写这一镜构图、动作和机位来修正。造型问题交 art，叙事交 writer，动作或构图交 camera，节奏交 edit。不要为已拍画面强行辩护。真实且可改用 retake，误报用 dismiss，证据不足、锁定、外部素材和工具无法解决的问题用 manual。即使解决不了也如实记录。若有价值的 creative 建议可由单镜重拍完成，可交给相应角色 retake，由导演本人决定。仅当至少两个时间点的截帧对比可以直接证实技术问题时，corroborated 设为 true；审美问题或单帧猜测一律 false。每条指令最多100字。仅按 issues 顺序返回。
{"decisions":[{"id":"shot-1","action":"retake","corroborated":false,"owner":"camera","reason":"复核依据","instruction":"具体给下一位的动作"}]}`;
const repairPrompt=`根据审片与剪辑师的派工，重写指定镜头，返回可以直接交给图像与视频生成模型的完整描述。附图为旧片各时间点，结合前后位置核查。优先满足导演的 note 备注，保持人物在场但可采用画外、背影和虚焦，不得更换人物。若原建议证据不足，保留叙事意图，采用较稳妥的机位与动作。避免细微手指和不稳定道具接触，避免无支点悬空。保留原角色、衣着和场景，不改变其他镜头。用可靠简单的拍法化解问题，避免失败动作重复。首句只写单幅首帧，第二句写一个清晰动作及落点，每镜限180字。不要写“修正”“原版”等操作说明。只返回 tasks 内指定的镜头。
{"shots":[{"id":"shot-1","description":"新首帧。新动作。","reason":"这样修的理由"}]}`;
const comparePrompt=`视频左右并排，同一段音乐，左为原片，右为返工版。逐个核查指定镜头的旧问题，先说看见的差异，再判断问题是否消失。存在新瑕疵、变化不明显、证据不足均不可判为 resolved。返回 resolved、improved、unresolved、uncertain 或 worse。独立的新问题由另一轮盲审另行检查。不要假设返工必然更好。每项90字内，顺序与 targets 一致。
{"checks":[{"id":"shot-1","result":"resolved","evidence":"左侧和右侧的具体表现与代价"}]}`;

const seconds=t=>Number(t.toFixed(3));
const proxyOptions=['-map_metadata','-1','-map_chapters','-1','-c:v','libx264','-crf','19','-maxrate','1300k','-bufsize','2600k',
  '-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac','-b:a','112k','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'];
async function movie(run,ffmpeg,file,left) {
  const args=left?['-i',left,'-i',file,'-filter_complex',
    '[0:v]scale=544:544:force_original_aspect_ratio=decrease:force_divisible_by=2[l];[1:v]scale=544:544:force_original_aspect_ratio=decrease:force_divisible_by=2[r];[l][r]hstack=shortest=1[v]','-map','[v]','-map','1:a:0']:
    ['-i',file,'-map','0:v:0','-map','0:a:0','-vf','scale=832:832:force_original_aspect_ratio=decrease:force_divisible_by=2'];
  const bin=await run(ffmpeg,['-nostdin','-v','error',...args,...proxyOptions],{capture:true,limit:14000000});
  valid(bin.length>1024,'无法准备含声音的审片视频');
  return [{type:'video_url',video_url:{url:'data:video/mp4;base64,'+bin.toString('base64')},fps:4}];
}

async function stills(run,ffmpeg,file,issues,cuts) {
  const images=[];
  for(const issue of issues){
    const cut=cuts.find(c=>c.id===issue.id);
    const times=[cut.start+.12,issue.at,(cut.start+cut.end)/2,cut.end-.32]
      .map(t=>seconds(Math.min(cut.end-.08,Math.max(cut.start,t)))).sort((a,b)=>a-b);
    // Keep a whole shot together. Even three A/B pairs require only six images.
    const inputs=times.flatMap(at=>['-ss',String(at),'-i',file]);
    const graph=times.map((_,i)=>`[${i}:v]scale=656:656:force_original_aspect_ratio=decrease:force_divisible_by=2[f${i}]`).join(';')+
      ';[f0][f1][f2][f3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0';
    const bin=await run(ffmpeg,['-v','error','-nostdin',...inputs,'-filter_complex',graph,'-frames:v','1',
      '-q:v','2','-c:v','mjpeg','-f','image2pipe','pipe:1'],{capture:true,limit:1800000});
    valid(bin.length>80,'无法读取审片时间点');
    images.push({type:'text',text:issue.id+' · 依次左上、右上、左下、右下（秒）'+times.join(' / ')},
      {type:'image_url',image_url:{url:'data:image/jpeg;base64,'+bin.toString('base64')}});
  }
  return images;
}

function verifyReport(raw,cuts){
  const observations=list(raw.observations,cuts,r=>({id:r.id,visual:text(r.visual),audio:text(r.audio)}));
  valid(Array.isArray(raw.issues)&&raw.issues.length<=3&&issueSet(raw.issues.map(i=>i?.id),cuts),'审片问题未绑定到唯一镜头');
  const issues=raw.issues.map(i=>{
    const c=cuts.find(x=>x.id===i.id);
    valid(Number.isFinite(i.at)&&i.at>=c.start-.04&&i.at<=c.end+.04,'问题时间点超出对应镜头');
    return {id:i.id,at:Math.min(c.end-.08,Math.max(c.start,i.at)),kind:i.kind==='technical'?'technical':'creative',
      problem:text(i.problem),evidence:text(i.evidence),fix:text(i.fix)};
  });
  return {summary:text(raw.summary,620),observations,issues};
}
const owners=['art','camera','writer','edit'];

export async function inspectOrFix({s,j,unit,ask,asset,validPreviews,ffmpeg,run,saveJob,prior}) {
  const {input}=j, output=asset(input.output);
  valid(output && output.sha256===s.generated.sha256 && output.source_sha256===s.source_sha256,'成片与当前歌曲不匹配');
  const shots=s.plan.shots, cuts=shots.map(({id,start,end})=>({id,start:seconds(start-s.range.start),end:seconds(end-s.range.start)}));
  if(j.kind==='unit-review'){
    // Blind first pass. No plan, lyrics, revision labels or old findings are sent.
    const saved=prior?.checkpoint;
    const reuse=saved && saved.sha256===output.sha256 && prior.input.output===input.output &&
      prior.revision===s.revision && prior.session_id===s.id;
    if(reuse){
      j.checkpoint=structuredClone(saved);
      j.carriedFrom=prior.id;
      saveJob(j);
    }else{
      const raw=await ask('review',{shots:cuts},await movie(run,ffmpeg,output.file),reviewPrompt);
      j.checkpoint={sha256:output.sha256,blind:verifyReport(raw,cuts),receipt:j.calls[0]};
      saveJob(j);
    }
    const report=structuredClone(j.checkpoint.blind);
    report.locked=shots.filter(x=>input.locked.includes(x.id)||s.importedShots?.[x.id]||s.previews?.[x.id]?.selectedMaterial).map(x=>x.id);
    if(report.issues.length) {
      const evidence=await stills(run,ffmpeg,output.file,report.issues,cuts);
      const routed=await ask('edit',{cuts,plan:s.plan,locked:report.locked,...report},evidence,dispatchPrompt);
      report.issues=list(routed.decisions,report.issues,(r,i)=>{
        valid(owners.includes(r.owner)&&['retake','manual','dismiss'].includes(r.action));
        const locked=report.locked.includes(r.id);
        const action=locked?'manual':r.action;
        return {...report.issues[i],owner:r.owner,reason:text(r.reason),instruction:text(r.instruction),
          action,editable:action==='retake'&&!s.productionMode,locked,
          automatic:action==='retake'&&!s.productionMode&&report.issues[i].kind==='technical'&&r.corroborated===true};
      });
    }
    const repair=unit.repair?.revision===s.revision ? unit.repair : null;
    if(repair){
      const previous=asset(repair.parentId);
      valid(previous && previous.sha256===unit.reports[repair.parentId]?.sha256,'原版文件已变化，无法复核');
      const targets=repair.tasks.map(({id,at,problem,evidence})=>({id,at,problem,evidence}));
      const paired=await ask('review',{shots:cuts,targets},await movie(run,ffmpeg,output.file,previous.file),comparePrompt);
      report.parentId=repair.parentId;
      for(const issue of report.issues)issue.automatic=false;
      const pairs=[];
      for(const [label,file] of [['A 旧版',previous.file],['B 新版',output.file]]){
        pairs.push({type:'text',text:label},...await stills(run,ffmpeg,file,targets,cuts));
      }
      const verdict=await ask('camera',{targets},pairs,
        '分别核验 A 旧版、B 新版的同时间多帧，按图中证据判断旧问题在 B 的变化。只按 targets 顺序返回。裁切处不可见不能认定畸形。无法凭静帧核实的动态问题填 uncertain；resolved 表示已消除，improved 部分改善，unresolved 未解决，worse 加重。每项不超过90字。{"checks":[{"id":"shot-1","result":"resolved","evidence":"画面依据"}]}');
      const visual=list(verdict.checks,targets,r=>{
        valid(['resolved','improved','unresolved','uncertain','worse'].includes(r.result));
        return {result:r.result,evidence:text(r.evidence)};
      });
      report.comparison=list(paired.checks,targets,(r,i)=>{
        valid(['resolved','improved','unresolved','uncertain','worse'].includes(r.result));
        const conflict=visual[i].result!==r.result;
        return {id:r.id,result:conflict?'uncertain':r.result,evidence:text(r.evidence),
          filmResult:r.result,frameCheck:visual[i],conflict};
      });
    }
    report.needsAttention=report.issues.some(i=>i.action!=='dismiss')||!!report.comparison?.some(c=>c.result!=='resolved');
    valid(asset(input.output)?.sha256===output.sha256,'审片时文件已变化');
    unit.reports[input.output]={...report,cuts,sha256:output.sha256,revision:s.revision,
      calls:reuse?[j.checkpoint.receipt,...(j.calls||[])]:j.calls};
    delete j.checkpoint;
    return;
  }
  const report=unit.reports[input.output];
  valid(report.sha256===output.sha256 && s.revision===report.revision,'修改依据已过期');
  const tasks=report.issues.filter(i=>input.ids.includes(i.id));
  const patches=[];
  for(const owner of new Set(tasks.map(i=>i.owner))){
    const batch=tasks.filter(i=>i.owner===owner);
    const frames=await stills(run,ffmpeg,output.file,batch,cuts);
    const reply=await ask(owner,{plan:s.plan,tasks:batch,note:input.note||''},frames,repairPrompt);
    patches.push(...list(reply.shots,batch,patch=>{
      const before=shots.find(i=>i.id===patch.id).description;
      const description=text(patch.description,650);
      valid(description!==before,'返工未提出有效变化，未提交重拍');
      return {id:patch.id,owner,before,description,reason:text(patch.reason)};
    }));
  }
  valid(asset(input.output)?.sha256===output.sha256,'成片在返工时发生了变化');
  for(const patch of patches){
    const shot=shots.find(x=>x.id===patch.id);
    valid(!report.locked.includes(shot.id)&&!s.importedShots?.[shot.id]&&!s.previews?.[shot.id]?.selectedMaterial,'无法自动改动锁定镜头');
    shot.description=patch.description;
  }
  validPreviews(s);
  s.generated=null;
  s.revision++;
  if(unit.repair)(unit.repairs??={})[unit.repair.parentId]=unit.repair;
  unit.repair={revision:s.revision,parentId:input.output,patches,tasks,calls:j.calls,note:input.note||''};
  (unit.repairs??={})[input.output]=unit.repair;
}
