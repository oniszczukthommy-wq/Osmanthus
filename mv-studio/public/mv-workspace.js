import {icon} from './icons.js';
import {mountCollection} from './mv-collection.js';
// Real MV workspace: all media and API requests stay on the application's
// origin, including when the music application proxies it under /mv/.
import {workspacePrefix,workspaceLocal,selectedImport,readyShotPath,safeOutputHistory,safeCandidatePath} from './mv-workspace-core.js';
import {mountMvRange} from './mv-range.js';
import {timedLyrics} from './mv-director-domain.js';
import {parseSegments,splitLastSegment,buildShotEdit,validateRelipEstimate} from './mv-shot-editor.js';
import {imageHandoff} from './mv-doubao-handoff.js';
import {projectFacts,shotReadiness,stageSummary} from './mv-progress.js';
import {referenceSection,referenceOptions,validateReferences} from './mv-references.js';
import {MV_VISUAL_STYLES,findVisualStyle} from './mv-style-catalog.js';
const draftActions=new Set(['prepare','lyrics','choose-mode','choose-style','stage-jump','refs-choose','refs-upload','refs-remove']);
const actionIcons = {
  'refs-choose':'folder', 'refs-upload':'upload', 'refs-remove':'close', revise:'spark',
  'shot-edit':'edit','relip-shot':'mic','regenerate-shot':'refresh',
  'edit-script':'edit', lyrics:'captions', prepare:'clapper', 'confirm-script':'check',
  'approve-assets':'check', 'assets-preview':'image', 'shots-preview':'film', preview:'image',
  render:'video', 'compose-imports':'cut', 'asset-upload':'upload', 'asset-library':'folder',
  'asset-history':'history','image-handoff':'external', 'choose-import':'upload', 'retry-shot':'refresh',
  'import-history':'history','shot-image-upload':'upload', 'continue-render':'play', handoff:'external'
};
function decorateActions(){
  for(const button of document.querySelectorAll('#app button[data-action]')){
    const symbol=actionIcons[button.dataset.action];
    if(symbol && !button.querySelector('svg'))button.insertAdjacentHTML('afterbegin',icon(symbol));
  }
}
let stageFrame = 0;
const styleFor=id=>findVisualStyle(id)||findVisualStyle('auto');
const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const prefix=workspacePrefix(location.pathname);
const local=p=>workspaceLocal(location.pathname,p);
const tm=n=>{n=Number(n)||0;return `${Math.floor(n/60)}:${(n%60).toFixed(1).padStart(4,'0')}`;};
const state={session:null,job:null,cap:{},materials:[],busy:false,poll:null,approved:false,failedRenderJobId:'',storyboardOpen:null,assetsOpen:null,draft:{}};
let rangeControl=null;
window.osmanthusMVContext=()=>{
  const s=state.session;
  if(!s?.id||!$('#app .mv-edit'))return null;
  const context={id:s.id,title:s.title||'未命名 MV',revision:s.revision,text:$('#idea')?.value??state.draft.idea??s.idea??''};
  if(s.musicLink?.projectId)context.songId=s.musicLink.projectId;
  const start=$('#start')?.valueAsNumber,end=$('#end')?.valueAsNumber;
  if(!(start>=0&&end>start&&end<=s.source?.duration))return context;
  const lyrics=timedLyrics(s).filter(l=>l.end>start&&l.start<end).map(l=>l.text).join(' / ');
  return {...context,start,end,lyrics};
};
function candidateImageUrl(value){const path=safeCandidatePath(value);return path?local(path):'';}
const terminal=new Set(['ready','failed','uncertain','unknown','cancelled','canceled']);
async function api(path,body){const response=await fetch(local(path),body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});let data;try{data=await response.json();}catch{throw Error('服务未返回有效数据');}if(!response.ok)throw Error(data.error||'操作未完成');return data;}
function notice(s){const n=$('#message');n.textContent=s;n.hidden=false;clearTimeout(notice.timer);notice.timer=setTimeout(()=>n.hidden=true,6000);}
const dialogActions = {
 '选择视觉参考图':['check','应用参考图'], '编辑单镜提示词':['save','保存镜头'], '重新设计脚本':['refresh','重新设计'],
 '编辑歌词与时间范围':['save','替换歌词'], '修改画面方案':['spark','应用修改'], '编辑分镜表':['save','保存分镜'],
 '导入镜头关键帧':['upload','选择图片'], '从素材库选择候选':['check','使用图片'], '选择素材候选':['check','使用版本'],
 '制作角色与场景':['image','生成图片'], '制作镜头预览图':['image','生成预览图'], '确认制作图片':['image','生成图片'],
 '确认制作视频':['video','生成视频'], '确认单镜对口型':['mic','开始对口型'], '选择导入历史':['check','切换版本'],
 '重新生成单个镜头':['refresh','重新生成'], '重试失败镜头':['refresh','重试镜头'], '继续原视频任务':['play','继续制作'],
 '合成已导入的镜头':['cut','合成视频'], '豆包网页版 · 手动制作图片':['copy','复制提示词']
};
function confirmDialog(title,body){
 const d=$('#dialog'),form=d.querySelector('form'),panel=$('#dialog-body');
 if(d.open)return Promise.resolve(false);
 const accept=form.querySelector('[value=confirm]'),cancel=form.querySelector('[value=cancel]');
 const [symbol,action]=dialogActions[title]||['check','确认'];
 $('#dialog-title').textContent=title;
 panel.innerHTML=body;
 const refs=panel.querySelectorAll('[name=blueprint-reference]');
 const closeOnly=title==='导出所有素材'||(title==='选择视觉参考图'&&!refs.length);
 cancel.textContent=closeOnly?'关闭':'取消';
 accept.hidden=closeOnly;
 accept.innerHTML=icon(symbol)+action;
 const limit=(options,max)=>{
   const count=[...options].filter(o=>o.checked).length;
   options.forEach(o=>o.disabled=!o.checked&&count>=max);
   return count;
 };
 function sync(){
   if(refs.length)accept.innerHTML=icon('check')+action+'　'+limit(refs,3)+'/3';
   panel.querySelectorAll('[data-edit-row]').forEach(row=>limit(row.querySelectorAll('[data-edit-character]'),2));
   limit(panel.querySelectorAll('[data-shot-character]'),2);
   const rows=panel.querySelectorAll('.timed-shot-segment');
   if(rows.length){
     panel.querySelector('[data-segment-add]').disabled=rows.length>=8;
     panel.querySelector('[data-segment-remove]').disabled=rows.length<=1;
   }
   const lyrics=panel.querySelector('#lyrics-input');
   if(lyrics){
     const start=panel.querySelector('#lyrics-start'),span=panel.querySelector('#lyrics-span');
     const warning=panel.querySelector('#lyrics-range-warning');
     const exceeds=start.valueAsNumber+span.valueAsNumber>Number(span.max)+.001;
     span.setCustomValidity(exceeds?'时间范围超出歌曲时长':'');
     warning.hidden=start.validity.valid&&span.validity.valid;
     warning.textContent=warning.hidden?'':exceeds?'时间范围超出歌曲时长':'请填写有效的起始时间和时长，最多保留三位小数。';
   }
   accept.disabled=closeOnly||!!panel.querySelector('#lyrics-start:invalid,#lyrics-span:invalid')||!!panel.querySelector('[name=asset-version]')&&!panel.querySelector('[name=asset-version]:checked:enabled')||
      [...panel.querySelectorAll('textarea[required]')].some(t=>!t.value.trim());
 }
 // Enter in a number field otherwise activates the first submitter (Cancel), losing edits.
 function keepOpen(e){if(e.key==='Enter'&&e.target.matches('input:not([type=checkbox],[type=radio])'))e.preventDefault();}
 panel.addEventListener('input',sync);
 panel.addEventListener('keydown',keepOpen);
 sync();
 d.returnValue='';
 d.showModal();
 (panel.querySelector('textarea:not([readonly]),input:not([disabled]),select')||cancel).focus({preventScroll:true});
 d.scrollTop=panel.scrollTop=0;
 return new Promise(resolve=>d.addEventListener('close',()=>{
   panel.removeEventListener('input',sync);
   panel.removeEventListener('keydown',keepOpen);
   resolve(!closeOnly&&d.returnValue==='confirm');
 },{once:true}));
}
function productionLabel(mode){return ({narrative:'Seedance 2.5 · 叙事 MV',concept:'Seedance 2.5 · 概念 MV','lip-sync':'万相 3.0 · 对口型 MV','manual-web':'豆包网页版 · 手动制作'})[mode]||'原有视频制作';}
function songPath(s){try{return local(s.source.url);}catch{return '';}}
function rowLyrics(shot){return Array.isArray(shot.lyrics)?shot.lyrics.map(l=>typeof l==='string'?l:l.text).filter(Boolean).join(' / '):'';}
function entity(plan,id){return [...(plan.characters||[]),...(plan.scenes||[])].find(x=>x.id===id);}
function shotUrl(shot){const p=readyShotPath(state.session,state.job,shot);return p?local(p):'';}
function scriptTable(plan){return `<div class="tablewrap"><table><thead><tr><th>时间段</th><th>音乐结构</th><th>歌词</th><th>画面描述</th><th>场景</th><th>角色</th></tr></thead><tbody>${plan.shots.map(s=>`<tr><td>${esc(tm(s.start))}–${esc(tm(s.end))}</td><td>${esc(s.musicStructure||'—')}</td><td>${esc(rowLyrics(s)||'无歌词')}</td><td>${esc(s.description)}</td><td>${esc(entity(plan,s.sceneId)?.name||'—')}</td><td>${esc((s.characterIds||[]).map(id=>entity(plan,id)?.name).filter(Boolean).join('、')||'—')}</td></tr>`).join('')}</tbody></table></div>`;}
function factMarkup(facts){return facts.filter(f=>f.seconds===undefined).map(f=>`<span>${esc(f.label)} ${f.seconds!==undefined?esc(tm(f.seconds)):f.lines!==undefined?esc(f.lines)+' 句':esc(tm(f.start))+'–'+esc(tm(f.end))}</span>`).join('');}
function syncMusicFacts(){const node=$('#music-fact-values');if(node&&state.session)node.innerHTML=factMarkup(projectFacts(state.session,Number($('#start')?.value),Number($('#end')?.value)));}
function mvElements(plan){
  const items=[...(plan.characters||[]).map(item=>({...item,type:'角色'})),...(plan.scenes||[]).map(item=>({...item,type:'场景'}))];
  if(!items.length)return '';
  return `<div class="elements-heading"><h3>MV 元素</h3></div><div class="mv-elements">${items.map(item=>`<article class="mv-element"><span class="mv-element-type">${esc(item.type)}</span><strong>${esc(item.name)}</strong><p>${esc(item.description)}</p></article>`).join('')}</div>`;
}
function editorMarkup(plan){return `<p class="alert">编辑后需重新确认相关预览与导入视频。</p>${plan.shots.map((shot,i)=>`<fieldset class="edit-shot" data-edit-row="${i}"><legend>镜头 ${i+1} · ${esc(tm(shot.start))}–${esc(tm(shot.end))}</legend><p>歌词：${esc(rowLyrics(shot)||'无歌词')}</p><label class="field">音乐结构（可选）<input data-edit-field="musicStructure" maxlength="60" value="${esc(shot.musicStructure||'')}"></label><label class="field">画面描述<textarea data-edit-field="description" maxlength="650" required>${esc(shot.description)}</textarea></label><label class="field">场景<select data-edit-field="sceneId">${plan.scenes.map(scene=>`<option value="${esc(scene.id)}" ${scene.id===shot.sceneId?'selected':''}>${esc(scene.name)}</option>`).join('')}</select></label><div>角色：${plan.characters.length?plan.characters.map(ch=>`<label class="character-choice"><input type="checkbox" data-edit-character="${esc(ch.id)}" ${(shot.characterIds||[]).includes(ch.id)?'checked':''}>${esc(ch.name)}</label>`).join(''):'无角色'}</div></fieldset>`).join('')}`;}
function assetCard(item,preview){const entry=state.session.assetVersions?.[item.id],supported=state.cap.mvDirectorAssetVersions===true;return `<article class="item asset-item">${preview?.url?`<img src="${esc(local(preview.url))}" alt="${esc(item.name)}">`:'<div class="empty">尚未生成图片</div>'}<div class="itembody"><span class="badge">${item.id.startsWith('character-')?'角色':'场景'}</span><h3>${esc(item.name)}</h3><p>${esc(item.description)}</p>${supported?`<p class="asset-status">${entry?.confirmed?'已确认':preview?'待确认':'暂无素材'}</p>`:''}<div class="buttons"><button data-action="revise" data-target="${esc(item.id)}">修改描述</button><button data-action="image-handoff" data-entity="${esc(item.id)}">用豆包制作图片</button>${supported?`<button data-action="asset-upload" data-entity="${esc(item.id)}">上传候选</button><button data-action="asset-library" data-entity="${esc(item.id)}">选择素材</button>${entry?.versions?.length?`<button data-action="asset-history" data-entity="${esc(item.id)}">候选历史</button>`:''}`:''}</div></div></article>`;}
function importedFor(id){return selectedImport(state.session,state.materials,id);}
function shotCard(shot){
 const generated=shotUrl(shot),imported=importedFor(shot.id);
 const current=shotReadiness(shot.id,state.session.importedShots,imported,generated);
 const url=current.url?(current.kind==='imported'?local(current.url):current.url):'';
 const failed=state.job?.status==='failed'&&['render','retry-shot'].includes(state.job.kind)&&state.job.shots?.some(x=>x.id===shot.id&&x.status==='failed');
 const relip=state.cap.mvDirectorRelip===true&&current.ready;
 const canRegenerate=state.cap.mvDirectorRegenerateShot===true&&state.session.productionMode!=='manual-web';
 const history=state.session.importedShots?.[shot.id]?.versions?.length;
 const label=failed?'制作失败，可核对后重试':current.kind==='stale'?'分镜或素材已修改，旧镜头保存在历史中，请重新确认':current.kind==='imported'?'已导入镜头视频':current.kind==='generated'?'已生成镜头视频':'等待生成或导入';
 return `<article class="item shot-item"><div class="itembody"><h3>${esc(shot.name)} · ${esc(tm(shot.start))}–${esc(tm(shot.end))}</h3><p>${esc(shot.description)}</p></div><div class="shot-media">${url?`<video controls preload="metadata" src="${esc(url)}"></video>`:state.session.previews?.[shot.id]?.url?`<img src="${esc(local(state.session.previews[shot.id].url))}" alt="镜头参考图">`:'<div class="empty">尚无镜头素材</div>'}<div class="shot-toolbar" aria-label="镜头快捷操作"><button type="button" data-action="shot-edit" data-shot="${esc(shot.id)}" title="编辑镜头提示词" aria-label="编辑镜头提示词" ${state.cap.mvDirectorEditScript?'':'disabled'}>${icon('edit')}</button><button type="button" data-action="relip-shot" data-shot="${esc(shot.id)}" title="单镜对口型" aria-label="单镜对口型" ${relip?'':'disabled'}>${icon('mic')}</button>${canRegenerate?`<button type="button" data-action="regenerate-shot" data-shot="${esc(shot.id)}" title="重新生成此镜头" aria-label="重新生成此镜头">${icon('refresh')}</button>`:''}${history?`<button type="button" data-action="import-history" data-shot="${esc(shot.id)}" title="镜头历史" aria-label="镜头历史">${icon('history')}</button>`:''}${url?`<a class="shot-tool" download href="${esc(url)}" title="下载当前镜头" aria-label="下载当前镜头">${icon('download')}</a>`:''}</div></div><div class="itembody"><p class="shot-status ${failed||current.kind==='stale'?'needs-attention':''}">${esc(label)}</p><details class="shot-options"><summary>镜头操作</summary><div class="buttons">${canRegenerate?`<button data-action="regenerate-shot" data-shot="${esc(shot.id)}">重新生成此镜头</button>`:''}<button data-action="shot-edit" data-shot="${esc(shot.id)}" ${state.cap.mvDirectorEditScript?'':'disabled title="请先加载支持镜头编辑的服务"'}>编辑提示词 / 分段</button><button data-action="revise" data-target="${esc(shot.id)}">AI 修改镜头</button><button data-action="relip-shot" data-shot="${esc(shot.id)}" ${relip?'':'disabled title="请先准备可用镜头，并等待对口型服务接入"'}>对口型</button><button data-action="image-handoff" data-shot="${esc(shot.id)}">用豆包制作关键帧</button><button data-action="shot-image-upload" data-shot="${esc(shot.id)}" ${state.cap.mvDirectorShotPreviewImport===true?'':'disabled title="请先加载关键帧导入服务"'}>上传关键帧</button><button data-action="handoff" data-shot="${esc(shot.id)}">用豆包制作视频</button><button data-action="choose-import" data-shot="${esc(shot.id)}" ${state.cap.mvDirectorImportShots?'':'disabled title="请先加载支持导入的新服务"'}>导入镜头视频</button>${failed?`<button data-action="retry-shot" data-shot="${esc(shot.id)}">重试失败镜头</button>`:''}${history?`<button data-action="import-history" data-shot="${esc(shot.id)}">导入历史</button>`:''}${url?`<a class="button" download href="${esc(url)}">${icon('download')}下载镜头</a>`:''}</div></details></div></article>`;
}
function shotSegmentsMarkup(rows){return rows.map((row,i)=>`<fieldset class="timed-shot-segment"><legend>时间段 ${i+1}</legend><div class="timed-shot-times"><label>开始（秒）<input type="number" min="0" step="0.001" required data-seg="start" value="${esc(row.start)}"></label><label>结束（秒）<input type="number" min="0" step="0.001" required data-seg="end" value="${esc(row.end)}"></label></div><label class="field">画面描述<textarea rows="2" maxlength="650" required data-seg="description">${esc(row.description)}</textarea></label></fieldset>`).join('');}
function readShotSegments(){return [...document.querySelectorAll('.timed-shot-segment')].map(row=>({start:Number(row.querySelector('[data-seg="start"]').value),end:Number(row.querySelector('[data-seg="end"]').value),description:row.querySelector('[data-seg="description"]').value}));}
function shotRefCard(item,s){const preview=s.previews?.[item.id];let url='';try{if(preview?.url)url=local(preview.url);}catch{}return `<div class="shot-ref">${url?`<img src="${esc(url)}" alt="${esc(item.name)}">`:'<div class="shot-ref-empty">暂无图片</div>'}<span>${esc(item.name)}</span></div>`;}
async function editSingleShot(s,shotId){
 if(!state.cap.mvDirectorEditScript){notice('当前服务尚未加载镜头编辑功能');return;}
 const shot=s.plan?.shots?.find(x=>x.id===shotId);if(!shot){notice('找不到这个镜头');return;}
 const p=s.plan,initial=parseSegments(shot.description,shot.duration),choices=[...p.characters,...p.scenes];
 const body=`<p class="hint">${esc(shot.duration)} 秒　修改后需重做对应预览和视频。</p><div class="shot-ref-list">${choices.map(item=>shotRefCard(item,s)).join('')}</div><label class="field">场景<select id="shot-edit-scene">${p.scenes.map(scene=>`<option value="${esc(scene.id)}" ${scene.id===shot.sceneId?'selected':''}>${esc(scene.name)}</option>`).join('')}</select></label><div>角色（最多 2 个）：${p.characters.length?p.characters.map(ch=>`<label class="character-choice"><input type="checkbox" data-shot-character="${esc(ch.id)}" ${(shot.characterIds||[]).includes(ch.id)?'checked':''}>${esc(ch.name)}</label>`).join(''):'无角色'}</div><div id="shot-segment-list">${shotSegmentsMarkup(initial)}</div><div class="buttons"><button type="button" data-segment-add>${icon('cut')}拆分末段</button><button type="button" data-segment-remove>${icon('trash')}删除末段</button></div><p class="hint">分段需连续，合计 650 字以内。时间仅供模型参考。</p><p id="shot-edit-error" class="error" role="status"></p>`;
 const promise=confirmDialog('编辑单镜提示词',body),dialogBody=$('#dialog-body');
 const update=e=>{const add=e.target.closest('[data-segment-add]'),remove=e.target.closest('[data-segment-remove]');if(!add&&!remove)return;try{let rows=readShotSegments();if(add)rows=splitLastSegment(rows,shot.duration);else{if(rows.length<=1)throw Error('至少保留一个时间段');const removed=rows.pop();rows[rows.length-1].end=removed.end;}$('#shot-segment-list').innerHTML=shotSegmentsMarkup(rows);
 dialogBody.dispatchEvent(new Event('input'));
 $('#shot-segment-list .timed-shot-segment:last-child textarea').focus();
 $('#shot-edit-error').textContent='';}catch(error){$('#shot-edit-error').textContent=error.message;}};
 let shots=null;const form=$('#dialog').querySelector('form');const validate=e=>{if(e.submitter?.value==='cancel')return;try{const chars=[...document.querySelectorAll('[data-shot-character]:checked')].map(el=>el.dataset.shotCharacter),scene=$('#shot-edit-scene').value;shots=buildShotEdit(p,shotId,readShotSegments(),scene,chars);}catch(error){e.preventDefault();$('#shot-edit-error').textContent=error.message;}};
 dialogBody.addEventListener('click',update);form.addEventListener('submit',validate);const ok=await promise;dialogBody.removeEventListener('click',update);form.removeEventListener('submit',validate);if(!ok||!shots)return;
 state.busy=true;render();try{state.session=(await api(`/api/mv-director/${s.id}/edit-script`,{revision:s.revision,shots})).session;state.approved=false;state.job=null;await reload();notice('镜头提示词已保存，相关预览需重新制作');}finally{state.busy=false;render();}
}
function jobStatus(){const j=state.job;if(!j)return '';return `<p class="status" role="status">${esc(j.message||j.status)}${Number.isFinite(j.progress)?` · ${esc(j.progress)}%`:''}</p>${j.kind==='retry-shot'&&j.status==='ready'&&state.failedRenderJobId?'<button data-action="continue-render">继续原视频任务</button>':''}`;}
function renderLibrary(list){
  $('#app').innerHTML=`<div class="workspace mv-projects">
    <section class="mv-project-intro">
      <h1>我的 MV 创作</h1>

      <div class="buttons">
        <a class="button primary" href="${esc(local('/mv-create.html'))}">${icon('plus')}新建 MV</a>
        <a class="button" href="${esc(prefix?'/studio':'http://127.0.0.1:8603/studio')}">${icon('music')}桂花音乐</a>
        ${prefix?'<a class="button" href="/visualizer/beat-mv.html">节拍 MV</a>':''}
        <a class="button" href="${esc(local('/director.html'))}">${icon('clapper')}MV 导演台</a>
      </div>
    </section>
    ${list.length?`<div class="assets">${list.map(s=>`
      <a class="mv-project" href="${esc(local('/mv-workspace.html'))}?session=${encodeURIComponent(s.id)}">
        <div class="mv-project-art" aria-hidden="true"></div>
        <div><strong>${esc(s.title||'未命名作品')}</strong><small>${s.generated?'查看成片':s.plan?'继续创作':'开始创作'}</small></div>
      </a>`).join('')}</div>`:'<p class="empty">还没有 MV 工程</p>'}
  </div>`;
  mountCollection($('#app .assets'),list);
}
function render(){rangeControl?.dispose();rangeControl=null;const s=state.session;if(!s)return;$('#export-assets').hidden=state.cap.mvDirectorAssetExport!==true;$('#export-assets').disabled=state.busy;$('#project-title').textContent=s.title||'MV 创作工作台';const p=s.plan,disabled=state.busy?'disabled':'',dur=Number(s.source?.duration)||0,draft=state.draft,start=draft.start??s.range?.start??0,end=draft.end??s.range?.end??Math.min(15,dur),mode=draft.mode??s.productionMode??'legacy',ratio=draft.ratio??s.ratio??'16:9',visualStyle=styleFor(draft.visualStyle??s.visualStyle??'auto').id,idea=draft.idea??s.idea??'';const items=p?[...(p.characters||[]),...(p.scenes||[])]:[];const allImages=p&&[...items,...p.shots].every(i=>s.previews?.[i.id]),assetReady=p&&items.every(i=>s.previews?.[i.id]),versioned=state.cap.mvDirectorAssetVersions===true,assetsConfirmed=versioned?items.every(i=>s.assetVersions?.[i.id]?.confirmed===true):state.approved;const progress=jobStatus(),pastOutputs=safeOutputHistory(s),assetsOpen=state.assetsOpen??Boolean(assetReady||s.generated||Object.values(s.importedShots||{}).some(v=>v.selected)),storyboardOpen=state.storyboardOpen??Boolean(assetsConfirmed||s.generated||Object.values(s.importedShots||{}).some(v=>v.selected));
const readyShots=p?p.shots.filter(shot=>shotReadiness(shot.id,s.importedShots,importedFor(shot.id),shotUrl(shot)).ready).length:0;
const stages=stageSummary({hasPlan:!!p,assetsTotal:items.length,assetsConfirmed:versioned?items.filter(item=>s.assetVersions?.[item.id]?.confirmed===true).length:(state.approved?items.length:0),shotsTotal:p?.shots?.length||0,shotsReady:readyShots,hasOutput:!!s.generated||!!pastOutputs.length});
const facts=projectFacts(s,Number(start),Number(end));
$('#app').innerHTML=`<div class="workspace mv-edit"><aside class="mv-side"><section class="music"><div class="music-cover" aria-hidden="true"></div><div class="music-content"><strong>${esc(s.title)}</strong><p>歌曲时长 ${esc(tm(dur))}</p>${songPath(s)?`<audio controls preload="metadata" src="${esc(songPath(s))}"></audio>`:''}</div></section><nav class="stage-nav" aria-label="创作步骤">${stages.map(stage=>`<button type="button" data-action="stage-jump" data-stage="${esc(stage.id)}" ${stage.id!=='blueprint'&&!p||stage.id==='result'&&!s.generated&&!pastOutputs.length?'disabled':''}><strong>${esc(stage.label)}</strong><span>${esc(stage.state)}</span></button>`).join('')}</nav></aside><section class="card" id="blueprint"><div class="heading"><div><h1>MV 创意蓝图</h1></div></div><div class="music-facts" aria-label="音乐信息"><div id="music-fact-values">${factMarkup(facts)}</div></div><div class="grid"><label class="field">片段开始（秒）<input id="start" type="number" min="0" max="${esc(dur)}" step="0.1" value="${esc(start)}" ${disabled}></label><label class="field">片段结束（秒）<input id="end" type="number" min="0" max="${esc(dur)}" step="0.1" value="${esc(end)}" ${disabled}></label><label class="field mode-field">创作模式<select id="mode" ${disabled}><option value="manual-web" ${mode==='manual-web'?'selected':''}>豆包网页版 · 手动制作并导入</option><option value="legacy" ${mode==='legacy'?'selected':''}>原有视频制作</option><option value="narrative" ${mode==='narrative'?'selected':''}>叙事 MV · Seedance 2.5</option><option value="concept" ${mode==='concept'?'selected':''}>概念 MV · Seedance 2.5</option><option value="lip-sync" ${mode==='lip-sync'?'selected':''}>对口型 MV · 万相 3.0</option></select></label><div class="mode-cards" role="group" aria-label="选择 MV 创作方向">${[['narrative','book','叙事 MV','围绕歌词讲述故事'],['concept','palette','概念 MV','以视觉与氛围表达'],['lip-sync','mic','对口型 MV','以歌唱表演为主']].map(([value,symbol,title,desc])=>`<button type="button" class="mode-card ${mode===value?'is-selected':''}" data-action="choose-mode" title="${esc(desc)}" data-mode="${value}" aria-pressed="${mode===value?'true':'false'}" ${disabled}><span class="mode-icon" aria-hidden="true">${icon(symbol)}</span><strong>${title}</strong></button>`).join('')}</div><div class="visual-style-field"><div class="visual-style-heading"><strong>视觉风格</strong><span>${state.cap.mvDirectorVisualStyle===true?'选择后在设计脚本时生效':'更新服务后可使用'}</span></div><div class="visual-styles" role="group" aria-label="选择视觉风格">${MV_VISUAL_STYLES.map(style=>`<button type="button" class="visual-style-card ${visualStyle===style.id?'is-selected':''}" data-action="choose-style" title="${esc(style.description)}" data-style="${esc(style.id)}" aria-pressed="${visualStyle===style.id?'true':'false'}" ${disabled||state.cap.mvDirectorVisualStyle!==true?'disabled':''}><span class="style-art" style="background:${esc(style.gradient)}" aria-hidden="true">${style.id==='auto'?icon('spark'):''}</span><strong>${esc(style.name)}</strong></button>`).join('')}</div></div><label class="field">画面比例<select id="ratio" ${disabled}>${['16:9','4:3','3:4','9:16'].map(x=>`<option ${ratio===x?'selected':''}>${x}</option>`).join('')}</select></label></div><div id="range-control"></div>${referenceSection(state.draft.references??s.references??[],state.materials,state.busy,local)}<label class="field">你的创意<textarea id="idea" rows="3" maxlength="3000" ${disabled}>${esc(idea)}</textarea></label><div class="buttons"><button data-action="lyrics" ${disabled}>编辑歌词与时间范围</button></div><p class="hint">设计脚本会调用已配置的文字模型。</p><button class="primary" data-action="prepare" ${disabled}>${p?'重新设计脚本':'设计创意脚本'}</button>${progress}</section>${p?`<section class="card script-card" id="script"><div class="heading"><div><span class="eyebrow">02 / CREATIVE SCRIPT</span><h2>你的 MV 创意脚本</h2></div></div><div class="agent"><div class="avatar">${icon('spark')}</div><div><strong>创意助理 · 桂花</strong><p>${esc(p.summary)}</p></div></div>${scriptTable(p)}${mvElements(p)}<div class="buttons"><button data-action="edit-script" ${disabled||!state.cap.mvDirectorEditScript?'disabled':''}>编辑分镜表</button><button data-action="revise" data-target="all" ${disabled}>AI 修改整份脚本</button><button data-action="confirm-script" ${disabled}>确认脚本，查看素材</button></div></section><section class="card" id="assets"><details class="stage-details" id="assets-details" ${assetsOpen?'open':''}><summary class="stage-summary"><div class="heading"><div><span class="eyebrow">03 / VISUAL ASSETS</span><h2>角色与场景</h2></div><span class="badge">${assetReady?(assetsConfirmed?'已确认':'待确认'):'待生成'}</span></div><span class="stage-chevron" aria-hidden="true">⌄</span></summary><p class="hint">${versioned?'确认角色和场景后可制作镜头预览。':'将生成角色、场景和镜头预览图，实际费用以服务商账单为准。'}</p><div class="assets">${items.length?items.map(i=>assetCard(i,s.previews?.[i.id])).join(''):'<p class="empty">当前脚本未包含角色或场景。</p>'}</div><div class="buttons">${versioned?`<button class="primary" data-action="assets-preview" ${disabled}>${assetReady?'检查角色和场景':'制作角色和场景'}</button><button data-action="approve-assets" ${disabled||!assetReady?'disabled':''}>确认角色与场景</button><button data-action="shots-preview" ${disabled||!assetsConfirmed?'disabled':''}>${allImages?'检查镜头预览图':'制作镜头预览图'}</button>`:`<button class="primary" data-action="preview" ${disabled}>${allImages?'检查预览图':'制作方案预览图'}</button><button data-action="approve-assets" ${disabled||!allImages?'disabled':''}>确认素材，查看故事板</button>`}</div></details></section><section class="card" id="storyboard"><details class="stage-details" id="storyboard-details" ${storyboardOpen?'open':''}><summary class="stage-summary"><div class="heading"><div><span class="eyebrow">04 / STORYBOARD</span><h2>故事板</h2></div><span class="badge">${esc(productionLabel(s.productionMode))}</span></div><span class="stage-chevron" aria-hidden="true">⌄</span></summary><p class="hint">可导入视频，或手动交给豆包制作。</p><p class="shot-progress">${readyShots} / ${p.shots.length} 个镜头可用于合成</p><div class="shots">${p.shots.map(shotCard).join('')}</div><div class="buttons"><button class="primary" data-action="render" ${disabled||!allImages||!assetsConfirmed||s.productionMode==='manual-web'?'disabled':''}>使用当前模型生成并合成</button><button data-action="compose-imports" ${disabled}>合成已导入的镜头</button></div>${progress}</details></section>`:''}${s.generated||pastOutputs.length?`<section class="card result" id="result"><span class="eyebrow">05 / FINAL VIDEO</span><h2>最终视频</h2>${s.generated?`<video controls src="${esc(local(s.generated.url))}"></video><div class="buttons"><a class="button primary" download href="${esc(local(s.generated.url))}">下载 MP4</a></div>`:'<p class="hint">当前方案尚无成片，历史成片仍可下载。</p>'}${pastOutputs.length?`<h3>历史成片</h3><div class="history-outputs">${[...pastOutputs].reverse().map((output,i)=>`<a class="button" download href="${esc(local(output.url))}">下载版本 ${pastOutputs.length-i} · ${esc(tm(output.duration))}</a>`).join('')}</div>`:''}</section>`:''}<input type="file" accept="image/png,image/jpeg,image/webp" id="asset-file" hidden><input type="file" accept="image/png,image/jpeg,image/webp" id="shot-image-file" hidden><input type="file" accept="video/mp4,video/webm,video/quicktime" id="import-file" hidden></div>`;
decorateActions();
if(songPath(s)){try{rangeControl=mountMvRange({host:$('#range-control'),audio:$('#app .music audio'),startInput:$('#start'),endInput:$('#end'),duration:dur,disabled:state.busy});}catch{}}
if(s.planStale){const warning=document.createElement('p');warning.className='alert';warning.textContent='歌词已修改，需重新设计脚本。历史成片保留。';document.querySelector('#blueprint')?.prepend(warning);document.querySelectorAll('#app [data-action]').forEach(b=>{if(!draftActions.has(b.dataset.action))b.disabled=true;});}
showActiveStage();window.OsmanthusBridge?.shots(s, $('#app .music audio'));
window.dispatchEvent(new Event('osmanthus:mv-context'));
}
async function reload(){state.session=(await api('/api/mv-director/'+state.session.id)).session;state.materials=(await api('/api/materials')).materials||[];}
async function findFailedRender(job){let current=job;const seen=new Set();for(let i=0;i<12&&current?.kind==='retry-shot';i++){const id=current.input?.failed_job_id;if(!id||seen.has(id))return '';seen.add(id);current=(await api('/api/mv-director/jobs/'+id)).job;if(current?.session_id!==state.session.id)return '';}return current?.kind==='render'&&current.status==='failed'?current.id:'';}
async function monitor(job){state.job=job;render();if(terminal.has(job.status)){state.busy=false;await reload();if(job.status==='ready'&&job.kind==='prepare')state.draft={};if(job.kind==='retry-shot'&&job.status==='ready'){try{state.failedRenderJobId=await findFailedRender(job);}catch{state.failedRenderJobId='';}}else if(job.kind==='render'&&job.status==='failed')state.failedRenderJobId=job.id;else state.failedRenderJobId='';render();if(job.kind==='relip-shot'&&job.status==='ready')notice('对口型新版本已保存，请在镜头历史中选择后使用');else if(job.kind==='regenerate-shot'&&job.status==='ready')notice('新镜头版本已保存，可在镜头历史中查看和选择');else if(job.status!=='ready')notice(job.message||'任务未完成，请查看状态');return;}state.poll=setTimeout(async()=>{try{await monitor((await api('/api/mv-director/jobs/'+job.id)).job);}catch(e){state.busy=false;render();notice('任务状态查询失败：'+e.message);}},2000);}
async function submit(kind,input){if(state.busy)return;if(kind==='prepare'||kind==='revise')state.approved=false;state.busy=true;render();try{const j=(await api('/api/mv-director/jobs',{session_id:state.session.id,revision:state.session.revision,request_id:crypto.randomUUID(),kind,input})).job;await monitor(j);}catch(e){state.busy=false;render();notice(e.message);}}
async function quote(kind){return (await api(`/api/mv-director/${state.session.id}/quote?kind=${kind}`)).estimate;}
async function uploadMaterial(file){const response=await fetch(local('/api/materials'),{method:'POST',headers:{'x-filename':encodeURIComponent(file.name)},body:file});let body;try{body=await response.json();}catch{throw Error('素材上传响应无效');}if(!response.ok)throw Error(body.error||'素材上传失败');return body.material;}
async function importReferences(files){
 let ids=[...(state.draft.references??state.session.references??[])];
 try{
  ids=validateReferences(ids,state.materials);
  if(!files.length)return;
  if(ids.length+files.length>3)throw Error('最多选择 3 张参考图片');
  if(files.some(f=>f.size<=0||f.size>10_000_000))throw Error('每张参考图片须小于 10MB');
  state.busy=true;render();
  for(const file of files){const m=await uploadMaterial(file);ids.push(m.id);state.draft.references=[...ids];}
  state.materials=(await api('/api/materials')).materials||[];validateReferences(ids,state.materials);notice('参考图已添加，重新设计脚本时生效');
 }catch(error){try{state.materials=(await api('/api/materials')).materials||[];}catch{}notice(error.message||'参考图上传未完成');}
 finally{state.busy=false;render();}
}
async function importAssetCandidate(id,file){if(!file||!id)return;state.busy=true;render();let material;try{material=await uploadMaterial(file);state.session=(await api(`/api/mv-director/${state.session.id}/asset-candidates`,{revision:state.session.revision,entity_id:id,material_id:material.id})).session;state.approved=false;await reload();notice('候选素材已添加，确认后用于镜头');}catch(e){notice((material?'素材已存入素材库，但未能关联：':'上传未完成：')+e.message);}finally{state.busy=false;render();}}
async function importShotPreview(id,file){if(!file||!id)return;state.busy=true;render();let material;try{material=await uploadMaterial(file);state.session=(await api(`/api/mv-director/${state.session.id}/shot-preview`,{revision:state.session.revision,shot_id:id,material_id:material.id})).session;await reload();notice('镜头关键帧已导入，请检查相关视频版本');}catch(e){notice((material?'图片已存入素材库，但未能关联：':'上传未完成：')+e.message);}finally{state.busy=false;render();}}
async function importShot(id,file){if(!file||!id)return;state.busy=true;render();try{const material=await uploadMaterial(file);await api(`/api/mv-director/${state.session.id}/import-shot`,{revision:state.session.revision,shot_id:id,material_id:material.id});await reload();notice('镜头视频已导入');}catch(e){notice('导入未完成：'+e.message);}finally{state.busy=false;render();}}
async function doubaoImageDialog(s,id){
 const pickedStyle=styleFor(s.visualStyle??'auto');const plan={...s.plan,style:[pickedStyle.description,s.plan.style].filter(Boolean).join('，')};const {prompt,referenceIds}=imageHandoff(plan,id,s.ratio);
 const refs=referenceIds.map(refId=>{const item=entity(s.plan,refId),url=s.previews?.[refId]?.url;if(!item||!url)return '';try{return `<a class="button" download href="${esc(local(url))}">下载${esc(item.name||'参考图')}</a>`;}catch{return '';}}).filter(Boolean);
 const dialog=confirmDialog('豆包网页版 · 手动制作图片',`<p>复制下方提示词，在豆包网页手动生成图片并下载；回来后点击对应卡片的上传按钮。该操作不会自动调用豆包。</p><label class="field">图片提示词<textarea id="image-handoff-prompt" readonly>${esc(prompt)}</textarea></label>${referenceIds.length?`<p class="hint">在豆包中可手动上传已确认角色和场景图，作为画面参考。角色一致性请自行检查。</p><div class="buttons">${refs.length?refs.join(''):'暂无可下载的参考图，请先准备并确认角色和场景。'}</div>`:''}<div class="buttons"><a class="button" target="_blank" rel="noopener noreferrer" href="https://www.doubao.com/">打开豆包网页版</a></div>`);
 const ok=await dialog;
 if(ok){try{await navigator.clipboard.writeText(prompt);notice('提示词已复制，到豆包粘贴即可');}catch{notice('复制失败，请重新打开弹窗手动选择并复制');}}
}
$('#export-assets').insertAdjacentHTML('afterbegin',icon('download'));
$('#export-assets').addEventListener('click',async()=>{
 if(!state.session||state.busy||state.cap.mvDirectorAssetExport!==true)return;
 try{
  const result=await api(`/api/mv-director/${state.session.id}/export-assets/manifest`),m=result.manifest;
  if(!m||!Number.isSafeInteger(m.revision)||!/^[a-f0-9]{64}$/.test(m.signature||'')||!Array.isArray(m.items)||!Array.isArray(m.missing))throw Error('素材清单不可用，请稍后再试');
  const included=m.items.length?`<ul class="export-list">${m.items.map(item=>`<li>${esc(item.label||'素材')}</li>`).join('')}</ul>`:'<p>暂无可导出的素材。</p>';
  const missing=m.missing.length?`<h3>未包含的素材</h3><ul class="export-list">${m.missing.map(item=>`<li>${esc(item.label||'素材')}：${esc(item.reason||'暂不可用')}</li>`).join('')}</ul>`:'<p>当前方案的素材均已包含。</p>';
  const target=local(`/api/mv-director/${state.session.id}/export-assets?revision=${encodeURIComponent(m.revision)}&signature=${encodeURIComponent(m.signature)}`);
  await confirmDialog('导出所有素材',`<p>原歌、图片、镜头与清单。成片单独下载。</p><h3>本次包含 ${m.items.length} 项</h3>${included}${missing}${m.items.length?`<a class="button primary" download href="${esc(target)}">${icon('download')}下载素材 ZIP</a>`:''}`);
 }catch(error){notice('无法准备素材导出：'+error.message);}
});
$('#app').addEventListener('toggle',e=>{if(e.target.id==='storyboard-details')state.storyboardOpen=e.target.open;if(e.target.id==='assets-details')state.assetsOpen=e.target.open;},true);
$('#app').addEventListener('input',e=>{if(['start','end','mode','ratio','idea'].includes(e.target.id))state.draft[e.target.id]=e.target.value;if(['start','end'].includes(e.target.id))syncMusicFacts();});
$('#app').addEventListener('change',e=>{if(['start','end','mode','ratio','idea'].includes(e.target.id))state.draft[e.target.id]=e.target.value;if(e.target.id==='mode')document.querySelectorAll('#app .mode-card').forEach(card=>{const active=card.dataset.mode===e.target.value;card.classList.toggle('is-selected',active);card.setAttribute('aria-pressed',String(active));});if(e.target.id==='reference-file'){const files=[...(e.target.files||[])];if(files.length)void importReferences(files);}if(e.target.id==='asset-file'){const f=e.target.files?.[0],id=e.target.dataset.entity;if(f)void importAssetCandidate(id,f);}if(e.target.id==='shot-image-file'){const f=e.target.files?.[0],id=e.target.dataset.shot;if(f)void importShotPreview(id,f);}if(e.target.id==='import-file'){const f=e.target.files?.[0],id=e.target.dataset.shot;if(f)void importShot(id,f);}});
$('#app').addEventListener('click',async e=>{const button=e.target.closest('[data-action]');if(!button||state.busy)return;const action=button.dataset.action,s=state.session;if(s.planStale&&!draftActions.has(action)){notice('请先根据最新歌词重新设计脚本');return;}try{
 if(action==='refs-remove'){state.draft.references=(state.draft.references??s.references??[]).filter(id=>id!==button.dataset.ref);render();$('[data-action=refs-choose]')?.focus({preventScroll:true});return;}
 if(action==='refs-upload'){return $('#reference-file').click();}
 if(action==='refs-choose'){const ids=state.draft.references??s.references??[],ok=await confirmDialog('选择视觉参考图',referenceOptions(ids,state.materials,local));if(!ok)return;state.draft.references=validateReferences([...document.querySelectorAll('input[name=blueprint-reference]:checked')].map(input=>input.value),state.materials);render();$('[data-action=refs-choose]')?.focus({preventScroll:true});return;}
 if(action==='stage-jump'){jumpStage(button.dataset.stage);return;}
 if(action==='choose-style'){if(state.cap.mvDirectorVisualStyle!==true)return;const value=styleFor(button.dataset.style).id;state.draft.visualStyle=value;document.querySelectorAll('#app .visual-style-card').forEach(card=>{const active=card.dataset.style===value;card.classList.toggle('is-selected',active);card.setAttribute('aria-pressed',String(active));});return;}
 if(action==='choose-mode'){const value=button.dataset.mode,select=$('#mode');if(!select||!['narrative','concept','lip-sync'].includes(value))return;select.value=value;state.draft.mode=value;document.querySelectorAll('#app .mode-card').forEach(card=>{const active=card.dataset.mode===value;card.classList.toggle('is-selected',active);card.setAttribute('aria-pressed',String(active));});return;}
 if(action==='prepare'){const start=Number($('#start').value),end=Number($('#end').value),mode=$('#mode').value,ratio=$('#ratio').value,idea=$('#idea').value.trim();if(mode!=='legacy'&&state.cap.mvDirectorMultimodel!==true){notice('当前 MV 服务尚未加载新模型路由，请使用原有模式');return;}if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>Number(s.source.duration)){notice('请填写歌曲范围内的起止时间');return;}if(s.plan&&!await confirmDialog('重新设计脚本','<p>将生成新的创意方案，已有成片和素材不会被删除。继续吗？</p>'))return;return await submit('prepare',{selection:{mode:'range',start,end},idea,ratio,...(state.cap.mvDirectorVisualStyle===true?{visualStyle:styleFor(state.draft.visualStyle??s.visualStyle??'auto').id}:{}),...(mode==='legacy'?{}:{productionMode:mode}),references:validateReferences(state.draft.references??s.references??[],state.materials)});}
 if(action==='lyrics'){const text=s.manualLyrics||(s.lyrics||[]).map(l=>l.text).join('\n'),duration=Number(s.source.duration)||0;const ok=await confirmDialog('编辑歌词与时间范围',`<p>每行一句，按时长均分。替换时间轴后需重做脚本。</p><label class="field">歌词<textarea id="lyrics-input" required maxlength="12000">${esc(text)}</textarea></label><label class="field">起始（秒）<input id="lyrics-start" required type="number" min="0" max="${esc(duration)}" step="0.001" value="0"></label><label class="field">覆盖时长（秒）<input id="lyrics-span" required type="number" min="0.1" max="${esc(duration)}" step="0.001" value="${esc(Math.floor(duration*1000)/1000)}"></label><p id="lyrics-range-warning" role="status" hidden></p>`);if(!ok)return;const lyrics=$('#lyrics-input').value.trim(),start=Number($('#lyrics-start').value),span=Number($('#lyrics-span').value);if(!lyrics||!Number.isFinite(start)||!Number.isFinite(span)||start<0||span<=0||start+span>duration+.001){notice('请填写歌词和歌曲范围内的有效时间');return;}state.busy=true;render();try{state.session=(await api(`/api/mv-director/${s.id}/lyrics`,{text:lyrics,start,span})).session;state.approved=false;state.job=null;await reload();notice('歌词已保存，请重新设计脚本');}finally{state.busy=false;render();}return;}
 if(action==='shot-edit')return await editSingleShot(s,button.dataset.shot);
 if(action==='revise'){const target=button.dataset.target;if(!await confirmDialog('修改画面方案','<p>描述想调整的画面</p><textarea id="revision-instruction" aria-label="修改要求" required maxlength="2000" placeholder="例如：角色换成蓝色外套"></textarea>'))return;const instruction=$('#revision-instruction').value.trim();if(!instruction){notice('请输入修改要求');return;}return await submit('revise',{target,instruction});}
 if(action==='edit-script'){if(state.cap.mvDirectorEditScript!==true){notice('当前服务尚未加载脚本编辑功能');return;}const ok=await confirmDialog('编辑分镜表',editorMarkup(s.plan));if(!ok)return;const fields=[...document.querySelectorAll('[data-edit-row]')];const shots=fields.map((row,i)=>({id:s.plan.shots[i].id,description:row.querySelector('[data-edit-field="description"]').value.trim(),sceneId:row.querySelector('[data-edit-field="sceneId"]').value,characterIds:[...row.querySelectorAll('[data-edit-character]:checked')].map(c=>c.dataset.editCharacter),musicStructure:row.querySelector('[data-edit-field="musicStructure"]').value.trim()}));if(shots.some(x=>!x.description||!x.sceneId||x.characterIds.length>2)){notice('请填写每镜画面与场景，每镜最多选择两个角色');return;}state.busy=true;render();try{state.session=(await api(`/api/mv-director/${s.id}/edit-script`,{revision:s.revision,shots})).session;state.approved=false;state.job=null;await reload();notice('分镜表已保存，受影响素材需重新确认');}finally{state.busy=false;render();}return;}
 if(action==='confirm-script'){jumpStage('assets');return;}
 if(action==='image-handoff')return await doubaoImageDialog(s,button.dataset.entity||button.dataset.shot);
 if(action==='shot-image-upload'){if(state.cap.mvDirectorShotPreviewImport!==true){notice('当前服务尚未加载关键帧导入功能');return;}if(!await confirmDialog('导入镜头关键帧','<p>请先确认角色与场景；导入新关键帧后，相关镜头视频需要重新确认或制作，原素材仍保留。</p>'))return;const input=$('#shot-image-file');input.dataset.shot=button.dataset.shot;input.click();return;}
 if(action==='asset-upload'){if(state.cap.mvDirectorAssetVersions!==true)return;const input=$('#asset-file');input.dataset.entity=button.dataset.entity;input.click();return;}
 if(action==='asset-library'){const entityId=button.dataset.entity,images=state.materials.filter(m=>m.kind==='image'&&candidateImageUrl(m.url));if(!images.length){notice('素材库还没有可用图片，可以先上传候选');return;}const ok=await confirmDialog('从素材库选择候选',`<p>选用已有图片后，相关镜头需重新确认。</p><div class="candidate-grid">${images.map((m,i)=>`<label class="candidate-option"><input type="radio" name="asset-material" value="${esc(m.id)}" ${i===0?'checked':''}><img src="${esc(candidateImageUrl(m.url))}" alt="${esc(m.name||'图片素材')}"><span>${esc(m.name||'未命名素材')}</span></label>`).join('')}</div>`);if(!ok)return;const materialId=document.querySelector('input[name=asset-material]:checked')?.value;if(!materialId){notice('请选择一张图片');return;}state.session=(await api(`/api/mv-director/${s.id}/asset-candidates`,{revision:s.revision,entity_id:entityId,material_id:materialId})).session;state.approved=false;await reload();render();notice('候选素材已选用，请确认角色和场景');return;}
 if(action==='asset-history'){const entityId=button.dataset.entity,entry=s.assetVersions?.[entityId],versions=entry?.versions||[];if(!versions.length)return;const ok=await confirmDialog('选择素材候选',`<p>选择已生成或已上传的候选；失效的历史不能用于当前方案。</p><div class="candidate-grid">${versions.map((v,i)=>{const src=candidateImageUrl(v.url);return `<label class="candidate-option"><input type="radio" name="asset-version" value="${esc(v.id)}" ${v.id===entry.selected?'checked':''} ${v.valid===false?'disabled':''}>${src?`<img src="${esc(src)}" alt="素材候选 ${i+1}">`:'<span class="candidate-missing">图片不可用</span>'}<span>版本 ${i+1}${v.id===entry.selected?' · 当前':''}${v.valid===false?' · 已失效':''}</span></label>`;}).join('')}</div>`);if(!ok)return;const version=document.querySelector('input[name=asset-version]:checked')?.value||'';if(!version){notice('没有可用的候选版本');return;}state.session=(await api(`/api/mv-director/${s.id}/asset-select`,{revision:s.revision,entity_id:entityId,version_id:version})).session;state.approved=false;await reload();render();notice('已选择候选，请重新确认该素材');return;}
 if(action==='approve-assets'){state.storyboardOpen=true;if(state.cap.mvDirectorAssetVersions===true){state.session=(await api(`/api/mv-director/${s.id}/assets-confirm`,{revision:s.revision})).session;await reload();render();notice('角色和场景已确认，可制作镜头预览');}else{state.approved=true;notice('本次页面已确认素材；服务升级后可保存确认状态');}jumpStage('storyboard');return;}
 if(action==='assets-preview'||action==='shots-preview'){if(state.cap.mvDirectorAssetVersions!==true){notice('请先加载支持分阶段素材的服务');return;}const q=await quote(action);if(!q.images){notice(action==='assets-preview'?'角色和场景已准备好':'镜头预览图已准备好');return;}const ok=await confirmDialog(action==='assets-preview'?'制作角色与场景':'制作镜头预览图',`<p>预计制作 ${esc(q.images)} 张图片，费用 ¥${esc(Number(q.total).toFixed(2))}。实际费用以服务商账单为准。本次不会生成视频。</p>`);if(ok)return await submit(action,{confirmed:true});return;}

 if(action==='preview'||action==='render'){if(action==='render'&&s.productionMode==='manual-web'){notice('请在豆包网页手动制作镜头并导入');return;}if(action==='render'&&!(state.cap.mvDirectorAssetVersions===true?[...(s.plan?.characters||[]),...(s.plan?.scenes||[])].every(i=>s.assetVersions?.[i.id]?.confirmed===true):state.approved)){notice('请先确认角色和场景素材');return;}const manualPreview=action==='preview'&&s.productionMode==='manual-web';const complete=manualPreview?null:await quote('complete');if(!manualPreview&&!complete.canComplete){notice('制作额度不足或模型未配置，方案已保留');return;}const kind=action==='preview'?'preview':'render',q=await quote(kind);const ok=await confirmDialog(kind==='preview'?'确认制作图片':'确认制作视频',`<p>本次预计 ¥${esc(Number(q.total).toFixed(2))}，${manualPreview?'这里只制作预览图，不自动生成视频。':`完成全部方案预计 ¥${esc(Number(complete.total).toFixed(2))}；`}实际费用以服务商账单为准。</p>${kind==='render'?'<label class="character-choice"><input id="export-subtitles" type="checkbox"> 添加歌词字幕</label><p class="hint">字幕使用当前歌词时间轴；如果时间未经对齐，请先人工核对。</p>':''}`);if(ok)return await submit(kind,{confirmed:true,...(kind==='render'?{subtitles:$('#export-subtitles')?.checked===true}:{})});return;}
 if(action==='relip-shot'){
  if(state.cap.mvDirectorRelip!==true){notice('单镜对口型服务尚未接入');return;}
  const shotId=button.dataset.shot;if(!s.plan?.shots?.some(shot=>shot.id===shotId)){notice('找不到这个镜头');return;}
  const q=validateRelipEstimate((await api(`/api/mv-director/${s.id}/relip-quote?${new URLSearchParams({shot_id:shotId})}`)).estimate);
  const ok=await confirmDialog('确认单镜对口型',`<p>使用当前镜头和对应歌曲片段制作新版本，原版保留；制作完成后请在镜头历史中自行选择。</p><p>参考视频 ${esc(q.inputDuration.toFixed(2))} 秒，输出视频 ${esc(q.outputDuration.toFixed(2))} 秒；预计 ¥${esc(q.estimatedCostCny.toFixed(2))}，本地剩余预留 ¥${esc(q.remainingCny.toFixed(2))}。实际费用以服务商账单为准。</p><p class="hint">生成式修改可能改变画面，口型效果请听看确认。</p>`);
  if(!ok)return;
  state.busy=true;render();try{const job=(await api(`/api/mv-director/${s.id}/relip`,{revision:s.revision,request_id:crypto.randomUUID(),shot_id:shotId,confirmed:true,confirmed_max_cost_cny:q.estimatedCostCny})).job;await monitor(job);}catch(e){state.busy=false;render();notice(e.message);}return;
 }
 if(action==='handoff'){const shot=s.plan.shots.find(x=>x.id===button.dataset.shot),preview=s.previews?.[shot.id];const details=[styleFor(s.visualStyle??'auto').description,s.plan.style,shot.description,...(shot.characterIds||[]).map(id=>entity(s.plan,id)?.description),entity(s.plan,shot.sceneId)?.description].filter(Boolean).join('。');const ok=await confirmDialog('豆包网页版手动制作',`<p>复制提示词，并下载当前镜头参考图；在豆包网页版手动上传参考图和生成视频，完成后回到桂花导入该镜头。此过程不会自动调用豆包。</p><textarea id="handoff-prompt" readonly>${esc(details)}</textarea><div class="buttons">${preview?.url?`<a class="button" download href="${esc(local(preview.url))}">下载参考图</a>`:'<span class="hint">先制作方案预览图，才能下载镜头参考图。</span>'}<a class="button" target="_blank" rel="noopener noreferrer" href="https://www.doubao.com/">打开豆包网页版</a></div><p class="hint">确认后会尝试复制以上提示词。</p>`);if(ok){try{await navigator.clipboard.writeText($('#handoff-prompt').value);notice('提示词已复制');}catch{notice('请手动选择并复制提示词');}}return;}
 if(action==='choose-import'){if(state.cap.mvDirectorImportShots!==true){notice('当前服务尚未加载视频导入功能');return;}const input=$('#import-file');input.dataset.shot=button.dataset.shot;input.click();return;}
 if(action==='import-history'){const id=button.dataset.shot,record=s.importedShots?.[id];if(!record?.versions?.length)return;const ok=await confirmDialog('选择导入历史',`<p>切换版本前，系统会重新检查镜头时长和分镜是否匹配。</p><label class="field">镜头版本<select id="import-version">${record.versions.map((v,i)=>`<option value="${esc(v.id)}" ${v.id===record.selected?'selected':''}>版本 ${i+1} · ${esc(tm(v.duration))} · ${esc(new Date(v.createdAt).toLocaleString())}</option>`).join('')}</select></label>`);if(ok){await api(`/api/mv-director/${s.id}/select-import`,{revision:s.revision,shot_id:id,version_id:$('#import-version').value});await reload();render();notice('已切换镜头版本');}return;}
 if(action==='regenerate-shot'){
  if(state.cap.mvDirectorRegenerateShot!==true||s.productionMode==='manual-web'){notice('当前模式请使用豆包手动制作并导入镜头');return;}
  const shotId=button.dataset.shot,q=(await api(`/api/mv-director/${s.id}/regenerate-quote?${new URLSearchParams({shot_id:shotId})}`)).estimate;
  if(!q?.available||!q?.canSubmit){notice(q?.reason||'当前镜头暂时无法生成，请检查服务及素材');return;}
  const price=Number(q.estimatedCostCny);if(!Number.isFinite(price)||price<=0){notice('无法确认生成费用，未提交任务');return;}
  const ok=await confirmDialog('重新生成单个镜头',`<p>仅为此镜头生成新版本，预计 ¥${esc(price.toFixed(2))}，实际费用以服务商账单为准。原视频会保留，新版本完成后可在历史中选择。</p>`);
  if(ok)return await submit('regenerate-shot',{shot_id:shotId,confirmed:true,confirmed_max_cost_cny:price});return;
 }
 if(action==='retry-shot'){const failedId=state.job?.id,shotId=button.dataset.shot;if(!failedId||state.job.status!=='failed')return;const query=new URLSearchParams({job_id:failedId,shot_id:shotId});const q=(await api(`/api/mv-director/${s.id}/shot-retry-quote?${query}`)).estimate;if(!q?.canRetry){notice('无法确认该镜头的失败状态或可用额度，未提交重试');return;}const ok=await confirmDialog('重试失败镜头',`<p>仅重新制作此镜头，预计 ¥${esc(Number(q.total).toFixed(2))}，实际费用以服务商账单为准。</p>`);if(ok)return await submit('retry-shot',{failed_job_id:failedId,shot_id:shotId,confirmed:true});return;}
 if(action==='continue-render'){const id=state.failedRenderJobId;if(!id)return;const q=await quote('render');const ok=await confirmDialog('继续原视频任务',`<p>继续制作未完成镜头并合成，预计 ¥${esc(Number(q.total).toFixed(2))}。实际费用以服务商账单为准。</p>`);if(!ok)return;state.busy=true;render();try{const job=(await api('/api/mv-director/recover',{job_id:id,confirmed:true})).job;return await monitor(job);}catch(e){state.busy=false;render();notice(e.message);}return;}
 if(action==='compose-imports'){if(state.cap.mvDirectorImportShots!==true){notice('当前服务尚未加载镜头合成功能');return;}const ok=await confirmDialog('合成已导入的镜头','<p>按分镜顺序合成已导入的镜头并配上原歌曲。尚未导入的镜头会被提示补齐。</p><label class="character-choice"><input id="export-subtitles" type="checkbox"> 添加歌词字幕</label><p class="hint">字幕使用当前歌词时间轴；如果时间未经对齐，请先人工核对。</p>');if(ok)return await submit('compose-imports',{confirmed:true,subtitles:$('#export-subtitles')?.checked===true});return;}
 }catch(err){notice(err.message);}});
