import {buildHistory,treatments,offlineBoard,bindComparison,remember,recall} from './mv-unit-local.js';
import {icon} from './icons.js';
import {selectMusicRange, DIRECTOR_RATIOS} from './mv-director-domain.js';
import {eligible,level,reportFor,runSequence} from './mv-unit-flow.js';

const roles={music:'音乐分析师',writer:'编剧',art:'视觉总监',camera:'摄影指导',edit:'剪辑师',review:'成片审片'};
const roleIcon={music:'music',writer:'edit',art:'palette',camera:'clapper',edit:'cut',review:'scan'};
const results={resolved:'已解决',improved:'有改善',unresolved:'未解决',uncertain:'待确认',worse:'有退步'};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const digits=n=>String(n).padStart(2,'0');
const stamp=t=>digits(Math.floor(t/60))+':'+digits(Math.floor(t%60));
const pill=(act,label,pressed,extra='')=>`<button data-do="${act}" aria-pressed="${pressed}" ${extra}>${label}</button>`;
const iconBtn=(act,symbol,title,extra='')=>`<button data-do="${act}" class="ur-round" title="${title}" aria-label="${title}" ${extra}>${icon(symbol)}</button>`;
const quoteText=n=>'¥'+Number(n).toFixed(2);
const seek=(at,label)=>`<button class="ur-time" data-do="seek" data-time="${at}">${icon('play')}${label||stamp(at)}</button>`;

function journal(s,report,repair){
  const p=s.unit?.production,d=s.unit?.draft;
  const job=d?.revision===s.revision?d:p;
  const rows=[
    [job?.calls,[job?.music?.summary,p?.screenplay?.logline,s.plan?.style,p?.camera?.map(i=>i.name).join('　→　'),p?.edit]],
    [repair?.calls,repair?.patches?.map(i=>i.reason)],
    [report?.calls,report?.calls?.map(c=>c.role==='edit'?report.issues.map(i=>i.reason).join(' '):
      c.role==='camera'?report.comparison?.map(i=>i.frameCheck?.evidence).join(' '):report.calls.indexOf(c)>0?report.comparison?.map(i=>i.evidence).join(' '):report.summary)]
  ];
  const assigned={music:'听取选段',writer:'故事方案',art:'人物与场景',camera:'设计镜头',edit:'剪辑节奏',review:'独立审片'};
  const trail=rows.map(([calls,notes],r)=>!calls?'': `<section class="ur-log">
    <h3>${['创意与分镜','返工','审片'][r]}<span>${calls.length} 次调用</span></h3>
    ${calls.map((c,i)=>`<details><summary>${icon(roleIcon[c.role])}${roles[c.role]}<span>${r===1?'重写分镜':r!==2?assigned[c.role]:c.role==='camera'?'逐帧复核':c.role==='edit'?'派发修改':i?'两版对照':'独立看片'}</span></summary>
      <p>${esc(notes?.[i])}</p><small>${esc(c.model)} · ${c.usage?.total_tokens||0} tokens${['audio','video','image'].map((k,n)=>c.usage?.[k+'_tokens']?'　'+['音频','视频','图片'][n]+' '+c.usage[k+'_tokens']:'').join('')}</small></details>`).join('')}
    </section>`).join('');
  const count=new Set(rows.flatMap(([calls])=>calls?.map(c=>c.role)||[])).size;
  return trail?`<div class="ur-author">${icon('users')}${count} 个角色参与</div>${trail}`:'';

}

function findings(report,selected,locks,archived,offline,repair){
  const pending=report.issues.filter(i=>i.action!=='dismiss');
  return `<section class="ur-verdict">
    <div class="ur-author">${icon('scan')}成片审片</div>
    <strong>${pending.length?pending.length+' 处意见待确认':report.needsAttention?'复审有分歧':'本轮没有新问题'}</strong>
    <details><summary>完整评语</summary><p>${esc(report.summary)}</p></details></section>
    ${(report.comparison||[]).map(c=>`<details class="ur-compare"><summary>上版 · ${esc((repair?.tasks.find(t=>t.id===c.id)?.problem||'镜头 '+c.id.split('-').pop()).slice(0,13))}<span class="${c.result==='resolved'?'ur-ok':''}">${c.conflict?'两次判断不一致':results[c.result]}</span></summary>
      <p>视频 · ${results[c.filmResult||c.result]}<br>${esc(c.evidence)}</p>
      ${c.frameCheck?`<p>同帧 · ${results[c.frameCheck.result]}<br>${esc(c.frameCheck.evidence)}</p>`:''}</details>`).join('')}
    ${report.issues.map(i=>{
      const locked=i.locked||locks.has(i.id);
      return `<article class="ur-issue"><div>${seek(i.at,stamp(i.at)+'.'+Math.floor(i.at*10)%10)}
        <span>${locked?'已锁定':i.action==='dismiss'?'已排除':!i.editable?'手动确认':roles[i.owner]}</span>
        ${!archived&&!locked&&!offline&&i.editable?`<label>重拍 <input type="checkbox" data-issue="${esc(i.id)}" ${selected.has(i.id)?'checked':''}></label>`:''}</div>
        <h3>${esc(i.problem)}</h3>${locked?`<p>${esc(i.reason)}</p>`:`<p>${esc(i.instruction)}</p>`}
        ${offline&&!locked&&i.action!=='dismiss'?`<button data-do="adopt" data-id="${esc(i.id)}" class="ur-adopt">${icon('plus')}交给${roles[i.owner]}</button>`:''}
        <details><summary>查看依据</summary><p>${esc(i.evidence)}</p><p>剪辑师 · ${esc(i.reason)}</p></details></article>`;
    }).join('')}
    <details class="ur-takes"><summary>逐镜听看记录</summary>${report.observations.map(o=>`<p>${seek(report.cuts.find(c=>c.id===o.id).start)} ${esc(o.visual)}</p><p>${esc(o.audio)}</p>`).join('')}</details>`;
}

