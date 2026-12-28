'use strict';
(() => {
const $=id=>document.getElementById(id), all=q=>Array.from(document.querySelectorAll(q));
const audio=$('audio'), wave=$('wave'), ctx=wave.getContext('2d');
const tags=['未分段','前奏','主歌','预副歌','副歌','间奏','桥段','尾奏'];
const apiRoot='/api/refine', enc=encodeURIComponent;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const round=n=>Math.round(n*10000)/10000, pad=n=>String(n).padStart(2,'0');
const clock=n=>Math.floor(n/60)+':'+pad(Math.floor(n%60));
const precise=n=>clock(n)+'.'+Math.floor(n*10+1e-6)%10;
const rangeText=(a,b)=>precise(a)+' – '+precise(b);
const includes=(row,a,b)=>row.start<b&&row.end>a;
const unique=()=>crypto.randomUUID();
let state,rows=[],peaks=[],dirty=false,locked=false,selection=[0,0],anchor=-1,heard,stopAt,drag;
let ops=0,playingLine=-1,chosen=new Set(),sessions=[],recommendations=[],tapRows=[],marks=[],toastTimer,pollTimer;
let pinId=null;
const removed=[];
function clearRemoved(){
  removed.length=0;
  $('restoreLine').hidden=true;
}
$('restoreLine').onclick=()=>{
  const old=removed.pop();
  if(!old)return;
  rows.splice(old.index,0,old.line);
  anchor=-1;setDirty(old.dirty);renderRows();
  $('restoreLine').hidden=!removed.length;
  $('lines').children[old.index]?.querySelector('[data-line]')?.focus();
};
function say(message,error=false,delay=4200){
  clearTimeout(toastTimer);
  $('toast').hidden=!message;
  $('toast').textContent=message;
  $('toast').classList.toggle('error',error);
  if(delay)toastTimer=setTimeout(()=>$('toast').hidden=true,delay);
}
function problem(e){
  if($('lyricsDialog').open)$('dialogError').textContent=e.message;
  else say(e.message||'操作未完成，请重试',true,7000);
}
async function busy(fn,label=''){
  if(locked)return;
  locked=true;
  const origin=document.activeElement;
  document.body.classList.add('pending');
  const controls=[$('workspace'),$('empty'),document.querySelector('header')];
  for(const el of controls)el.inert=true;
  if(label)say(label,false,0);
  try{await fn();if(label&&$('toast').textContent===label)say('');}
  catch(e){problem(e);}
  finally{
    locked=false;
    for(const el of controls)el.inert=false;
    document.body.classList.remove('pending');
    if(document.activeElement===document.body&&origin?.isConnected)origin.focus({preventScroll:true});
  }
}
async function api(path,data,headers={}){
  const config=data===undefined?{}:{method:'POST',headers:{'X-Osmanthus-Edit':'1',...headers},
    body:data instanceof Blob?data:JSON.stringify(data)};
  const response=await fetch(apiRoot+path,config);
  const result=await response.json().catch(()=>({error:'服务未能返回结果，请检查本机工作台'}));
  if(!response.ok||result.error)throw new Error(result.error||'操作未完成');
  return result;
}
const route=suffix=>'/'+state.id+'/'+suffix;
const fileUrl=(type,name)=>apiRoot+route(type+'/'+enc(name));
const post=(action,params={})=>api(route(action),{revision:state.revision,...params});
const titleOf=id=>id==='original'?'原版':state.versions.find(v=>v.id===id)?.label||'候选';
function clean(){if(dirty)throw new Error('请先保存时间轴，再进行这项操作。');}
const ask=window.confirmMusicAction;
function canLeave(){return !dirty||ask({title:'放弃时间轴改动？',message:'当前修改尚未保存，切换歌曲后将丢失。',accept:'放弃改动',cancel:'继续编辑',danger:true});}
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
function setDirty(value){
  if(!value)clearRemoved();
  dirty=value;
  $('saveState').textContent=dirty?'有未保存的修改':'已保存在本机';
  $('save').disabled=!dirty;
  $('count').textContent=rows.length+' 句';
}
async function library(){
  const [local,generated]=await Promise.all([api(''),fetch('/api/generation/jobs').then(r=>r.json()).catch(()=>({}))]);
  const ready=(generated.jobs||[]).filter(j=>j.download_ready||j.project_ready);
  const option=(item,origin=false)=>`<option value="${origin?'song:':''}${esc(item.id)}">${esc(item.title)}${item.duration?' · '+clock(item.duration):''}</option>`;
  $('library').innerHTML='<option value="">选择歌曲</option>'+
    (local.songs.length?'<optgroup label="最近精修">'+local.songs.map(x=>option(x)).join('')+'</optgroup>':'')+
    (ready.length?'<optgroup label="我的歌曲">'+ready.map(x=>option(x,true)).join('')+'</optgroup>':'');
  $('library').value=state?.id||'';
  $('recent').innerHTML=local.songs.slice(0,4).map(item=>`<button data-open="${esc(item.id)}">${esc(item.title)}<span>${clock(item.duration)}</span></button>`).join('');
}
async function open(id){
  if(!id||!(await canLeave())){$('library').value=state?.id||'';return;}
  const result=id.startsWith('song:')?await api('/open',{origin:id.slice(5)}):await api('/'+enc(id));
  await init(result);
}
async function init(result){
  audio.pause();clearTimeout(pollTimer);
  state=result;rows=structuredClone(state.lines);sessions=[];recommendations=[];anchor=-1;
  chosen=new Set(state.media.map(m=>m.id));
  pinId=null;
  $('empty').hidden=true;$('workspace').hidden=false;stopAt=null;
  $('song').textContent=state.title;document.title=state.title+' · 桂花精修';
  $('total').textContent='/ '+precise(state.duration);
  $('end').max=$('start').max=state.duration;
  $('speed').value='';$('speed').placeholder='自动';$('suggestions').replaceChildren();
  $('sessions').replaceChildren();
  history.replaceState(null,'','/refine?id='+enc(state.id));
  selection=[0,Math.min(15,state.duration)];$('parts').scrollLeft=0;
  setDirty(false);renderRows();select(...selection);setAudio(state.active,0,false);
  renderVersions();renderAssets();renderJobs();tab('takes');await library();
}
async function importSong(file){
  if(!file||!(await canLeave()))return;
  checkSize(file,150);
  await init(await api('/import',file,{'X-File-Name':enc(file.name)}));
}
function checkSize(file,max){
  if(!file.size||file.size>max*1048576)throw new Error('请选择有效文件，最大 '+max+' MB');
}
$('library').onchange=e=>busy(()=>open(e.target.value),'正在打开歌曲…');
$('workshop').onclick=()=>busy(async()=>{
  clean();
  if(heard!==state.active)throw new Error('请先切回当前版本，或使用正在试听的版本。');
  location.assign('/workshop?'+new URLSearchParams({id:state.id,start:selection[0],end:selection[1]}));
});
$('recent').onclick=e=>{const el=e.target.closest('[data-open]');if(el)busy(()=>open(el.dataset.open));};
$('audioFile').onchange=e=>{const f=e.target.files[0];e.target.value='';busy(()=>importSong(f),'正在读取音频…');};
all('[data-pick]').forEach(el=>el.onclick=()=>$(el.dataset.pick).click());
all('[data-close]').forEach(el=>el.onclick=()=>el.closest('dialog').close());
window.addEventListener('dragover',e=>{e.preventDefault();if(!state)document.body.classList.add('drag');});
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('drag');});
window.addEventListener('drop',e=>{
  e.preventDefault();document.body.classList.remove('drag');const f=e.dataTransfer.files[0];
  if(f&&!document.querySelector('dialog[open]'))busy(()=>importSong(f),'正在读取音频…');
});