for(const el of document.querySelectorAll('[data-library]'))el.href=local('/mv-workspace.html');
try{const params=new URLSearchParams(location.search);state.cap=await api('/api/capabilities');if(params.get('session'))state.session=(await api('/api/mv-director/'+params.get('session'))).session;else if(params.get('music')){const p=(await api('/api/music-import',{handoff_id:params.get('music')})).project;state.session=(await api('/api/mv-director/open',{project_id:p.id})).session;}else if(params.get('project'))state.session=(await api('/api/mv-director/open',{project_id:params.get('project')})).session;if(state.session){state.materials=(await api('/api/materials')).materials||[];history.replaceState(null,'',local('/mv-workspace.html')+'?session='+encodeURIComponent(state.session.id));render();if(state.session.activeJob||state.session.lastJob){state.job=(await api('/api/mv-director/jobs/'+(state.session.activeJob||state.session.lastJob))).job;state.busy=!terminal.has(state.job.status);await monitor(state.job);}}else renderLibrary((await api('/api/mv-director')).sessions||[]);}catch(e){$('#app').innerHTML=`<div class="workspace"><section class="card"><h1>暂时无法打开 MV 工程</h1><p class="error">${esc(e.message)}</p><a class="button" href="${esc(local('/director.html'))}">返回 MV 工作台</a></section></div>`;}

