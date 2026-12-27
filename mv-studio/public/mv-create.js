import {icon} from './icons.js';
import {workspaceLocal} from './mv-workspace-core.js';
import {mountMvRange} from './mv-range.js';
import {selectedAudioPath,checkedSelection,newMvProject} from './mv-create-domain.js';

const root=document.querySelector('#entry-app'),message=document.querySelector('#entry-message');
const musicHome=location.pathname.startsWith('/mv/')?'/studio':'http://127.0.0.1:8603/studio';
const local=p=>workspaceLocal(location.pathname,p),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state={tab:'upload',step:1,projects:[],source:null,title:'',lyrics:'',initialLyrics:'',timedLyrics:[],start:0,end:0,busy:false,createdId:null};
let range=null;
const time=v=>{v=Math.max(0,Number(v)||0);return `${Math.floor(v/60)}:${Math.floor(v%60).toString().padStart(2,'0')}`;};
function notice(v){message.textContent=v;message.hidden=false;clearTimeout(notice.timer);notice.timer=setTimeout(()=>message.hidden=true,6000);}
async function json(path,body){const r=await fetch(local(path),body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||'操作未完成');return data;}
function setSource(source,title,lyrics='',timed=[]){if(!selectedAudioPath(source))throw Error('该工程没有可用的音乐，请选择其他作品或上传音频');state.source={...source};state.title=title||source.name||'未命名歌曲';state.timedLyrics=Array.isArray(timed)?timed:[];state.lyrics=lyrics||state.timedLyrics.map(x=>x.text).filter(Boolean).join('\n');state.initialLyrics=state.lyrics;state.start=0;state.end=Math.min(15,Number(source.duration));state.createdId=null;state.step=2;render();}
function render(){range?.dispose();range=null;root.innerHTML=`<div class="entry"><section class="entry-card"><div class="entry-head"><h1>${state.step===1?'选择一段音乐':'选择 MV 片段'}</h1></div>${state.step===1?`<p class="entry-sub">上传音频或沿用工程中的音乐，再选择要拍的片段。</p><div class="entry-tabs" role="tablist"><button role="tab" aria-selected="${state.tab==='upload'}" data-entry="upload-tab">上传音乐</button><button role="tab" aria-selected="${state.tab==='projects'}" data-entry="projects-tab">从工程选择</button></div>${state.tab==='upload'?`<label class="entry-upload" tabindex="0" role="button" aria-label="上传音乐"><span class="entry-icon">${icon('upload')}</span><strong>拖入音乐，或<span>选择文件</span></strong><span class="entry-help">支持 MP3、WAV、M4A、AAC、FLAC、OGG 和 OPUS，最大 80 MB</span><input id="entry-file" type="file" hidden accept=".mp3,.wav,.m4a,.aac,.flac,.ogg,.opus"></label><p class="entry-help">上传后不会自动生成 MV。也可以<a href="${esc(musicHome)}">前往桂花音乐</a>，从作品库带入歌曲。</p>`:`<div class="entry-projects">${state.projects.length?state.projects.map(p=>`<button data-entry="project" data-id="${esc(p.id)}"><strong>${esc(p.title||'未命名作品')}</strong><span>${esc(p.musicTitle||'选择此作品的音乐')}</span></button>`).join(''):'<p class="entry-help">还没有 MV 工程，请先上传音乐。</p>'}</div>`}`:`<p class="entry-sub">试听并调整时间范围。选定后仍可在创意蓝图中修改。</p><div class="entry-audio"><strong>${esc(state.title)}</strong><small>歌曲总长 ${time(state.source.duration)}</small><audio controls preload="metadata" src="${esc(local(selectedAudioPath(state.source)))}"></audio></div><p class="entry-label">片段时长</p><div class="entry-durations">${[15,30,60].map(n=>`<button type="button" data-entry="duration" data-seconds="${n}" ${state.source.duration<n?'disabled':''} class="${Math.abs((state.end-state.start)-n)<.01?'active':''}">${n} 秒</button>`).join('')}</div><div class="entry-range-fields"><label>开始时间（秒）<input id="entry-start" type="number" min="0" step="0.1" max="${esc(state.source.duration)}" value="${esc(state.start)}"></label><label>结束时间（秒）<input id="entry-end" type="number" min="0" step="0.1" max="${esc(state.source.duration)}" value="${esc(state.end)}"></label></div><div id="entry-range"></div><p class="entry-help">支持 3 秒至 3 分钟；点击“试听选中片段”可试听选区，上方播放器可播放整首歌。</p><label class="entry-label">歌词（可选）<textarea id="entry-lyrics" maxlength="12000" placeholder="粘贴歌词，或稍后在画布内填写">${esc(state.lyrics)}</textarea></label><p class="entry-help">纯文字歌词不会自动对齐歌声；如修改已有歌词，需要稍后核对时间。</p><div class="entry-actions"><button data-entry="back">上一步</button><button class="primary" data-entry="create" ${state.busy?'disabled':''}>${state.busy?'正在创建…':'下一步，进入创意蓝图'}</button></div>`}</section></div>`;
 if(state.step===2){const audio=root.querySelector('audio');range=mountMvRange({host:root.querySelector('#entry-range'),audio,startInput:root.querySelector('#entry-start'),endInput:root.querySelector('#entry-end'),duration:Number(state.source.duration),disabled:state.busy});}
}
root.addEventListener('input',e=>{if(e.target.id==='entry-start')state.start=Number(e.target.value);if(e.target.id==='entry-end')state.end=Number(e.target.value);if(e.target.id==='entry-lyrics')state.lyrics=e.target.value;if(['entry-start','entry-end','entry-lyrics'].includes(e.target.id))state.createdId=null;});
root.addEventListener('keydown',e=>{
 const tab=e.target.closest('[role=tab]');
 if(tab&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
  e.preventDefault();
  const tabs=Array.from(root.querySelectorAll('[role=tab]'));
  const next=e.key==='Home'?tabs[0]:e.key==='End'?tabs.at(-1):tabs.find(el=>el!==tab);
  next?.click();
 }else if(e.target.matches('.entry-upload')&&['Enter',' '].includes(e.key)){
  e.preventDefault();
  if(!state.busy)root.querySelector('#entry-file')?.click();
 }
});
root.addEventListener('change',e=>{if(e.target.id==='entry-file')upload(e.target.files?.[0]);});
root.addEventListener('dragover',e=>{
 const zone=e.target.closest('.entry-upload');
 if(zone){e.preventDefault();zone.classList.add('dragging');}
});
root.addEventListener('dragleave',e=>{
 const zone=e.target.closest('.entry-upload');
 if(zone&&!zone.contains(e.relatedTarget))zone.classList.remove('dragging');
});
root.addEventListener('drop',e=>{
 const zone=e.target.closest('.entry-upload');if(!zone)return;
 e.preventDefault();zone.classList.remove('dragging');
 const files=e.dataTransfer.files;
 if(files.length!==1||!/[.](mp3|wav|m4a|aac|flac|ogg|opus)$/i.test(files[0].name)){notice('请拖入一个受支持的音频文件');return;}
 upload(files[0]);
});
async function upload(file){
 if(!file||state.busy)return;
 const input=root.querySelector('#entry-file');
 if(file.size>80e6){notice('文件超过 80 MB，请选择较小的音频');input.value='';return;}
 state.busy=true;
 input.disabled=true;root.setAttribute('aria-busy','true');
 root.querySelector('.entry-upload strong').textContent='正在上传音乐…';
 try{const r=await fetch(local('/api/upload'),{method:'POST',headers:{'x-filename':encodeURIComponent(file.name)},body:file}),data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||'音频上传失败');setSource(data.source,file.name.replace(/\.[^.]+$/,''));}catch(err){notice(err.message);}finally{state.busy=false;root.removeAttribute('aria-busy');render();}}