export function createUnitRoom({api,localUrl,ask,audio,state,update,standalone=false}){
  const room=document.getElementById('unit-room'), $=q=>room.querySelector(q);
  let s,models,options,auto,tab,version,focus,selected,locks,creating,index,busy,stop,lastJob,warning;
  let canvas,compare,original,notes,author,offlineLocks;
  let drafts={},cursor=0,reel=[],scene=-1,continuous=true;
  const draftKey=()=>`mv.director.${original.id}`;
  const noteKey=()=>`${stage()?film().id:s.local?'draft-'+s.range.start+'-'+s.range.end+'-'+s.plan.style:s.revision}-${shown().shots[focus]?.id}`;
  const shown=()=>stage()&&findingsFor()?.storyboard||s.plan;
  const picture=shot=>stage()&&findingsFor()?.storyboard?.shots.find(i=>i.id===shot.id)?.image||
    (!stage()||!old()?s.previews[shot.id]?.url:null);
  const currentNote=()=>drafts[noteKey()]??notes[noteKey()];
  const view=()=>creating?'start':level(s);
  const film=()=>s.outputs[version];
  const old=()=>stage()&&!!film()&&film().id!==s.generated?.id;
  const findingsFor=()=>s.unit?.reports?.[film()?.id];
  const fixed=()=>Object.values(s.unit?.repairs||{}).find(x=>x.revision===film()?.revision)
    ||(s.unit?.repair?.revision===(film()?.revision??s.revision)?s.unit?.repair:null);
  const cutStart=i=>stage()&&findingsFor()?.cuts[i]?.start!=null?findingsFor().cuts[i].start:shown().shots[i].start-s.range.start;
  const estimate=async x=>(await api('/api/mv-director/'+x.id+'/quote?kind=complete')).estimate;
  const reload=async ()=>(await api('/api/mv-director/'+s.id)).session;
  const endpoint='/api/mv-director/jobs';
  const stage=()=>['movie','review'].includes(view());
  function reset(){
    creating=false;canvas=false;compare=false;author='camera';
    scene=-1;reel=buildHistory(s);
    version=s.outputs.length-1;
    tab=stage()?'审片':'分镜';
    const report=reportFor(s);
    locks=new Set(report?.locked||[]);
    selected=new Set(eligible(report).filter(i=>i.automatic&&!report.parentId).map(i=>i.id));
    focus=Math.max(0,s.plan?.shots.findIndex(x=>x.id===report?.issues[0]?.id)||0);
    if(!models){
      offlineLocks=recall(draftKey()+'.locks')||{};
      locks=new Set([...locks,...(offlineLocks[version]||[])]);
    }
    index=0;
    options.note='';
  }
  function open(){
    if(room.open)return;
    const current=state();
    s=original=current.session;
    notes=recall(draftKey()+'.notes')||{};
    let range;
    try{range=selectMusicRange(s,current.selection);}catch{range={start:0,duration:s.source.duration};}
    options={start:range.start,end:+(range.start+(range.duration>60?18:range.duration)).toFixed(3),
      idea:current.idea||'',ratio:current.ratio||'16:9',limit:8,approach:0};
    const saved=recall(draftKey()+'.options');
    if(!models&&!s.plan&&saved)options={...options,...saved};
    auto=false;busy=false;stop=false;warning='';lastJob=null;
    reset();
    if(s.plan&&current.step==='range'&&(options.start!==s.range?.start||options.end!==s.range?.end)){
      creating=true;tab='分镜';
    }
    document.getElementById('result-video')?.pause();
    audio.pause();
    draw(stage()?findingsFor()?.issues?.[0]?.at||0:0);
    room.showModal();
  }
  function track(){
    const d=view()==='pitch'?s.unit.draft:options;
    const range=d.range||d;
    const lines=s.lyrics.filter(l=>l.end>range.start&&l.start<range.end);
    return `<div class="ur-track"><div class="ur-kicker">${icon('music')} ${stamp(range.start)} — ${stamp(range.end)}</div>
      <h2>${esc(s.title)}</h2><div class="ur-lines">${lines.map(l=>`<button data-do="lyric" data-time="${l.start}">${esc(l.text)}</button>`).join('')}</div>
      <audio controls preload="metadata" src="${esc(localUrl(s.source.url))}"></audio></div>`;
  }
  function strip(){
    return `<div class="ur-strip">${shown().shots.map((shot,i)=>{
      const img=picture(shot);
      const locked=locks.has(shot.id)||(old()&&findingsFor()?.locked.includes(shot.id))||s.importedShots?.[shot.id]||s.previews[shot.id]?.selectedMaterial;
      const permanent=old()||(stage()&&findingsFor()?.locked?.includes(shot.id))||s.importedShots?.[shot.id]||s.previews[shot.id]?.selectedMaterial;
      return `<div class="ur-cell" style="flex-grow:${shot.duration}">
        <button class="ur-thumb" data-do="shot" aria-pressed="${i===focus}" data-index="${i}" aria-label="镜头 ${i+1}">
          ${img?`<img alt="" src="${esc(localUrl(img))}">`:''}
          <b>${digits(i+1)}</b><span>${stamp(cutStart(i))}</span></button>
        ${iconBtn('lock',locked?'lock':'unlock',(locked?'解锁':'锁定')+'镜头 '+(i+1),`data-index="${i}" ${permanent?'disabled':''}`)}</div>`;
    }).join('')}</div>`;
  }
  function boardGrid(){
    return `<div class="ur-mosaic">${shown().shots.map((shot,i)=>{
      const img=picture(shot);
      return `<button data-do="card" data-index="${i}" aria-pressed="${i===focus}"><div>
        ${img?`<img src="${esc(localUrl(img))}" alt="">`:`<span>${digits(i+1)}</span>`}</div>
        <strong>${digits(i+1)}　${esc(shot.name)}</strong>
        <p>${esc(shot.description)}</p></button>`;
    }).join('')}</div>`;
  }
  function monitor(){
    if(view()==='start'||view()==='pitch')return track();
    const current=shown().shots[focus],img=picture(current);
    const movie=stage()?film():null;
    const previous=movie&&s.outputs[version-1];
    const pair=previous&&Math.abs(previous.duration-movie.duration)<.05&&compare;
    return `<div class="ur-switch">
      <div class="ur-canvas-switch">${pill('watch',icon(movie?'film':'image')+(movie?'成片':'镜头'),!canvas)}${pill('grid',icon('grid')+'分镜板',canvas)}</div>
      <div class="ur-versions">${movie?s.outputs.map((o,i)=>pill('version','V'+(i+1),version===i,`data-index="${i}"`)).join(''):''}</div>
      ${previous&&Math.abs(previous.duration-movie.duration)<.05?pill('compare',icon('flip-x')+'对照',!!pair):''}
      ${movie?`<a aria-label="下载本版" title="下载本版" href="${esc(localUrl(movie.url))}" download="${esc(s.title)}-V${version+1}.mp4">${icon('download')}</a>`:''}</div>
      ${canvas?boardGrid():`<div class="ur-monitor">
        ${movie?`<video ${pair?'':'controls'} playsinline preload="auto" src="${esc(localUrl(movie.url))}"></video>
          ${pair?`<video muted playsinline preload="auto" class="ur-before" src="${esc(localUrl(previous.url))}"></video>
          <div class="ur-divider"></div><span class="ur-a">V${version}</span><span class="ur-b">V${version+1}</span>
          <input aria-label="拖动比较两版" class="ur-wipe" type="range" min="0" max="100" value="50">`:''}`:
        img?`<img src="${esc(localUrl(img))}" alt="镜头 ${focus+1}">`:`<div class="ur-script"><b>${digits(focus+1)}</b>${esc(current.description)}</div>`}</div>`}
      ${!canvas&&pair?`<div class="ur-transport">${iconBtn('play-pair','play','播放对照')}<output>00:00</output><input aria-label="对照进度" type="range" min="0" max="${movie.duration}" step=".01" value="0"><span>${stamp(movie.duration)}</span></div>`:''}
      ${!canvas?`<div class="ur-now"><span>${icon('music')}${esc(s.title)}</span><strong>${esc(current.lyrics?.[0]?.text||current.name)}</strong><span>${current.duration.toFixed(1)}s</span></div>${strip()}`:''}`;
  }
  function next(){
    switch(view()){
      case 'start':return ['unit-pitch',{selection:{mode:'range',start:options.start,end:options.end},
        idea:[treatments[options.approach].title,options.idea].filter(Boolean).join('。').slice(0,2000),ratio:options.ratio,references:state().references},auto?'一键成片':'听歌 · 出三个方向'];
      case 'pitch':return ['unit-board',{index,draftId:s.unit.draft.id},auto?'按这个方向成片':'设计分镜'];
      case 'board':{
        const hasImages=s.plan.shots.every(x=>s.previews[x.id]?.materialId);
        return [hasImages?'render':'preview',{},auto?'生成并审片':hasImages?'生成 MV':'生成分镜图'];
      }
      case 'movie':return ['unit-review',{output:s.generated.id,locked:[...locks]},auto?'审片并按需返工':'开始审片'];
      default:{
        const chosen=eligible(reportFor(s)).filter(x=>selected.has(x.id)&&!locks.has(x.id));
        const owners=new Set(chosen.map(x=>x.owner));
        return ['unit-fix',{output:s.generated.id,ids:chosen.map(x=>x.id),note:options.note},
          chosen.length?(auto?'重拍并复审':(owners.size===1?roles[chosen[0].owner]:'导演组')+'改稿')+' · '+chosen.length+' 镜':'选择返工镜头'];
      }
    }
  }
  function plan(){
    const d=s.unit?.draft;
    if(view()==='start')return `<div class="ur-author">${icon('clapper')}导演</div><h2>这首歌，想怎么拍？</h2>
      ${treatments.map((t,i)=>pill('approach',`${icon(['film','mic','palette'][i])}<div><strong>${esc(t.title)}</strong><p>${esc(t.tone)}</p></div>${i===options.approach?icon('check'):''}`,i===options.approach,`class="ur-choice" data-index="${i}"`)).join('')}
      <h3>选段</h3>
      <div class="ur-range">
      ${['start','end'].map((k,i)=>`<label>${['起点','终点'][i]}（秒）<input data-field="${k}" type="number" min="0" step=".01" max="${s.source.duration}" value="${options[k]}"></label>`).join('')}
      <label>画幅<select data-field="ratio">${DIRECTOR_RATIOS.map(r=>`<option ${options.ratio===r?'selected':''}>${r}</option>`).join('')}</select></label></div>

      ${s.source.duration>60?'<p>可选 2 – 60 秒</p>':''}`;
    if(view()==='pitch')return `<h2>挑一个故事</h2><p>${esc(d.music.summary)}</p>
      ${d.directions.map((v,i)=>pill('direction',`<b>${digits(i+1)}</b><div><strong>${esc(v.title)}</strong><p>${esc(v.logline)}</p></div>`,index===i,`class="ur-choice" data-index="${i}"`)).join('')}`;
    const shot=shown().shots[focus],repair=fixed();
    const patch=repair?.patches.find(x=>x.id===shot.id);
    return `${s.local?'<div class="ur-brief"><b>'+esc(s.plan.style)+'　'+esc(s.ratio)+'</b><p>'+esc(s.plan.summary)+'</p></div>':''}
      <h2>${digits(focus+1)}　${esc(shot.name)}</h2>
      <p>${esc(shot.description)}</p>
      ${!models&&currentNote()?`<article class="ur-issue"><h3>致${roles[currentNote().owner]}</h3><p>${esc(currentNote().body)}</p></article>`:''}
      ${patch?`<article class="ur-issue"><h3>${roles[patch.owner]} · 返工</h3><p>${esc(patch.reason)}</p>
        <details><summary>之前的分镜</summary><p>${esc(patch.before)}</p></details></article>`:''}
      <details><summary>音乐与节奏</summary><p>${esc(s.unit?.production?.music?.shots?.[focus]?.cue||shot.lyrics?.map(l=>l.text).join(' '))}</p></details>
      <details><summary>视觉风格</summary><p>${esc(s.plan.style)}</p></details>`;
  }
  function showScene(i,play=true){
    scene=i;
    const frame=reel[i];
    version=frame.index;canvas=false;compare=false;tab='审片';
    focus=shown().shots.findIndex(shot=>shot.id===frame.cut.id);
    draw(frame.cut.start+.03,play);
  }
  function reelPanel(){
    const {patch,prior,issue,comparison,dispatch}=reel[scene];
    const row=(role,title,body,open=true)=>`<details class="ur-person" ${open?'open':''}>
      <summary>${icon(roleIcon[role])}<strong>${roles[role]}</strong><span>${esc(title)}</span></summary>
      <p>${esc(body)}</p></details>`;
    return `<div class="ur-reel-title">V${version+1}　镜头 ${digits(focus+1)}</div>
      <h2>${scene===0?'第一次审片':scene===reel.length-1?'返工后复审':'重拍与复审'}</h2>
      ${patch?row(patch.owner,'重写分镜',patch.reason||patch.description):''}
      ${comparison?row('review',results[comparison.result],(prior?.problem||'')+'　'+comparison.evidence,scene===reel.length-1):''}
      ${comparison?.frameCheck?row('camera','同帧核对',comparison.frameCheck.evidence,false):''}
      ${issue?row('review',scene?'新意见':'发现问题',issue.problem+'　'+issue.evidence,scene!==reel.length-1):''}
      ${dispatch?row('edit','交给'+roles[dispatch.owner],dispatch.instruction):''}
      ${!dispatch?`<button class="ur-adopt" data-do="return-review">${icon('scan')}查看本版审片</button>`:''}`;
  }
  function panel(){
    if(scene>=0)return reelPanel();
    const report=findingsFor();
    if(tab==='协作记录')return ((models?'':noteList())+journal(s,stage()?report:null,fixed()))||'<p>这里会保留你写给导演组的修改。</p>';
    if(tab==='审片'&&stage())return report?findings(report,selected,locks,old(),!models,fixed()):
      `<h2>${old()?'这版没有审片记录':fixed()?'复审这一版':'成片审片'}</h2><p>${old()?'':fixed()?'独立看片，再与上版逐镜核对。':'按时间点核对音画、动作和镜头衔接。'}</p>`;
    return plan();
  }
  function noteList(){
    const list=Object.entries(notes).reverse();
    return list.length?`<section class="ur-log"><h3>修改单<span>本机保存</span></h3>
      ${list.map(([key,n])=>`<article class="ur-memo"><b>${esc(n.title)} · ${roles[n.owner]}</b><p>${esc(n.body)}</p>
        <button data-do="remove-note" data-key="${esc(key)}">移除</button></article>`).join('')}</section>`:'';
  }
  function composer(field,label,act){
    return `<div class="ur-compose">
      <textarea rows="2" data-field="${field}" aria-label="${field==='idea'?'拍摄想法':'导演备注'}" maxlength="${field==='idea'?2000:300}" placeholder="${field==='idea'?'场景、人物，或一段你想拍的故事…':'补充修改想法…'}">${esc(options[field])}</textarea>
      <div class="ur-row"><span>${!models?'本地草稿':auto?'自动成片':'联合创作'}</span>
        <button class="ur-primary" data-do="${act}">${label} ${icon('arrow-up')}</button></div></div>`;
  }
  function actions(){
    if(scene>=0)return `<div class="ur-reel-actions">
      ${pill('play-order',continuous?'自动连播':'手动翻版',continuous)}
      <button class="ur-primary" data-do="next-take">${scene===reel.length-1?'从头回放':'下一版'} ${icon(scene===reel.length-1?'restart':'arrow-right')}</button></div>`;
    if(busy)return '<div class="ur-progress" role="status">正在准备</div><button data-do="stop">停止后续步骤</button>';
    if(!models){
      if(view()==='start')return composer('idea','排分镜','local');
      if(view()==='pitch')return '<button class="ur-primary" data-do="new">本地排分镜</button>';
      const shot=shown().shots[focus];
      const note=currentNote();
      const locked=locks.has(shot.id)||findingsFor()?.locked?.includes(shot.id)||s.importedShots?.[shot.id]||s.previews?.[shot.id]?.selectedMaterial;
      const after=stage()&&s.outputs[version+1]&&s.unit?.reports?.[s.outputs[version+1].id]?.parentId===film().id;
      return `${after?`<button data-do="after" class="ur-adopt">看返工版 V${version+2} ${icon('arrow-right')}</button>`:''}
        <div class="ur-compose">
        <textarea rows="2" maxlength="300" aria-label="镜头修改" data-field="note" placeholder="${locked?'镜头已锁定':'想改哪里？写给导演组…'}" ${locked?'disabled':''}>${esc(note?.body||'')}</textarea>
        <div class="ur-row"><b>${stage()?'V'+(version+1)+' · ':''}镜头 ${digits(focus+1)}</b>
          <select aria-label="交给谁" data-field="owner" ${locked?'disabled':''}>${['camera','art','writer','edit'].map(k=>`<option value="${k}" ${(note?.owner||author)===k?'selected':''}>${roles[k]}</option>`).join('')}</select>
          ${iconBtn('export','download','导出修改单')}
          ${iconBtn('save','arrow-up','保存修改',locked?'disabled':'')}</div></div>`;
    }
    if(stage()&&old())return '<button data-do="latest" class="ur-primary">回到最新版</button>';
    const [kind,input,label]=next();
    const budget=auto?`<label class="ur-budget">图像与视频上限 ¥ <input data-field="limit" type="number" min="0" step=".1" value="${options.limit}"></label>`:'';
    if(kind==='unit-pitch')return budget+composer('idea',label,'run');
    if(kind==='unit-fix'&&input.ids.length)return budget+composer('note',label,'run');
    const ready=kind==='unit-fix'&&!eligible(reportFor(s)).length;
    if(ready)return `<a class="ur-primary" href="${esc(localUrl(film().url))}" download="${esc(s.title)}.mp4">${icon('download')}保存本版</a>`;
    if(s.productionMode&&view()==='board')return '<button data-do="pro" class="ur-primary">进入专业编辑</button>';
    return `${budget}
      <button class="ur-primary" data-do="run" ${kind==='unit-fix'&&!input.ids.length?'disabled':''}>${icon(kind==='unit-review'?'scan':'clapper')}${label}</button>`;
  }
  function draw(time=0,resume=false){
    const mode=view(),draft=['start','pitch'].includes(mode);
    const rehearsal=window.osmanthusCrew?.();
    room.querySelectorAll('video,audio').forEach(node=>node.pause());
    if(stage()&&!canvas){
      cursor=time;
      const hit=shown().shots.findIndex((shot,i)=>cutStart(i)<=time+.002&&cutStart(i)+shot.duration>time+.002);
      if(hit>=0)focus=hit;
    }
    const tabs=[...(stage()?['审片']:[]),...(!old()||findingsFor()?.storyboard||draft?['分镜']:[]),'协作记录'];
    if(!tabs.includes(tab))tab=tabs[0];
    room.classList.toggle('ur-standalone',standalone);
    room.innerHTML=`<div class="ur-room"><div class="ur-top">
      <div class="ur-title">${icon('clapper')}<strong id="unit-title">导演组</strong><span>${esc(s.title)}</span></div>
      ${stage()&&reel.length?pill('replay',icon(scene<0?'history':'close')+(scene<0?'协作回放':'结束回放'),scene>=0,'class="ur-replay"'):''}
      ${scene>=0?'':models?`<div class="ur-modes">${pill('manual','联合创作',!auto)}${pill('auto','自动成片',auto)}</div>`:'<span class="ur-local">'+(standalone?'本地体验':'本地编辑')+'</span>'}
      ${!standalone&&scene<0?`<button class="ur-assist" data-do="consult">${icon('users')}${rehearsal?'试排':'问导演'}</button><button class="ur-pro" data-do="pro">${icon('edit')}专业编辑</button>${iconBtn('close','close','关闭')}`:''}
      </div>
      <div class="ur-grid"><div class="ur-stage">${monitor()}</div>
      <div class="ur-side">
        ${scene>=0?`<div class="ur-tabs ur-reel-steps">${reel.map((step,i)=>pill('take','V'+(step.index+1)+(i===0?' 初版':' 返工'),i===scene,`data-tab="replay" data-index="${i}"`)).join('')}</div>`:`<div class="ur-tabs">${tabs.map(t=>pill('tab',t==='分镜'&&draft?'创意':t,tab===t,`data-tab="${t}"`)).join('')}
        ${creating||s.local?iconBtn('return','undo','回到当前方案'):mode!=='start'?iconBtn('new','plus','构思新方案'):''}</div>`}
        <div class="ur-panel">${panel()}</div>
        <div class="ur-alert" role="alert" ${warning?'':'hidden'}>${esc(warning)}</div>
        <div class="ur-actions">${actions()}</div>
      </div></div></div>`;
    if(scene>=0){
      room.querySelectorAll('.ur-switch button,.ur-cell button').forEach(b=>b.disabled=true);
    }
    const field=$('[data-field=note]');
    if(field&&models)field.value=options.note;
    const video=$('video');
    if(video){
      if($('.ur-before')){
        bindComparison(video,$('.ur-before'),$('.ur-wipe'));
        const btn=$('[data-do=play-pair]');
        const bar=$('.ur-transport input');
        video.onplay=()=>{btn.innerHTML=icon('pause');btn.setAttribute('aria-label','暂停对照');};
        video.onpause=()=>{btn.innerHTML=icon('play');btn.setAttribute('aria-label','播放对照');};
        bar.oninput=()=>{video.currentTime=Number(bar.value);};
      }
      video.onloadedmetadata=()=>{
        if(video!==$('video'))return;
        if(time)video.currentTime=Math.min(time,video.duration-.05);
        if(resume)video.play().catch(()=>{});
      };
      video.ontimeupdate=()=>{
        if(!room.open||video!==$('video'))return;
        cursor=video.currentTime;
        const now=$('.ur-now strong');
        if(now){
          const tick=video.currentTime+(shown().shots[0]?.start??s.range.start);
          const lyric=s.lyrics.find(l=>l.start<=tick&&tick<l.end);
          now.textContent=lyric?.text||shown().shots[focus]?.name||'';
        }
        if(scene>=0){
          const {cut}=reel[scene];
          if(cursor>cut.end-.09&&!video.paused){
            video.pause();
            if(continuous&&scene+1<reel.length)showScene(scene+1);
            else video.currentTime=cut.end-.1;
          }
          return;
        }
        if($('.ur-transport')){
          $('.ur-transport input').value=cursor;
          $('.ur-transport output').textContent=stamp(cursor);
        }
        if(old()&&!findingsFor())return;
        const cuts=findingsFor()?.cuts;
        const n=cuts?cuts.findIndex(c=>c.start<=video.currentTime&&c.end>video.currentTime):
          shown().shots.findIndex((shot,i)=>cutStart(i)<=video.currentTime&&cutStart(i)+shot.duration>video.currentTime);
        if(n>=0&&n!==focus&&n<shown().shots.length){
          focus=n;
          room.querySelectorAll('.ur-thumb').forEach((el,i)=>el.setAttribute('aria-pressed',String(n===i)));
          const current=shown().shots[focus];

          $('.ur-now span:last-child').textContent=current.duration.toFixed(1)+'s';
          if(!models&&!busy)$('.ur-actions').innerHTML=actions();
          if(tab==='分镜')$('.ur-panel').innerHTML=panel();
        }
      };
    }
    const player=$('audio');
    if(player){
      const range=mode==='pitch'?s.unit.draft.range:options;
      player.onloadedmetadata=()=>{player.currentTime=range.start;};
      player.onplay=()=>{if(player.currentTime<range.start||player.currentTime>=range.end)player.currentTime=range.start;};
      player.ontimeupdate=()=>{
        if(player.currentTime>=range.end)player.pause();
        const nodes=Array.from(room.querySelectorAll('.ur-lines button'));
        const line=nodes.findLast(n=>Number(n.dataset.time)<=player.currentTime);
        nodes.forEach(n=>n.classList.toggle('ur-playing',n===line));
      };
    }
  }
  async function run(kind,input,record){
    const retry=lastJob?.kind===kind&&lastJob.revision===record.revision&&['failed','uncertain'].includes(lastJob.status);
    const data={session_id:record.id,revision:record.revision,kind,input,request_id:crypto.randomUUID()};
    if(retry&&kind.startsWith('unit-'))data.retry_of=lastJob.id;
    lastJob=(await api(endpoint,data)).job;
    while(!['ready','failed','uncertain'].includes(lastJob.status)){
      $('.ur-progress').textContent=lastJob.message;
      await new Promise(resolve=>setTimeout(resolve,1800));
      lastJob=(await api(endpoint+'/'+lastJob.id)).job;
    }
    if(lastJob.status!=='ready')throw Error(lastJob.message);
    s=await reload();
    return s;
  }
  function alertUser(t){
    warning=t;
    $('.ur-alert').hidden=!t;
    $('.ur-alert').textContent=t;
  }
  async function submit(){
    if(busy)return;
    const [kind,input,label]=next();
    stop=false;
    busy=true;
    alertUser('');
    let began=false;
    try{
      if(kind==='unit-pitch'){
        if(selectMusicRange(s,input.selection).duration>60)throw Error('请选取 2 至 60 秒的音乐');
      }
      let limit=options.limit,details='';
      if(!lastJob&&s.lastJob)lastJob=(await api(endpoint+'/'+s.lastJob)).job;
      const retry=lastJob?.kind===kind&&lastJob?.revision===s.revision&&['uncertain','failed'].includes(lastJob.status);
      if(retry)details+='<p>上次任务未完成，继续调用可能再次计费。</p>';
      if(kind==='unit-board'||(kind==='unit-pitch'&&auto)){
        if(s.plan)details+='<p>替换当前分镜、锁定和素材选择，历史成片保留。</p>';
      }
      if(kind==='unit-fix')details+='<p>只改镜头 '+input.ids.map(id=>digits(s.plan.shots.findIndex(x=>x.id===id)+1)).join('、')+'，原片保留。</p>';
      if(auto){
        if(!Number.isFinite(limit)||limit<0)throw Error('请填写图像与视频预算');
        if(kind==='unit-pitch')details+='<p>自动采用第一个故事方向。</p>';
        details+='图像和视频合计预估不超过 '+quoteText(limit)+'。'+(kind==='unit-fix'?'重拍后复审一次。':'经复核的技术问题最多自动重拍一轮。');
      }else if(kind==='render'||kind==='preview'){
        const q=await estimate(s);
        limit=kind==='render'?q.videoCost:q.imageCost;
        details+=(kind==='render'?q.shots+' 镜视频':q.images+' 张图')+'，预计 '+quoteText(limit);
      }
      if(auto||kind.startsWith('unit-'))details+='<p>音视频或分镜将交给百炼处理，导演组推理另计。</p>';
      if(!await ask(label,details,'确认继续'))return;
      began=true;
      $('video')?.pause();$('audio')?.pause();
      room.querySelectorAll('button,textarea,input,select').forEach(e=>e.disabled=true);
      $('.ur-actions').innerHTML=actions();
      await runSequence({initial:s,first:kind,input,auto,limit,run,quote:estimate,
        stopped:()=>stop,locked:input.locked||[...locks],subtitles:state().subtitles});
    }catch(e){alertUser(e.message);}
    finally{
      busy=false;
      if(began){
        try{
          s=await reload();
          await update(s,lastJob);
        }catch{warning=warning||'连接中断，请刷新查看进度';}
        const previousLocks=locks;
        if(!warning||level(s)!==view()||lastJob?.status==='ready')reset();
        else if(level(s)==='review'&&kind!=='unit-pitch')reset();
        if(!['unit-pitch','unit-board'].includes(kind))for(const id of previousLocks)locks.add(id);
        if(stop&&!warning)warning='已停止后续步骤';
        draw();
      }
    }
  }
  room.oncancel=e=>{if(busy||standalone)e.preventDefault();};
  room.onclose=()=>{
    room.querySelectorAll('video,audio').forEach(node=>node.pause());
    room.innerHTML='';
  };
  room.addEventListener('focusin',e=>{
    if(e.target.matches('textarea,select,input[type=number]'))$('video')?.pause();
  });
  room.oninput=e=>{
    const {field,issue}=e.target.dataset;
    if(field)options[field]=e.target.type==='number'?e.target.valueAsNumber:e.target.value;
    if(!models&&(field==='note'||field==='owner')){
      drafts[noteKey()]={owner:$('[data-field=owner]').value,body:$('[data-field=note]').value};
    }
    if(issue&&models&&$('[data-field=note]'))options.note=$('[data-field=note]').value;
    if(issue){
      if(e.target.checked)selected.add(issue);else selected.delete(issue);
      $('.ur-actions').innerHTML=actions();
    }
  };
  room.onchange=e=>{
    if(['start','end'].includes(e.target.dataset.field)&&Number.isFinite(options.start)&&Number.isFinite(options.end))draw();
  };
  room.onclick=async e=>{
    const control=e.target.closest('[data-do]');
    if(!control||control.disabled)return;
    const {do:act,index:n,time,tab:t}=control.dataset;
    if(act==='stop'){
      stop=true;
      control.textContent='完成当前步骤后停止';control.disabled=true;
      return;
    }
    if(busy)return;
    const v=$('video'),player=$('audio');
    const pos=v?.currentTime??cursor,resume=v&&!v.paused;
    function changeVersion(i,pair=false){
      version=i;canvas=false;compare=pair;tab='审片';
      if(!models)locks=new Set([...(findingsFor()?.locked||[]),...(offlineLocks[i]||[])]);
      const hit=findingsFor()?.cuts.findIndex(c=>c.start<=pos&&pos<c.end);
      focus=hit>=0?hit:0;
      draw(pos,resume);
    }
    switch(act){
      case 'close':room.close();return;
      case 'replay':
        if(scene<0){continuous=true;return showScene(0);}
        scene=-1;return changeVersion(version);
      case 'return-review':scene=-1;return changeVersion(version);
      case 'take':return showScene(+n);
      case 'next-take':return showScene((scene+1)%reel.length);
      case 'play-order':continuous=!continuous;$('.ur-actions').innerHTML=actions();return;
      case 'play-pair':if(v.paused)v.play().catch(()=>{});else v.pause();return;
      case 'run':return submit();
      case 'consult':{
        const rehearsal=window.osmanthusCrew?.();
        room.close();
        if(rehearsal)rehearsal();else window.OsmanthusBridge?.askDirector?.();
        return;
      }
      case 'pro':room.close();return update(s.local?original:s,lastJob,true);
      case 'new':options={...options,idea:state().step==='range'?state().idea||'':'',...(!models?recall(draftKey()+'.options'):null)};creating=true;tab='分镜';canvas=false;compare=false;break;
      case 'return':s=original;reset();return draw(cursor);
      case 'approach':options.approach=+n;break;
      case 'grid':canvas=true;compare=false;break;
      case 'watch':canvas=false;break;
      case 'compare':canvas=false;compare=!compare;break;
      case 'after':return changeVersion(version+1,true);
      case 'card':focus=+n;tab='分镜';canvas=false;return draw(cutStart(focus));
      case 'local':
        try{
          const next=offlineBoard(original,options);
          remember(draftKey()+'.options',options);
          s=next;
          creating=false;reset();canvas=true;
        }catch(error){alertUser(error.message);return;}
        break;
      case 'save':{
        const body=$('[data-field=note]').value.trim();
        if(!body){$('[data-field=note]').focus();alertUser('先写下想改的地方');return;}
        const key=noteKey(),owner=$('[data-field=owner]').value;
        notes[key]={owner,title:(stage()?'V'+(version+1)+' · ':'')+'镜头 '+digits(focus+1),at:v?pos:cutStart(focus),body};
        delete drafts[key];
        if(!remember(draftKey()+'.notes',notes)){alertUser('无法保存在本机，请导出修改单');return;}
        tab='协作记录';break;
      }
      case 'remove-note':
        delete notes[control.dataset.key];
        remember(draftKey()+'.notes',notes);
        break;
      case 'export':{
        const lines=Object.values(notes).map(m=>[m.title,stamp(m.at)+'.'+Math.floor(m.at*10)%10,roles[m.owner],m.body].join('　'));
        const board=shown().shots.map((shot,i)=>digits(i+1)+'　'+stamp(cutStart(i))+'　'+shot.name+'\n'+shot.description);
        const url=URL.createObjectURL(new Blob([[s.title,s.idea,...board,'修改单',...lines].join('\n\n')],{type:'text/plain;charset=utf-8'}));
        const link=document.createElement('a');link.href=url;link.download=s.title+'-分镜与修改单.txt';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);return;
      }
      case 'adopt':{
        const issue=findingsFor().issues.find(i=>i.id===control.dataset.id);
        focus=shown().shots.findIndex(x=>x.id===issue.id);
        drafts[noteKey()]={owner:issue.owner,body:issue.instruction};canvas=false;
        draw(issue.at);
        $('[data-field=note]')?.focus();return;
      }
      case 'direction':index=+n;break;
      case 'manual':case 'auto':
        auto=act==='auto';
        room.querySelectorAll('.ur-modes button').forEach(b=>b.setAttribute('aria-pressed',String(b===control)));
        $('.ur-actions').innerHTML=actions();return;
      case 'version':return changeVersion(+n);
      case 'latest':return changeVersion(s.outputs.length-1);
      case 'tab':tab=t;break;
      case 'seek':if(!v){canvas=false;return draw(+time);}v.currentTime=+time;v.pause();return;
      case 'lyric':player.currentTime=Math.max(creating||view()==='start'?options.start:s.unit.draft.range.start,+time);
        player.play().catch(()=>{});return;
      case 'shot':
        focus=+n;
        if(v){v.currentTime=findingsFor()?.cuts[focus]?.start??cutStart(focus);v.pause();}
        return draw(v?.currentTime||0);
      case 'lock':{
        const id=s.plan.shots[+n].id;
        if(locks.has(id))locks.delete(id);
        else{locks.add(id);selected.delete(id);}
        if(!models){offlineLocks[version]=[...locks];remember(draftKey()+'.locks',offlineLocks);}
        break;
      }
      default:return;
    }
    alertUser('');
    draw(pos,resume);
  };
  return {open,configure(config){models=config;}};
}