function setAudio(id,at,resume){
  const seq=++ops;
  audio.pause();heard=id;peaks=[];draw();
  audio.src=fileUrl('audio',id);
  audio.currentTime=Math.min(state.duration,at);
  if(resume)audio.play().catch(problem);
  $('version').textContent=titleOf(id)+(id!==state.active?' · 试听中':'');
  api(route('peaks/'+enc(id))).then(d=>{if(seq===ops){peaks=d.peaks;draw();}}).catch(problem);
  tick();
}
function draw(){
  if(!state||!wave.clientWidth)return;
  const w=wave.clientWidth,h=wave.clientHeight,d=window.devicePixelRatio||1;
  wave.width=Math.round(w*d);wave.height=Math.round(h*d);ctx.scale(d,d);
  const a=w*selection[0]/state.duration,b=w*selection[1]/state.duration;
  const accent=getComputedStyle(wave).getPropertyValue('--rt-spot').trim()||'#d4ff59';
  ctx.fillStyle=accent+'1c';ctx.fillRect(a,0,b-a,h);
  const n=Math.floor(w/3),max=Math.max(.01,...peaks);
  for(let x=0;x<n;x++){
    const lo=Math.floor(x*peaks.length/n),hi=Math.ceil((x+1)*peaks.length/n);
    const amplitude=peaks.length?Math.max(0,...peaks.slice(lo,hi))/max:0;
    const size=Math.max(2,Math.pow(amplitude,.78)*(h-12));
    ctx.fillStyle=x*3>=a&&x*3<=b?accent:'#62738f';ctx.fillRect(x*3,(h-size)/2,2,size);
  }
  ctx.fillStyle=accent;
  for(const x of [a,Math.min(b,w-1.5)]){ctx.fillRect(x,0,1.5,h);ctx.fillRect(x-2.5,h/2-9,6.5,18);}
  const count=Math.max(1,Math.min(Math.floor(state.duration),w<500?4:8));
  $('ticks').innerHTML=Array.from({length:count+1},(_,i)=>'<span>'+clock(state.duration*i/count)+'</span>').join('');
}
new ResizeObserver(draw).observe(wave);
function select(a,b,update=true){
  a=round(Math.max(0,a));b=round(Math.min(state.duration,b));
  if(!Number.isFinite(a+b)||a>=b){[$('start').value,$('end').value]=selection;return false;}
  selection=[a,b];$('start').value=a;$('end').value=b;
  updatePinNote();markSection();
  all('#suggestions [data-choice]').forEach(btn=>{
    const range=recommendations[Number(btn.dataset.choice)]?.range;
    btn.setAttribute('aria-pressed',String(!!range&&round(range[0])===a&&round(range[1])===b));
  });
  $('length').textContent=round(b-a)+' 秒';
  all('#lines .lyric').forEach((el,i)=>el.classList.toggle('sel',includes(rows[i],a,b)));
  if(update)$('words').value=rows.filter(r=>includes(r,a,b)).map(r=>r.text).join('\n');
  $('local').disabled=b-a>120||b-a<.1-1e-7;
  $('paid').disabled=!state.capabilities.mureka||b-a<3||b-a>120;
  $('eligibility').textContent=($('local').disabled?'请圈选 0.1 至 120 秒。':'导入等长的 WAV 或 MP3 混音片段，最多 30 MB。')+
    (!state.capabilities.mureka?'云端重唱未启用。'+(state.capabilities.reason||''):b-a<3?'重唱至少需要 3 秒。':'Mureka '+state.capabilities.region_label+'已提交 '+state.capabilities.used+' / '+state.capabilities.limit+' 次。建议选择 10 至 30 秒。');
  draw();return true;
}
for(const id of ['start','end'])$(id).onchange=()=>{
  if(!select($('start').valueAsNumber,$('end').valueAsNumber))say('起点须早于终点，且在歌曲范围内。',true);
};
function timeAt(e){const rect=wave.getBoundingClientRect();return round(Math.min(1,Math.max(0,(e.clientX-rect.left)/rect.width))*state.duration);}
wave.onpointerdown=e=>{
  if(e.button!==0)return;
  wave.setPointerCapture(e.pointerId);
  const t=timeAt(e),pad=8*state.duration/wave.clientWidth,[a,b]=selection;
  drag={start:t,x:e.clientX,fixed:Math.abs(t-a)<pad?b:Math.abs(t-b)<pad?a:t};
};
wave.onpointermove=e=>{
  if(!drag||Math.abs(e.clientX-drag.x)<3)return;
  drag.moved=true;const t=timeAt(e);select(Math.min(t,drag.fixed),Math.max(t,drag.fixed),false);
};
wave.onpointerup=e=>{
  if(!drag)return;
  if(!drag.moved){stopAt=null;audio.currentTime=timeAt(e);}else select(...selection);
  drag=null;
};
wave.onpointercancel=()=>{drag=null;select(...selection);};
wave.onkeydown=e=>{
  if(!state||locked||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();
  const next=e.key==='Home'?0:e.key==='End'?state.duration:audio.currentTime+(e.key==='ArrowLeft'?-1:1);
  audio.currentTime=Math.max(0,Math.min(state.duration,next));
};
function tick(){
  if(!state)return;
  if(stopAt!=null&&audio.currentTime>=stopAt){audio.pause();audio.currentTime=stopAt;stopAt=null;}
  $('needle').style.left=(100*Math.min(audio.currentTime/state.duration,1))+'%';
  $('clock').textContent=precise(audio.currentTime);
  const i=rows.findIndex(r=>r.start<=audio.currentTime&&r.end>audio.currentTime);
  if(i!==playingLine){
    $('lines').children[playingLine]?.classList.remove('now');
    $('lines').children[i]?.classList.add('now');playingLine=i;
  }
}
let frame;
function loop(){tick();if(!audio.paused)frame=requestAnimationFrame(loop);}
audio.onplay=()=>{cancelAnimationFrame(frame);loop();$('play').querySelector('path').setAttribute('d','M7 5h3v14H7zM15 5h3v14h-3z');$('play').setAttribute('aria-label','暂停');};
audio.onpause=()=>{cancelAnimationFrame(frame);$('play').querySelector('path').setAttribute('d','M7 4v16l13-8Z');$('play').setAttribute('aria-label','播放');};
audio.onseeked=tick;audio.onended=()=>{stopAt=null;tick();};
audio.onerror=()=>say('无法播放这个版本，请检查音频是否还在本机。',true);
function toggle(){stopAt=null;if(audio.paused)audio.play().catch(problem);else audio.pause();}
function listen(pad=0){stopAt=Math.min(state.duration,selection[1]+pad);audio.currentTime=Math.max(0,selection[0]-pad);audio.play().catch(problem);}
$('play').onclick=toggle;$('audition').onclick=()=>listen();$('context').onclick=()=>listen(2);
document.addEventListener('keydown',e=>{
  if(!state||locked||e.defaultPrevented||e.isComposing||e.target.closest('button, input, select, textarea, a, video'))return;
  if(e.repeat&&['Space','Enter'].includes(e.code)){e.preventDefault();return;}
  if($('lyricsDialog').open&&!$('tap').hidden&&e.key==='Enter'){e.preventDefault();mark();return;}
  if(!document.querySelector('dialog[open]')&&e.code==='Space'){e.preventDefault();toggle();}
});


function sections(){
  const parts=[],count={};
  for(const r of rows){
    const last=parts.at(-1);
    if(last&&last.section===r.section&&last.end>=r.start-2){last.end=r.end;continue;}
    count[r.section]=(count[r.section]||0)+1;
    parts.push({...r,num:count[r.section]});
  }
  const valid=parts.filter(p=>Number.isFinite(p.end+p.start)&&p.end>p.start);
  const scroll=$('parts').scrollLeft;
  $('parts').innerHTML=valid.map(p=>{
    const name=p.section+(count[p.section]>1?' '+p.num:'');
    const label=esc(name)+'　'+rangeText(p.start,p.end);
    return `<button type="button" data-from="${p.start}" data-to="${p.end}" title="${label}" aria-label="${label}" class="${p.section==='副歌'?'chorus':''}">${esc(name)}</button>`;
  }).join('');
  $('parts').scrollLeft=scroll;
  $('partRail').innerHTML=valid.map(p=>
    `<i class="${p.section==='副歌'?'chorus':''}" style="left:${100*p.start/state.duration}%;width:${100*(p.end-p.start)/state.duration}%"></i>`
  ).join('');
  markSection();
}
function markSection(){
  const [start,end]=selection, rail=$('partRail').children;
  all('#parts button').forEach((part,i)=>{
    const active=round(+part.dataset.from)===start&&round(+part.dataset.to)===end;
    if(part.getAttribute('aria-pressed')===String(active))return;
    part.setAttribute('aria-pressed',String(active));
    rail[i].classList.toggle('selected',active);
  });
}
function renderRows(){
  const scroll=$('lines').scrollTop;
  $('lyricEmpty').hidden=!!rows.length;$('lineHeader').hidden=!rows.length;
  $('shift').disabled=$('lrc').disabled=$('suggest').disabled=!rows.length;
  $('timingNote').hidden=true;
  $('timingNote').textContent='';
  $('lines').innerHTML=rows.map((r,i)=>`<div class="lyric" data-i="${i}">
    <button type="button" data-line="${i}" aria-label="选择并定位到第 ${i+1} 句" title="定位到第 ${i+1} 句，按住 Shift 连选">${pad(i+1)}</button>
    <input data-field="start" type="number" min="0" step=".01" value="${r.start}" aria-label="第 ${i+1} 句起点">
    <input data-field="end" type="number" min="0" step=".01" value="${r.end}" aria-label="第 ${i+1} 句终点">
    <select data-field="section" aria-label="第 ${i+1} 句段落">${tags.map(t=>'<option'+(r.section===t?' selected':'')+'>'+t+'</option>').join('')}</select>
    <input data-field="text" value="${esc(r.text)}" maxlength="300" aria-label="第 ${i+1} 句歌词" placeholder="输入歌词">
    <button type="button" data-remove="${i}" aria-label="移除第 ${i+1} 句" title="移除"><svg class="tool-icon" aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg></button></div>`).join('');
  $('lines').scrollTop=scroll;
  $('count').textContent=rows.length+' 句';playingLine=-1;sections();tick();select(...selection);
}
function seek(a,b){
  if(!select(a,b))return;
  stopAt=null;audio.currentTime=a;
  const list=$('lines'), selected=list.querySelectorAll('.lyric.sel');
  if(!selected.length)return;
  const box=list.getBoundingClientRect();
  const first=selected[0].getBoundingClientRect().top;
  const last=selected[selected.length-1].getBoundingClientRect().bottom;
  if(first<box.top||last>box.bottom){
    const margin=Math.max(0,(box.height-(last-first))/2);
    list.scrollTop+=first-box.top-margin;
  }
}
$('parts').onclick=e=>{
  const part=e.target.closest('button[data-from]');
  if(!part)return;
  seek(+part.dataset.from,+part.dataset.to);
  part.scrollIntoView({block:'nearest',inline:'nearest'});
};
$('parts').onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  const items=all('#parts button'),i=items.indexOf(e.target);
  if(i===-1)return;
  e.preventDefault();
  const next=e.key==='Home'?0:e.key==='End'?items.length-1:i+(e.key==='ArrowLeft'?-1:1);
  items[next]?.focus();
};
$('lines').onclick=e=>{
  const el=e.target.closest('button');
  if(!el)return;
  if(el.hasAttribute('data-remove')){
    const index=+el.dataset.remove;
    removed.push({index,line:rows[index],dirty});
    $('restoreLine').hidden=false;
    rows.splice(index,1);anchor=-1;setDirty(true);renderRows();
    ($('lines').children[Math.min(index,rows.length-1)]?.querySelector('[data-line]')||$('add')).focus();
    return;
  }
  if(el.hasAttribute('data-line')){
    const i=+el.dataset.line;if(!e.shiftKey||anchor<0)anchor=i;
    seek(rows[Math.min(i,anchor)].start,rows[Math.max(i,anchor)].end);
  }
};
$('lines').oninput=e=>{
  const el=e.target,k=el.dataset.field;if(!k)return;
  const i=+el.closest('.lyric').dataset.i;
  clearRemoved();
  rows[i][k]=el.type==='number'?el.valueAsNumber:el.value;
  setDirty(true);if(k!=='text')sections();
  if(el.type==='number'){
    $('timingNote').hidden=false;
    $('timingNote').textContent='已改动第 '+(i+1)+' 句的时间。请检查后续字幕和对应口型，需要一起移动时可用「平移后续」。';
  }
};
$('lines').onchange=()=>select(...selection);
let shiftFrom=0;
$('shift').onclick=()=>{
  shiftFrom=rows.findIndex(r=>r.end>selection[0]);
  if(shiftFrom<0)return say('选区及其后没有歌词，请先选择一句。',true);
  $('shiftCount').textContent='从第 '+(shiftFrom+1)+' 句开始，共 '+(rows.length-shiftFrom)+' 句。';
  $('shiftError').textContent='';$('shiftDialog').showModal();$('offset').select();
};
$('offset').onkeydown=e=>{
  if(e.key==='Enter'&&!e.isComposing){e.preventDefault();if(!e.repeat)$('applyShift').click();}
};
$('applyShift').onclick=()=>{
  const n=$('offset').valueAsNumber;
  if(!Number.isFinite(n)||!n){$('shiftError').textContent='请填入有效的偏移秒数。';return;}
  const next=rows.map((r,i)=>i<shiftFrom?r:{...r,start:round(r.start+n),end:Math.min(round(r.end+n),state.duration)});
  if(next.some((r,i)=>r.start<0||r.start>=r.end||(i&&next[i-1].end>r.start))){
    $('shiftError').textContent='移动后会重叠或超出歌曲范围，请减小偏移。';return;
  }
  clearRemoved();rows=next;setDirty(true);renderRows();seek(rows[shiftFrom].start,rows[shiftFrom].end);$('shiftDialog').close();
};
$('add').onclick=()=>{
  const start=Math.max(0,round(audio.currentTime)),next=rows.find(r=>r.start>start);
  const end=Math.min(start+3,next?.start??state.duration);
  if(start>=end||rows.some(r=>includes(r,start,end)))return say('播放头下已有歌词，请先在波形上点选一处空白。',true);
  const idx=next?rows.indexOf(next):rows.length;
  clearRemoved();rows.splice(idx,0,{start,end:round(end),section:'未分段',text:''});anchor=-1;setDirty(true);renderRows();
  $('lines').children[idx].querySelector('[data-field=text]').focus();
};
async function useRows(newRows){
  if(rows.length&&!(await ask({title:'替换当前时间轴？',message:'将载入新歌词，保存后生效。',accept:'替换歌词',danger:true})))return false;
  clearRemoved();rows=newRows;anchor=-1;setDirty(true);renderRows();return true;
}
$('save').onclick=()=>busy(async()=>{
  state=await post('save',{lines:rows});rows=structuredClone(state.lines);setDirty(false);renderRows();
  $('suggestions').replaceChildren();if(!$('director').hidden)await loadMV();
  say('已保存歌词与段落，短片将使用这条时间轴。');
});
$('suggest').onclick=()=>busy(async()=>{
  const result=await post('parse',{lines:rows});
  const n=result.lines.filter((v,i)=>v.section!==rows[i].section).length;
  if(n){clearRemoved();rows=result.lines;setDirty(true);renderRows();}
  say(n?'根据重复歌词标注了 '+n+' 句，请核对后保存。':'没有足够的重复歌词可供判断，原来的段落已保留。');
});
$('lrc').onclick=()=>{
  if(dirty)return say('下载前请先保存时间轴。',true);
  const stamp=t=>{const ms=Math.round(t*1000);return '['+pad(Math.floor(ms/60000))+':'+pad(Math.floor(ms/1000)%60)+'.'+String(ms%1000).padStart(3,'0')+']';};
  const lines=[];
  rows.forEach((r,i)=>{
    if(!i||rows[i-1].section!==r.section)lines.push('['+r.section+']');
    lines.push(stamp(r.start)+r.text);
    if(!rows[i+1]||rows[i+1].start>r.end)lines.push(stamp(r.end));
  });
  const a=document.createElement('a');a.download=state.title+'.lrc';
  a.href=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
};
$('importLyrics').onclick=$('paste').onclick=()=>{
  audio.pause();$('source').value=state.original_text||'';$('tap').hidden=true;$('dialogError').textContent='';
  $('lyricsDialog').showModal();$('source').focus();
};
$('textFile').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;
  try{checkSize(f,1);$('source').value=await f.text();$('tap').hidden=true;}catch(err){problem(err);}
};
$('source').oninput=()=>{$('tap').hidden=true;};
$('lyricsDialog').onclose=()=>{audio.pause();};
$('parse').onclick=()=>busy(async()=>{
  const text=$('source').value.trim();$('dialogError').textContent='';
  if(!text)throw new Error('请先填入歌词。');
  const parsed=await post('parse',{text});
  if(parsed.lines.length){
    if(await useRows(parsed.lines))$('lyricsDialog').close();
    return;
  }
  let section='未分段';tapRows=[];marks=[];
  for(const raw of text.split(/\r?\n/)){
    const t=raw.trim();if(!t)continue;
    if(/^\[.*\]$/.test(t)){
      const name=t.slice(1,-1).replace(/[\s\d_-]/g,'').toLowerCase();
      section=tags.includes(name)?name:({verse:'主歌',chorus:'副歌',bridge:'桥段',prechorus:'预副歌',intro:'前奏',outro:'尾奏',instrumental:'间奏'})[name]||'未分段';
    }else tapRows.push({text:t,section});
  }
  if(!tapRows.length||tapRows.length>400)throw new Error('请输入 1 至 400 行歌词。');
  $('tap').hidden=false;audio.currentTime=0;stopAt=null;cue();$('mark').focus();
});
function cue(){
  const n=marks.length;
  $('cue').textContent=precise(audio.currentTime)+'　'+(n<tapRows.length?(n+1)+' / '+tapRows.length+'　'+tapRows[n].text:'最后一句唱完时标记结束');
  $('mark').textContent=n<tapRows.length?'标记句首':'标记结束';
  $('undo').disabled=!marks.length;
}
async function mark(){
  const now=round(Math.min(state.duration,audio.currentTime));
  if(marks.length&&now<=marks.at(-1)){$('dialogError').textContent='请在下一个时间点标记。';return;}
  $('dialogError').textContent='';
  if(marks.length===tapRows.length){
    audio.pause();
    if(await useRows(tapRows.map((r,i)=>({...r,start:marks[i],end:marks[i+1]??now}))))$('lyricsDialog').close();
    return;
  }
  marks.push(now);cue();if(audio.paused)audio.play().catch(problem);
}
$('mark').onkeydown=e=>{if(e.repeat&&['Enter',' '].includes(e.key))e.preventDefault();};
$('tapPlay').onclick=()=>{toggle();$('mark').focus();};
$('mark').onclick=mark;$('undo').onclick=()=>{if(marks.length){audio.currentTime=marks.pop();cue();$('mark').focus();}};