root.addEventListener('click',async e=>{const btn=e.target.closest('[data-entry]');if(!btn||state.busy)return;try{const action=btn.dataset.entry;
 if(action==='upload-tab'||action==='projects-tab'){state.tab=action==='upload-tab'?'upload':'projects';render();root.querySelector('[aria-selected=true]')?.focus();return;}
 if(action==='project'){state.busy=true;try{const {project}=await json('/api/canvas-projects/'+btn.dataset.id);setSource(project.source,project.title,project.manualLyrics||'',project.lyrics||[]);}finally{state.busy=false;render();}return;}
 if(action==='back'){state.step=1;render();return;}
 if(action==='duration'){const seconds=Number(btn.dataset.seconds);state.end=Math.min(Number(state.source.duration),state.start+seconds);state.start=Math.max(0,state.end-seconds);state.createdId=null;render();return;}
 if(action==='create'){const start=root.querySelector('#entry-start').value,end=root.querySelector('#entry-end').value;checkedSelection(start,end,state.source.duration);state.lyrics=root.querySelector('#entry-lyrics').value;state.busy=true;render();try{if(!state.createdId){const project=newMvProject({source:state.source,start,end,title:state.title,lyrics:state.lyrics,timedLyrics:state.lyrics===state.initialLyrics?state.timedLyrics:[]},crypto.randomUUID());const saved=await json('/api/canvas-projects',{project});state.createdId=saved.project.id;}location.assign(local('/mv-workspace.html')+'?project='+encodeURIComponent(state.createdId));}finally{state.busy=false;}}
 }catch(err){notice(err.message);state.busy=false;render();}});
try{const data=await json('/api/canvas-projects');state.projects=Array.isArray(data.projects)?data.projects:[];}catch{notice('作品列表暂不可用，仍可上传音乐');}render();