if(!state.session||!$('#app .mv-edit'))window.dispatchEvent(new Event('osmanthus:mv-context'));

// Mirror the visible editor section in both the rail and the compact stepper.
function jumpStage(id){
  const target=document.getElementById(id);
  if(!target)return;
  if(id==='assets'||id==='storyboard'){
    state[id+'Open']=true;
    const details=target.querySelector('details');
    if(details)details.open=true;
  }
  const heading=target.querySelector('summary,h1,h2')||target;
  if(!heading.matches('summary'))heading.tabIndex=-1;
  heading.focus({preventScroll:true});
  target.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth',block:'start'});
}
function showActiveStage() {
  if (stageFrame) return;
  stageFrame = requestAnimationFrame(() => {
    stageFrame = 0;
    const controls = Array.from(document.querySelectorAll('.stage-nav [data-stage]'));
    const visible = controls.filter(control => !control.disabled && document.getElementById(control.dataset.stage));
    const current = visible.filter(control => document.getElementById(control.dataset.stage).getBoundingClientRect().top <= innerHeight * .36).at(-1) || visible[0];
    for (const control of controls) {
      if (control === current) control.setAttribute('aria-current', 'step');
      else control.removeAttribute('aria-current');
    }
  });
}
window.addEventListener('scroll',showActiveStage,{passive:true});
window.addEventListener('resize',showActiveStage);
showActiveStage();