function renderVersions(){
  const versions=[{id:'original',label:'原版',status:'ready'},...state.versions.slice().reverse()];
  $('versions').innerHTML=versions.map(v=>{
    const ready=v.status==='ready',active=state.active===v.id;
    const desc=v.id==='original'?'始终保留':rangeText(v.start,v.end)+' · '+(v.provider==='workshop'?'本地编曲':v.provider==='local'?'本地替换':'云端重唱');
    const msg=v.status==='pending'?'处理中':v.status==='unknown'?'提交结果待确认，请勿重复付费':v.status==='error'?'未完成':v.status==='review'?'原件待核对':'';
    return `<div class="take" data-id="${esc(v.id)}"><div class="row">
      <strong>${esc(v.label)}</strong>${active?'<small class="current">当前</small>':''}<span class="space"></span>
      ${ready?`<button class="link" data-act="listen">${heard===v.id?'重听':'切换试听'}</button>
      <a class="link" download="${esc(state.title+'-'+v.label)}.wav" href="${fileUrl('audio',v.id)}">下载</a>
      ${!active?'<button data-act="use">'+(v.id==='original'?'恢复原版':'使用此版')+'</button>':''}`:
      (v.status==='pending'||v.status==='unknown'?'<button data-act="poll">查询结果</button>':'')}
      ${v.provider_original?`<a class="link" href="${fileUrl('provider-original',v.id)}" download>下载服务商原件</a>`:''}
      </div><small>${desc}${msg?' · '+msg:''}</small>
      ${v.lyrics?'<small>'+esc(v.lyrics)+'</small>':''}${(v.error||v.warning)?'<small class="warn">'+esc(v.error||v.warning)+'</small>':''}</div>`;
  }).join('');
}
function switchToActive(){
  audio.pause();stopAt=null;setAudio(state.active,selection[0],false);
  rows=structuredClone(state.lines);setDirty(false);renderRows();renderVersions();$('suggestions').replaceChildren();
}
$('versions').onclick=e=>{
  const act=e.target.dataset.act;if(!act)return;
  const id=e.target.closest('[data-id]').dataset.id;
  if(act==='listen'){
    const version=state.versions.find(v=>v.id===id);
    const duration=version?.duration||state.original_duration||state.duration;
    if(duration!==state.duration){
      window.open('/workshop?'+new URLSearchParams({id:state.id,listen:id}),'_blank','noopener');
      return;
    }
    if(version&&(selection[0]!==version.start||selection[1]!==version.end))select(version.start,version.end);
    const at=audio.currentTime;
    const from=at>=selection[0]&&at<selection[1]-.1?at:selection[0];
    if(id===heard){listen();return;}
    stopAt=selection[1];setAudio(id,from,true);renderVersions();return;
  }
  busy(async()=>{
    clean();
    if(act==='use'){
      const version=state.versions.find(v=>v.id===id);
      if(version)selection=[version.start,version.end];
      state=await post('save',{active:id});
      if(Number($('end').max)!==state.duration){
        await init(state);say('已同步本版歌曲长度与歌词时间轴。');return;
      }
      switchToActive();say('当前使用'+titleOf(id)+'，其他版本仍可随时切换。');
    }
    if(act==='poll'){state=await post('poll',{request_id:id});renderVersions();select(...selection,false);}
  },act==='poll'?'正在查询已有任务…':'');
};
function requireActive(){
  clean();
  if(heard!==state.active)throw new Error('正在试听其他版本，请先使用此版，或切回当前版本。');
}
async function take(file){
  requireActive();
  const [start,end]=selection,lyrics=$('words').value.trim(),request_id=unique();
  const body={revision:state.revision,start,end,lyrics,request_id};
  if(file){
    checkSize(file,30);
    state=await api(route('local'),new Blob([JSON.stringify(body)+'\n',file]));
  }else{
    if(!lyrics)throw new Error('请填入重唱歌词。');
    const cap=state.capabilities;
    const cost=cap.region==='cn'?'国内站标价每首 ¥0.95':'国际站标价每首 $0.10';
    if(!(await ask({title:'确认云端重唱',accept:'授权并付费提交',message:`将整首音频和新歌词上传到 Mureka ${cap.region_label}，重唱 ${rangeText(start,end)}。\n本次提交占 1 次云端改词额度，剩余 ${cap.limit-cap.used} 次。${cost}，按返回的歌曲数量计费，实际金额以服务商账单为准。\n请确认拥有音频和歌词的使用权。`})))return;
    state=await post('take',{...body,confirmed:true,region:cap.region});
  }
  renderVersions();select(...selection,false);
  const item=state.versions.find(v=>v.id===request_id);
  if(item?.status==='ready')say('候选已就绪。切换试听后再决定是否使用。');
  else if(item?.status==='pending')say('任务已提交，可在版本列表查询结果。');
  else say(item?.error||'任务状态待确认，请勿重复提交。',true);
}
$('clip').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)busy(()=>take(f),'正在生成本地候选…');};
$('paid').onclick=()=>busy(()=>take(null),'正在处理重唱请求…');


function tab(name){
  for(const el of all('[data-tab]')){
    const on=el.dataset.tab===name;
    el.classList.toggle('on',on);el.setAttribute('aria-pressed',String(on));$(el.dataset.tab).hidden=!on;
  }
  if(name==='director')loadMV();
  if(name==='shorts'&&!$('suggestions').childElementCount&&!dirty&&heard===state.active)busy(find,'正在分析高潮和拍点…');
}
all('[data-tab]').forEach(el=>el.onclick=()=>tab(el.dataset.tab));
function bpm(){
  if(!$('speed').value.trim())return null;
  const v=$('speed').valueAsNumber;
  if(!(v>=30&&v<=300))throw new Error('请填写 30 至 300 之间的速度。');
  return v;
}
function alignClip(a,b){
  // Prefer complete words at both edges. The user can still fine-tune the selection.
  const head=rows.find(x=>x.start<a&&x.end>a),tail=rows.find(x=>x.start<b&&x.end>b);
  return [head?.start??a,tail?.end??b];
}
async function find(){
  requireActive();
  const result=await post('analyze',{duration:+$('span').value,bpm:bpm()});
  $('speed').placeholder=String(result.bpm);
  recommendations=result.highlights.map(x=>({...x,range:alignClip(x.start,Math.min(x.end,state.duration))}));
  $('suggestions').innerHTML=recommendations.map((h,i)=>`<button data-choice="${i}">${rangeText(...h.range)}<small>${esc(h.reason)}</small></button>`).join('');
  if(recommendations.length)seek(...recommendations[0].range);
}
$('find').onclick=()=>busy(find,'正在识别副歌与拍点…');
$('span').onchange=$('find').onclick;
$('suggestions').onclick=e=>{const el=e.target.closest('[data-choice]');if(el)seek(...recommendations[+el.dataset.choice].range);};
function renderAssets(){
  const order=[...chosen].filter(id=>id!==pinId);
  $('media').innerHTML=state.media.map(m=>{
    const i=order.indexOf(m.id),fixed=m.id===pinId,selected=chosen.has(m.id);
    return `<div class="asset"><label><input type="checkbox" value="${esc(m.id)}" ${selected?'checked':''}>
      <span class="ordinal">${fixed?'—':i>=0?pad(i+1):''}</span><span title="${esc(m.name)}">${esc(m.name)}</span></label>
      ${selected?`<button class="link" data-pin="${esc(m.id)}" aria-pressed="${fixed}" aria-label="固定镜头 ${esc(m.name)}">${fixed?'已固定':'固定'}</button>`:''}
      <button class="link" data-preview="${esc(m.id)}" aria-label="预览 ${esc(m.name)}">预览</button></div>`;
  }).join('');
  $('pinRange').hidden=!pinId;
  if(pinId){
    $('pinName').textContent='两版固定 · '+state.media.find(m=>m.id===pinId).name;
    updatePinNote();
  }
  $('mediaHint').textContent=!chosen.size?'使用动态音乐背景':
    pinId?(chosen.size>1?'固定时段外，其他画面按勾选顺序轮播。':'只选了一项素材，两版全程使用该画面。'):
    '快剪每 2 拍切换，慢剪每 4 拍切换。';
}
function updatePinNote(){
  if(!pinId)return;
  const duration=round(selection[1]-selection[0]),a=$('pinStart').valueAsNumber,b=$('pinEnd').valueAsNumber;
  const valid=a>=0&&a<b&&b<=duration;
  $('pinStart').max=$('pinEnd').max=duration;
  $('pinNote').classList.toggle('warn',!valid);
  $('pinNote').textContent=valid?`短片共 ${duration} 秒，从选区开头的 0 秒算起。`:`请在短片的 0 至 ${duration} 秒内设置起止时间。`;
}
$('pinStart').oninput=$('pinEnd').oninput=updatePinNote;
$('media').onchange=e=>{
  const id=e.target.value;
  if(e.target.checked)chosen.add(id);
  else{chosen.delete(id);if(pinId===id)pinId=null;}
  renderAssets();
  all('#media input').find(el=>el.value===id)?.focus({preventScroll:true});
};
function togglePin(id){
  if(!pinId){
    $('pinStart').value=0;
    $('pinEnd').value=Math.min(2,round(selection[1]-selection[0]));
  }
  pinId=pinId===id?null:id;
  renderAssets();
  if(pinId)$('pinStart').focus();
  else all('[data-pin]').find(el=>el.dataset.pin===id)?.focus();
}
$('media').onclick=e=>{
  if(e.target.dataset.pin)togglePin(e.target.dataset.pin);
  const m=state.media.find(item=>item.id===e.target.dataset.preview);
  if(m)preview(fileUrl('media',m.id),m.name,/\.(png|jpe?g|webp)$/i.test(m.id));
};
$('unpin').onclick=()=>togglePin(pinId);
async function addMedia(f,name){
  checkSize(f,100);
  state=await api(route('media'),f,{'X-Revision':String(state.revision),'X-File-Name':enc(name)});
  chosen.add(state.media.at(-1).id);renderAssets();
}
$('visual').onchange=e=>{
  const files=Array.from(e.target.files);e.target.value='';
  busy(async()=>{clean();for(const f of files)await addMedia(f,f.name);},'正在读取本地画面…');
};
async function render(full){
  requireActive();
  const [start,end]=full?[0,state.duration]:selection;
  if(full&&!rows.length)throw new Error('全曲歌词视频需要先导入歌词并完成校时。');
  if(!full&&rows.some(x=>(x.start<start&&x.end>start)||(x.start<end&&x.end>end))){
    if(!(await ask({title:'歌词未完整收录',message:'当前选区会截断一句歌词。',accept:'按选区导出',cancel:'调整选区'})))return;
  }
  const media=full?[]:[...chosen];
  const pin=!full&&pinId?{index:media.indexOf(pinId),start:$('pinStart').valueAsNumber,end:$('pinEnd').valueAsNumber}:null;
  if(pin&&!(pin.start>=0&&pin.start<pin.end&&pin.end<=round(end-start)))throw new Error($('pinNote').textContent);
  state=await post('render',{mode:full?'lyrics':'clips',start,end,media,pin,bpm:bpm()});
  renderJobs();say('本机已开始导出，可以继续编辑。');
}
$('render').onclick=()=>busy(()=>render(false));
$('full').onclick=()=>busy(()=>render(true));
const movieUrl=(j,f)=>apiRoot+route('video/'+enc(j.id)+'/'+enc(f.name));
function renderJobs(){
  clearTimeout(pollTimer);
  const running=state.jobs.filter(j=>j.status==='running');
  $('render').disabled=$('full').disabled=!!running.length;
  $('jobs').innerHTML=state.jobs.slice().reverse().map(j=>`<div class="job">
    <div class="row"><strong>${esc(j.message)}</strong><span class="space"></span><small>${esc(titleOf(j.version))} · ${rangeText(j.start,j.end)}</small></div>
    ${j.pin?`<small>短片第 ${esc(j.pin.start)} 至 ${esc(j.pin.end)} 秒固定 · ${esc(state.media.find(m=>m.id===j.media[j.pin.index])?.name)}</small>`:''}
    ${j.status==='running'?'<progress value="'+j.progress+'" max="1"></progress>':''}
    ${j.files.map(f=>{
      const name=({fast:'快剪',slow:'慢剪',lyrics:'动态歌词'})[f.variant];
      return `<div class="row"><span>${name}${f.cuts?' · '+f.cuts+' 次切镜':''}</span><div class="space"></div>
        <button data-movie="${movieUrl(j,f)}" class="link">预览</button><a class="button" download="${esc(state.title)}-${name}.mp4" href="${movieUrl(j,f)}">下载 MP4</a></div>`;
    }).join('')}</div>`).join('');
  if(running.length){
    const id=state.id;
    pollTimer=setTimeout(async()=>{
      try{
        for(const j of running){
          const item=await api('/'+id+'/job/'+j.id);
          if(state.id!==id)return;
          const index=state.jobs.findIndex(x=>x.id===j.id);if(index!==-1)state.jobs[index]=item;
        }
        renderJobs();
      }catch(e){problem(e);if(state.id===id)pollTimer=setTimeout(renderJobs,3500);}
    },1100);
  }
}
$('jobs').onclick=e=>{
  const url=e.target.dataset.movie;if(!url)return;
  preview(url,'成片预览',false);
};
function preview(url,name,isImage){
  audio.pause();
  const dialog=$('preview'),image=$('previewImage'),video=dialog.querySelector('video');
  $('previewTitle').textContent=name;
  $('previewError').hidden=true;
  video.hidden=isImage;image.hidden=!isImage;
  const media=isImage?image:video;
  media.onerror=()=>{if(dialog.open){$('previewError').textContent='当前浏览器无法预览，请检查素材格式。';$('previewError').hidden=false;}};
  media.src=url;dialog.showModal();
  if(!isImage)video.play().catch(()=>{});
}
$('preview').onclose=()=>{
  const v=$('preview').querySelector('video'),image=$('previewImage');
  v.onerror=image.onerror=null;image.removeAttribute('src');
  v.pause();v.removeAttribute('src');v.load();
};
let mvSeq=0;
async function loadMV(){
  const id=state.id,seq=++mvSeq;
  $('sessions').textContent='正在查找这首歌的 MV…';
  try{
    const result=await window.RefineMV.load(state);
    if(state.id!==id||seq!==mvSeq)return;
    sessions=result;
    $('sessions').innerHTML=sessions.map((s,i)=>{
      const shots=window.RefineMV.impact(s,{...state,lines:rows}),affected=shots.filter(x=>x.reason);
      const files=window.RefineMV.files(s);
      return `<div class="session"><div class="row"><strong>${esc(s.title)}</strong><span class="space"></span>
        <a class="link" href="${esc(s.url)}" target="_blank" rel="noopener">打开原工程</a></div>
        <p>共 ${shots.length} 个镜头，${affected.length} 个需核对。${s.planStale?'分镜已过期，请在原工程检查。':''}</p>
        ${shots[0]?.durationDelta?`<p>整曲比原分镜${shots[0].durationDelta>0?'长':'短'} ${Math.abs(shots[0].durationDelta)} 秒。请检查移动位置之后的字幕与画面。</p>`:''}
        ${shots.map((x,j)=>`<div class="shot"><span>${x.reason?'需核对':'可沿用'}</span>${esc(x.title)}<small>${rangeText(x.start,x.end)} ${esc(x.reason)}${x.checkMouth?' · 检查口型':''}
          ${x.checkMouth&&!s.planStale?`<button class="link" data-estimate="${i}" data-shot="${j}">查原镜头口型费用</button>`:''}</small></div>`).join('')}
        ${files.length?`<button data-reuse="${i}">将 ${files.length} 段现有画面用于短片</button>`:''}</div>`;
    }).join('')||'<p>尚无关联工程。新建 MV 后，在这里查看改词和重唱影响了哪些字幕、镜头与口型。</p>';
  }catch(e){if(state.id===id&&seq===mvSeq)$('sessions').textContent='无法载入关联工程。'+e.message;}
}
$('sessions').onclick=e=>{
  if(e.target.hasAttribute('data-estimate')){
    const button=e.target, session=sessions[+button.dataset.estimate],shot=session?.shots[+button.dataset.shot];
    if(!shot)return;
    button.disabled=true;
    window.RefineMV.lipEstimate(session,shot.id).then(({price,available})=>{
      button.replaceWith(document.createTextNode('  原镜头预计 ¥'+price.toFixed(2)+(available?'':'（服务未启用）')+'，未提交'));
    }).catch(()=>{button.disabled=false;button.textContent='暂无报价，核对原镜头后重查';});
    return;
  }
  if(!e.target.hasAttribute('data-reuse'))return;
  const files=window.RefineMV.files(sessions[+e.target.dataset.reuse]);
  busy(async()=>{
    clean();
    for(const f of files){
      const response=await fetch(f.url,{redirect:'error'});
      if(!response.ok||Number(response.headers.get('content-length'))>100*1048576)throw new Error('镜头不可读取或大于 100 MB。');
      await addMedia(await response.blob(),f.name);
    }
    tab('shorts');say('已加入 '+files.length+' 段现有画面。');
  },'正在复制已有镜头…');
};
$('reloadMV').onclick=loadMV;
$('handoff').onclick=()=>busy(async()=>{
  requireActive();const result=await post('handoff');
  if(!/^\/mv\/\?music=[0-9a-f-]{36}#canvas$/.test(result.url))throw new Error('MV 地址无效。');
  location.assign(result.url);
},'正在准备歌曲与字幕…');
busy(async()=>{
  $('empty').hidden=false;await library();
  const params=new URLSearchParams(location.search);
  if(params.get('id'))await open(params.get('id'));
  else if(params.get('song'))await open('song:'+params.get('song'));
},'正在打开曲库…');
})();
