import {configure} from './options.js';
import {templates, loadArt, getImage, drawScene, poster} from './render.js';
import {exportVideo} from './export.js';
import {trimSong} from './trim.js';
import {captions,clipLines,highlight} from './captions.js';
const prefix=location.pathname.startsWith('/visualizer/')?'/visualizer':'';
function mediaPath(item){
 for(const key of ['audio','cover','url'])if(item[key]?.startsWith('/'))item[key]=prefix+item[key];
 return item;
}

const $=id=>document.getElementById(id);
const all=sel=>[...document.querySelectorAll(sel)];
const songId=new URLSearchParams(location.search).get('song');
const data={template:templates[0],start:0,duration:0,title:'',artist:'',subtitle:'',lines:[],image:null,spectrum:null};
const audio=new Audio(),sample=new Audio();
const formats=['16:9','9:16','1:1','4:3','3:4'];
let ratio=formats[0], quality=720, fps=24, song, songs=[], currentTab='热门榜单';
let original=[], coverUrl='', changedCover=false, inEditor=false, activeLine=-1;
let previewFrame,hoverFrame, toastId, selecting=false, picked, lineIndex=0;
const recentIds=readList('os-vis-recent');
const favorites=new Set(readList('os-vis-stars'));
const spectra=new Map();
const editedLyrics=new Map();
function readList(key){
  try{return JSON.parse(localStorage.getItem(key)||'[]');}catch{return [];}
}
function remember(key,value){
  try{localStorage.setItem(key,JSON.stringify(value));}catch{}
}
function node(tag,txt,cls){
  const el=document.createElement(tag);
  if(txt!==undefined)el.textContent=txt;
  if(cls)el.className=cls;
  return el;
}
function icon(name){
  return window.lucide.createElement(window.lucide.icons[name]);
}
function button(label,handler,cls){
  const el=node('button',label,cls);el.type='button';el.onclick=handler;return el;
}
function img(src){
  const el=new Image();el.alt='';el.src=src||'./dream-pop.webp';return el;
}
function errorBox(error){
  const text=error?.message||String(error);
  const box=$('toast');
  (document.querySelector('dialog[open]')||document.body).append(box);
  box.textContent=text;box.hidden=false;
  clearTimeout(toastId);toastId=setTimeout(()=>{box.hidden=true;},3600);
}
async function request(url,options){
  const response=await fetch(prefix+url,options);
  const json=await response.json();
  if(!response.ok)throw new Error(json.error||'请求失败，请重试');
  return json;
}
function stamp(seconds,precise=false){
  const t=precise?Math.round(seconds*100):Math.floor(seconds)*100;
  return String(Math.floor(t/6000)).padStart(2,'0')+':'+String(Math.floor(t%6000/100)).padStart(2,'0')+(precise?'.'+String(t%100).padStart(2,'0'):'');
}
function parseTime(text){
  const m=text.trim().match(/^(?:(\d+):)?(\d{1,4}(?:\.\d{1,3})?)$/);
  return m?Number(m[1]||0)*60+Number(m[2]):NaN;
}
let menuTrigger;
function menu(id){
  const wasOpen=!$(id).hidden;
  hideMenus();
  $(id).hidden=wasOpen;
  if(wasOpen)return;
  menuTrigger=document.activeElement;
  menuTrigger?.setAttribute('aria-expanded','true');
  const first=$(id).querySelector('button.active')||$(id).querySelector('button');
  first?.focus({preventScroll:true});
}
function hideMenus(restore=false){
  for(const e of all('.menu'))e.hidden=true;
  if(menuTrigger){
    menuTrigger.setAttribute('aria-expanded','false');
    if(restore)menuTrigger.focus({preventScroll:true});
    menuTrigger=null;
  }
}
document.addEventListener('click',e=>{
  if(!e.target.closest('#fixLyrics summary'))$('fixLyrics').open=false;
  if(!e.composedPath().some(el=>el.matches?.('.menu,#replace,#quality,.more')))hideMenus();
});
document.addEventListener('keydown',event=>{
  if(document.querySelector('dialog[open]'))return;
  if(event.key==='Escape'&&$('fixLyrics').open){$('fixLyrics').open=false;return}
  if(event.key==='Escape'){
    if(all('.menu').some(m=>!m.hidden))hideMenus(true);
    else if(inEditor)closeEditor();
  }
  if(event.code==='Space'&&inEditor&&!event.target.closest('button,input,textarea,select,summary,a')){
    event.preventDefault();toggle();
  }
});
for(const el of all('[data-close]'))el.onclick=()=>el.closest('dialog').close();
$('collapse').onclick=()=>{
 const folded=$('shell').classList.toggle('collapsed');
 $('collapse').setAttribute('aria-expanded',String(!folded));
 $('collapse').title=folded?'展开侧栏':'收起侧栏';
};
for(const d of all('dialog')){
 const title=d.querySelector('h2');
 if(title){
  title.id=d.id+'Title';
  d.setAttribute('aria-labelledby',title.id);
 }
}

function filterTemplates(){
  const query=$('template-search').value.trim().toLocaleLowerCase();
  const cards=all('#grid .card');
  let matches=0;
  for(const card of cards){
    const match=!query || card.dataset.filter.includes(query);
    card.hidden=!match;
    if(match)matches++;
  }
  const status=$('viz-result');
  status.hidden=!query||!cards.length;
  status.textContent=status.hidden?'':matches?('当前分类中找到 '+matches+' 个模板'):'当前分类中没有匹配的模板，试试其他分类。';
}
$('template-search').addEventListener('input',filterTemplates);
for(const groupId of ['filters','libFilter','ratios','resolution','fps','strip']){
 $(groupId).addEventListener('keydown',event=>{
  const keys=['ArrowLeft','ArrowRight','Home','End'];
  if(!keys.includes(event.key)||event.altKey||event.ctrlKey||event.metaKey)return;
  const group=Array.from($(groupId).children);
  const i=group.indexOf(event.target);
  if(i<0)return;
  event.preventDefault();
  const pos=[i-1,i+1,0,group.length-1][keys.indexOf(event.key)];
  const button=group[(pos+group.length)%group.length];
  button.focus();button.click();
 });
}
function hero(){
  const bars=$('bars');
  for(let i=0;i<76;i++){
    const bar=node('b');
    const amplitude=(.2+.8*Math.sin(Math.PI*i/76))*(.3+.25*Math.cos(.48*i)+.4*Math.abs(Math.sin(1.2*i)));
    bar.style.setProperty('--h',(8+88*amplitude)+'%');
    bars.append(bar);
  }
}
function thumbs(t){
  const canvas=node('canvas');
  canvas.width=512;canvas.height=288;poster(canvas,t);
  return canvas;
}
function selectTab(tab){
  currentTab=tab;
  for(const b of $('filters').children){
    b.classList.toggle('active',b.textContent===tab);
    b.setAttribute('aria-pressed',String(b.textContent===tab));
  }
  for(const id of ['visuals','myFav'])$(id).classList.toggle('on',(id==='myFav')===(tab==='收藏'));
  cancelAnimationFrame(hoverFrame);
  const grid=$('grid');grid.replaceChildren();grid.setAttribute('aria-busy','false');
  const list=templates.filter(t=>{
    if(tab==='收藏')return favorites.has(t.id);
    if(tab==='热门榜单'||tab==='免费')return true;
    if(tab==='精选')return ['lily','code','wave','noel','triptych','collage','iris','greenmeter','quartet','runner','arcade'].includes(t.id);
    const categories={
      歌词视频:'story aura crush data wave crayon collage riso echo glow slab violet dance',
      节拍律动:'lock island widget story aura chat crystal tracks popdisc album film equal glass ring flutter greenmeter quartet cd runner arcade',
      节日热点:'noel ribbon starlight',梦幻:'crystal noel heart silk glow flutter runner violet pier',
      赛博朋克:'lily pulse code ruby triptych iris panel terminal'
    };
    return categories[tab]?categories[tab].split(' ').includes(t.id):t.tags.includes(tab);
  });
  if(tab==='免费')list.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
  for(const t of list){
    const item=node('article',undefined,'card');
    item.dataset.id=t.id;
    item.dataset.filter=[t.name,t.info,t.tags].join(' ').toLocaleLowerCase();
    const art=node('div',undefined,'art'),canvas=thumbs(t);
    const star=button('',e=>{
      e.stopPropagation();
      if(favorites.has(t.id))favorites.delete(t.id);else favorites.add(t.id);
      remember('os-vis-stars',[...favorites]);setStar();
      if(tab==='收藏')selectTab(tab);
    },'star');
    function setStar(){
      star.title=favorites.has(t.id)?'取消收藏':'收藏模板';
      star.setAttribute('aria-label',star.title+' '+t.name);
      star.setAttribute('aria-pressed',favorites.has(t.id));
      star.classList.toggle('saved',favorites.has(t.id));
    }
    star.append(icon('Star'));setStar();
    const use=button('使用',null,'use');
    use.setAttribute('aria-label','使用'+t.name);
    art.append(canvas,star,use);
    item.append(art,node('strong',t.name),node('p',t.info));
    item.onclick=()=>openTemplate(t);
    item.onmouseenter=()=>{
      if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
      cancelAnimationFrame(hoverFrame);
      const start=performance.now();let prior=0;
      function animate(now){
        if(now-prior>50){poster(canvas,t,(now-start)/1000);prior=now;}
        hoverFrame=requestAnimationFrame(animate);
      }
      hoverFrame=requestAnimationFrame(animate);
    };
    item.onmouseleave=()=>{cancelAnimationFrame(hoverFrame);poster(canvas,t);};
    grid.append(item);
  }
  if(!list.length)grid.append(node('p','点模板右上角的星标，即可在这里找到它。','empty'));
  filterTemplates();
}
function showRecents(){
  const recent=$('recent');recent.replaceChildren();
  for(const id of recentIds.slice(0,5)){
    const entry=songs.find(s=>s.id===id);if(!entry)continue;
    const el=button('',()=>openTemplate(data.template,entry));
    el.append(img(entry.cover),node('span',entry.title));recent.append(el);
  }
  recent.parentElement.hidden=!recent.children.length;
  const current=song||picked;
  if(!current)return;
  const label=node('span',current.title);label.append(node('small','更换歌曲'));
  $('quickSong').replaceChildren(img(current.cover),label,icon('ChevronsUpDown'));
}
function selectTemplate(template,reset=false){
  data.template=template;data.color=template.color;
  $('templateName').textContent=template.name;
  $('editorStar').setAttribute('aria-pressed',String(favorites.has(template.id)));
  $('portraitControls').hidden=template.id!=='triptych';
  document.querySelector('.visualOptions label').hidden=template.id==='triptych';
  refreshPortraits();
  $('templateInfo').textContent=template.info;
  configure(data,draw,getImage,errorBox,reset);
  if(!changedCover&&song&&!song.cover){data.image=template.art;$('coverThumb').src=template.art.src;}
  for(const item of $('strip').children){
    const active=item.dataset.id===template.id;
    item.classList.toggle('active',active);item.setAttribute('aria-pressed',String(active));
    if(active)item.scrollIntoView({block:'nearest',inline:'nearest',behavior:'smooth'});
  }
  draw();
}
$('editorStar').onclick=()=>{
 const id=data.template.id;
 if(favorites.has(id))favorites.delete(id);else favorites.add(id);
 remember('os-vis-stars',[...favorites]);
 $('editorStar').setAttribute('aria-pressed',String(favorites.has(id)));
};
const hues=['#92e6f5','#f796c4','#c4f38c'],labels=['01 LOW','02 MID','03 HIGH'];
data.portraits=[];data.labels=[...labels];data.hues=[...hues];
function refreshPortraits(){
 if(data.template.id!=='triptych')return;
 const box=$('portraitControls');box.replaceChildren();
 for(let j=0;j<3;j++){
   const which=['低频','中频','高频'][j];
   const row=node('div',undefined,'person'),src=img((data.portraits[j]||data.image||data.template.art).src);
   const pick=node('input');pick.type='file';pick.accept='image/jpeg,image/png,image/webp';pick.hidden=true;
   const open=button('',()=>pick.click());open.title='更换'+which+'肖像';open.append(src);
   pick.onchange=async()=>{
     const f=pick.files[0];if(!f)return;
     const url=URL.createObjectURL(f);
     try{
       const image=await getImage(url);
       if(data.portraits[j])URL.revokeObjectURL(data.portraits[j].src);
       data.portraits[j]=image;src.src=url;draw();
     }catch(e){URL.revokeObjectURL(url);errorBox(e);}
   };
   const input=node('input');input.setAttribute('aria-label',which+'角标');input.maxLength=24;input.value=data.labels[j];
   input.oninput=()=>{data.labels[j]=input.value;draw()};
   const color=node('input');color.type='color';color.title=which+'色';color.value=data.hues[j];color.oninput=()=>{data.hues[j]=color.value;draw()};
   row.append(pick,open,input,color);box.append(row);
 }
}
$('lyricSize').oninput=()=>{data.lyricScale=Number($('lyricSize').value)/100;$('scaleLabel').value=$('lyricSize').value+'%';draw()};
$('watermark').onchange=()=>{data.watermark=$('watermark').checked;draw()};
$('resetArt').onclick=()=>{
 for(const image of data.portraits)if(image)URL.revokeObjectURL(image.src);
 data.portraits=[];data.hues=[...hues];data.labels=[...labels];
 if(coverUrl)URL.revokeObjectURL(coverUrl);
 coverUrl='';changedCover=false;data.image=data.sourceCover||data.template.art;
 $('coverThumb').src=data.image.src;$('lyricSize').value=100;$('lyricSize').oninput();selectTemplate(data.template,true);
};
function setupRail(){
  const strip=$('strip');
  for(const t of templates){
    const el=button('',()=>selectTemplate(t));el.dataset.id=t.id;
    el.append(thumbs(t),node('span',t.name));strip.append(el);
  }
  strip.onscroll=()=>{
    $('prev').hidden=strip.scrollLeft<2;
    $('next').hidden=strip.scrollLeft+strip.clientWidth>=strip.scrollWidth-2;
  };
  $('prev').onclick=()=>strip.scrollBy({left:-strip.clientWidth*.75,behavior:'smooth'});
  $('next').onclick=()=>strip.scrollBy({left:strip.clientWidth*.75,behavior:'smooth'});
}
function dimensions(base){
  const [a,b]=ratio.split(':').map(Number);
  const scale=base/Math.min(a,b);
  return [Math.round(a*scale/2)*2,Math.round(b*scale/2)*2];
}
function sizeStage(){
  if(!inEditor)return;
  const [w,h]=dimensions(540),stage=$('stage');
  const k=Math.min(stage.clientWidth/w,stage.clientHeight/h);
  $('surface').style.width=w*k+'px';$('surface').style.height=h*k+'px';
  const canvas=$('preview');
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;draw();}
  $('strip').onscroll();
}
function initRatios(){
  for(const value of formats){
    const b=button(value,()=>{
      ratio=value;
      for(const c of $('ratios').children){c.classList.toggle('active',c===b);c.setAttribute('aria-pressed',String(c===b));}
      sizeStage();
    },ratio===value?'active':'');
    const [a,d]=value.split(':').map(Number);
    const symbol=node('i');symbol.style.width=14*a/Math.max(a,d)+'px';symbol.style.height=14*d/Math.max(a,d)+'px';
    b.setAttribute('aria-pressed',String(value===ratio));b.prepend(symbol);$('ratios').append(b);
  }
  new ResizeObserver(sizeStage).observe($('stage'));
}
function getSpectrum(item){
  if(!spectra.has(item.id)){
    if(spectra.size>=3)spectra.delete(spectra.keys().next().value);
    const pending=request('/api/spectrum?id='+encodeURIComponent(item.id)).catch(e=>{spectra.delete(item.id);throw e;});
    spectra.set(item.id,pending);
  }
  return spectra.get(item.id);
}
function initialRange(item){
  if(item.duration>=30)return {start:0,end:30,auto:true};
  return {start:0,end:item.duration};
}
function keepEdits(){
  if(!song)return;
  const full=editedLyrics.get(song.id)||song.lyrics;
  const left=data.start,right=left+data.duration;
  if(JSON.stringify(clipLines(full,left,right))===JSON.stringify(data.lines))return;
  const before=full.filter(l=>l.start<left).map(l=>({...l,end:Math.min(l.end,left)}));
  const after=full.filter(l=>l.end>right).map(l=>({...l,start:Math.max(l.start,right)}));
  const current=data.lines.map(l=>({...l,start:l.start+left,end:l.end+left}));
  editedLyrics.set(song.id,[...before,...current,...after]);
}
let previousTemplate;
function openTemplate(t,item){
  previousTemplate=t.id;
  cancelAnimationFrame(hoverFrame);
  inEditor=true;$('shell').hidden=true;$('editor').hidden=false;
  $('fixLyrics').open=false;$('editor').scrollTop=0;document.querySelector('.form').scrollTop=0;
  sizeStage();selectTemplate(t);
  if(item&&item.id!==song?.id)applySong(item,initialRange(item));
  else if(!song&&picked)applySong(picked,initialRange(picked));
  else if(!song)openLibrary();
  else draw();
}
function closeEditor(){
  loadId++;$('loading').hidden=true;$('make').disabled=!song;
  hideMenus();audio.pause();cancelAnimationFrame(previewFrame);
  $('editor').hidden=true;$('shell').hidden=false;inEditor=false;
  if(location.search)window.history.replaceState(null,'',location.pathname);
  showRecents();selectTab(currentTab);
  const prior=all('#grid .card').find(c=>!c.hidden && c.dataset.id===previousTemplate);
  (prior?.querySelector('.use')||$('template-search')).focus({preventScroll:true});
}
$('close').onclick=closeEditor;
let loadId=0;
async function applySong(item,range){
  const token=++loadId;
  audio.pause();$('loading').hidden=false;$('make').disabled=true;
  try{
    const [spectrum,cover]=await Promise.all([getSpectrum(item),item.cover?getImage(item.cover).catch(()=>null):null]);
    if(token!==loadId)return;
    if(range.auto)range=highlight(item,spectrum,30);
    const same=song?.id===item.id;
    if(range.language)item.language=range.language;
    $('language').value=item.language&&item.language!=='none'?item.language:'auto';
    keepEdits();
    song=picked=item;
    audio.src=item.audio;
    data.spectrum=spectrum;data.start=range.start;
    data.duration=Math.round((range.end-range.start)*1000)/1000;
    original=clipLines(item.lyrics,range.start,range.end);
    data.lines=clipLines(editedLyrics.get(item.id)||item.lyrics,range.start,range.end);
    if(!same){
      changedCover=false;
      if(coverUrl)URL.revokeObjectURL(coverUrl);
      coverUrl='';
      data.sourceCover=cover;data.image=cover||data.template.art;
      for(const key of ['title','artist','subtitle'])$(key).value=data[key]=item[key]||'';
    }
    $('coverThumb').src=data.image.src;
    refreshPortraits();
    $('songArt').replaceChildren(img(item.cover));$('songName').textContent=item.title;
    $('songTime').textContent=stamp(data.start,true)+' – '+stamp(range.end,true);
    $('progress').max=data.duration;
    activeLine=-1;paintLines();audio.currentTime=data.start;
    const idx=recentIds.indexOf(song.id);if(idx>=0)recentIds.splice(idx,1);
    recentIds.unshift(song.id);recentIds.length=Math.min(5,recentIds.length);
    remember('os-vis-recent',recentIds);showRecents();
    $('make').disabled=false;draw();
    if(inEditor&&!data.lines.length&&data.duration<=60.001&&item.language!=='none'&&!same&&item.id.startsWith('upload-'))openRecognition();
  }catch(e){if(token===loadId){errorBox(e);$('make').disabled=!song;}}
  finally{if(token===loadId)$('loading').hidden=true;}
}
function draw(){
  if(!inEditor||!song)return;
  const time=Math.min(data.duration,Math.max(0,audio.currentTime-data.start));
  drawScene($('preview'),data,time);
  $('timer').textContent=stamp(time)+' / '+stamp(data.duration);
  $('progress').value=time;
  const index=data.lines.findIndex(l=>l.start<=time&&l.end>time);
  if(index!==activeLine){
    const list=$('lines');list.querySelector('.current')?.classList.remove('current');
    const el=list.children[index];el?.classList.add('current');activeLine=index;
    if(el&&!list.matches(':focus-within,:hover')&&!audio.paused){
      list.scrollTop=el.offsetTop-list.offsetTop-(list.clientHeight-el.clientHeight)/2;
    }
  }
}
function animate(){
  if(audio.paused)return;
  if(audio.currentTime>=data.start+data.duration){audio.pause();audio.currentTime=data.start;draw();return;}
  draw();previewFrame=requestAnimationFrame(animate);
}
async function toggle(){
  if(!song||!$('loading').hidden)return;
  if(!audio.paused){audio.pause();return;}
  if(audio.currentTime<data.start||audio.currentTime>=data.start+data.duration-.02)audio.currentTime=data.start;
  try{await audio.play();}catch{errorBox('此音频无法播放，请更换歌曲或格式');}
}
audio.onplay=()=>{
  $('play').replaceChildren(icon('Pause'));$('surface').classList.add('playing');cancelAnimationFrame(previewFrame);animate();
};
audio.onpause=()=>{
  $('play').replaceChildren(icon('Play'));$('surface').classList.remove('playing');cancelAnimationFrame(previewFrame);draw();
};
audio.onended=()=>{audio.currentTime=data.start;draw();};
audio.onseeked=draw;audio.onloadedmetadata=draw;
$('preview').onclick=$('songArt').onclick=$('play').onclick=toggle;
$('progress').oninput=e=>{audio.currentTime=data.start+Number(e.target.value);draw();};
$('mute').onclick=()=>{audio.muted=!audio.muted;$('mute').replaceChildren(icon(audio.muted?'VolumeX':'Volume2'));};
$('fullscreen').onclick=()=>document.fullscreenElement?document.exitFullscreen():$('surface').requestFullscreen().catch(()=>errorBox('当前浏览器无法全屏'));
$('replace').onclick=()=>menu('sourceMenu');
$('quality').onclick=()=>menu('qualityMenu');
for(const id of ['title','artist','subtitle','color'])$(id).oninput=e=>{data[id]=e.target.value;draw();};
$('changeCover').onclick=()=>$('coverFile').click();
$('coverFile').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;
  const src=URL.createObjectURL(file);
  try{
    const image=await getImage(src);
    if(coverUrl)URL.revokeObjectURL(coverUrl);
    coverUrl=src;changedCover=true;data.image=image;$('coverThumb').src=src;refreshPortraits();draw();
  }catch(e){URL.revokeObjectURL(src);errorBox(e);}
};
function paintLines(){
  const box=$('lines');box.replaceChildren();activeLine=-1;
  for(const [i,line] of data.lines.entries()){
    const row=node('div',undefined,'line');
    for(const key of ['start','end']){
      const field=node('input');field.value=stamp(line[key],true);
      field.setAttribute('aria-label',(key==='start'?'开始时间':'结束时间')+(i+1));
      field.onfocus=()=>{audio.currentTime=data.start+line.start;field.select();};
      field.onchange=()=>{
        const v=parseTime(field.value);
        const min=key==='start'?(data.lines[i-1]?.end||0):line.start+.01;
        const max=key==='start'?line.end-.01:(data.lines[i+1]?.start??data.duration);
        if(Number.isFinite(v)&&v>=min-.005&&v<=max+.005)line[key]=Math.min(max,Math.max(min,v));
        else errorBox('起止时间需在片段范围内，且不能和相邻行重叠');
        field.value=stamp(line[key],true);draw();
      };
      row.append(field);if(key==='start')row.append(node('span','–'));
    }
    const field=node('textarea');field.rows=1;field.value=line.text;field.maxLength=180;
    field.setAttribute('aria-label','歌词第'+(i+1)+'行');
    field.onfocus=()=>{if(audio.paused)audio.currentTime=data.start+line.start;};
    field.oninput=()=>{line.text=field.value.trim();fitLine(field);draw();};
    const more=button('',()=>{
      lineIndex=i;menu('lineMenu');const rect=more.getBoundingClientRect();
      $('lineMenu').style.top=Math.max(6,Math.min(rect.bottom,innerHeight-145))+'px';
      $('lineMenu').style.left=Math.min(innerWidth-157,rect.left-100)+'px';
    },'more');
    more.title='行操作';more.append(icon('Ellipsis'));row.append(field,more);box.append(row);
  }
  if(!data.lines.length)box.append(node('p','可识别歌声、导入字幕或手动添加歌词。','empty'));
  for(const field of box.querySelectorAll('textarea'))fitLine(field);
  draw();
}
function fitLine(field){field.style.height='auto';field.style.height=field.scrollHeight+'px';}
function insertLine(pos){
  const lines=data.lines;
  let start=lines[pos-1]?.end||0,end=lines[pos]?.start??data.duration;
  if(end-start<.1){
    const split=pos<lines.length?lines[pos]:lines[pos-1];
    if(!split||split.end-split.start<.2)return errorBox('相邻歌词时间太短，请先调整时间');
    const mid=(split.start+split.end)/2;
    if(pos<lines.length){start=split.start;end=mid;split.start=mid;}
    else{start=mid;end=split.end;split.end=mid;}
  }
  lines.splice(pos,0,{start,end:Math.min(start+3,end),text:''});paintLines();
  $('lines').children[pos].querySelector('textarea').focus();
}
$('lineMenu').onclick=e=>{
  const op=e.target.dataset.op;hideMenus();
  if(op==='delete'){data.lines.splice(lineIndex,1);paintLines();}
  if(op==='before'||op==='after')insertLine(lineIndex+Number(op==='after'));
};
$('add').onclick=()=>insertLine(data.lines.length);
$('restore').onclick=()=>{data.lines=structuredClone(original);paintLines();};

async function launchPV(button,source){
  if(button.hasAttribute('aria-busy'))return;
  const token=loadId;
  button.setAttribute('aria-busy','true');
  let editor;
  try{
    editor=await import('/lyric-pv.js');
    if(token===loadId&&!button.closest('dialog:not([open])'))await editor.openLyricPV(source);
  }catch(e){
    if(token===loadId&&e.name!=='AbortError')errorBox(editor?e:'文字 PV 加载失败，请刷新后重试');
  }finally{button.removeAttribute('aria-busy');}
}
const pvInput=$('pvInput'),pvLyrics=$('pvLyrics'),pvAudio=$('pvAudio');
function showPVInput(clip){
  $('pvAttachment').hidden=!!clip;
  $('pvClip').hidden=!clip;
  if(clip){
    $('pvClip').querySelector('b').textContent=clip.title;
    $('pvClip').querySelector('small').textContent=stamp(clip.start,true)+' – '+stamp(clip.end,true);
  }
  $('pvHint').textContent=clip?'LRC 按原曲时间匹配，纯文本自动估时。':'未标时间的歌词会自动估时。';
  $('pvCreate').onclick=()=>{
    if(!pvLyrics.value.trim())return pvLyrics.focus();
    const file=pvAudio.files[0];
    const source=clip||{title:file?.name.replace(/\.[^.]+$/,'')||'未命名',artist:'',audio:file||null,start:0,aspect:'16:9'};
    // Leave this dialog below the editor so going back preserves the draft.
    launchPV($('pvCreate'),{...source,rawLyrics:pvLyrics.value});
  };
  pvInput.showModal();
}
pvLyrics.oninput=()=>{$('pvCreate').disabled=!pvLyrics.value.trim();};
$('pvAddAudio').onclick=()=>pvAudio.click();
pvAudio.onchange=()=>{
  const file=pvAudio.files[0];
  $('pvAddAudio').querySelector('span').textContent=file?.name||'添加音乐';
  $('pvAddAudio').title=file?'更换音乐':'添加音乐';
  $('pvRemoveAudio').hidden=!file;
};
$('pvRemoveAudio').onclick=()=>{
  pvAudio.value='';pvAudio.onchange();$('pvAddAudio').focus();
};
pvInput.onclose=()=>{
  pvLyrics.value='';pvLyrics.oninput();
  pvAudio.value='';pvAudio.onchange();
  $('pvCreate').onclick=null;
};
$('newLyricPV').onclick=()=>{
  audio.pause();sample.pause();hideMenus();showPVInput();
};
$('lyricPV').onclick=()=>{
  if(!$('loading').hidden)return errorBox('正在读取音频，请稍候');
  if(!song?.audio){openLibrary();return errorBox('请先选择一首歌');}
  audio.pause();sample.pause();hideMenus();
  const start=data.start;
  const clip={title:data.title||song.title,artist:data.artist,audio:song.audio,
    start,end:start+data.duration,aspect:ratio};
  // The editable rows are clip-relative. The PV editor crops the original audio.
  const lines=data.lines.filter(line=>line.text.trim()).map(line=>({
    text:line.text,start:start+line.start,end:start+line.end
  }));
  if(!lines.length)return showPVInput(clip);
  launchPV($('lyricPV'),{...clip,lines});
};
$('importLrc').onclick=()=>$('lrcFile').click();
$('lrcFile').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;
  if(!song)return;
  if(file.size>3*1024**2)return errorBox('字幕文件不能超过 3 MB');
  const token=loadId,body=await file.text();
  if(token!==loadId)return;
  const full=captions(body,file.name.split('.').pop().toLowerCase(),song.duration);
  const imported=clipLines(full,data.start,data.start+data.duration);
  if(!imported.length)return errorBox('所选片段内没有可用的整曲字幕时间戳');
  editedLyrics.set(song.id,full);data.lines=imported;paintLines();
};

let recognitionController, recognized=[];
function openRecognition(){
  if(!song)return;
  if(data.duration>60.001)return errorBox('请先裁剪到 60 秒以内再识别');
  audio.pause();$('transcript').replaceChildren();recognized=[];
  $('recognizeStart').disabled=false;$('recognizeStart').textContent='开始识别';
  $('applyLyrics').hidden=true;$('recognize').showModal();
}
$('asr').onclick=openRecognition;
$('recognize').onclose=()=>recognitionController?.abort();
$('recognizeStart').onclick=async()=>{
  const controller=new AbortController();recognitionController=controller;
  $('recognizeStart').disabled=true;$('applyLyrics').hidden=true;
  $('transcript').textContent='正在本机分析歌声，请稍候…';
  const params=new URLSearchParams({id:song.id,start:data.start,duration:Math.min(60,data.duration),language:$('language').value});
  try{
    const result=await request('/api/transcribe?'+params,{method:'POST',signal:controller.signal});
    if(controller.signal.aborted)return;
    recognized=result.lines;
    $('transcript').replaceChildren();
    for(const line of recognized)$('transcript').append(node('p',stamp(line.start,true)+'　'+line.text));
    if(!recognized.length)$('transcript').textContent='没有识别到清晰的歌声。可以换一个片段，或导入 LRC。';
    $('applyLyrics').hidden=!recognized.length;
  }catch(e){if(!controller.signal.aborted)$('transcript').textContent=e.message;}
  finally{
    if(!controller.signal.aborted){
      $('recognizeStart').disabled=false;$('recognizeStart').textContent='重新识别';
    }
  }
};
$('applyLyrics').onclick=()=>{
  data.lines=structuredClone(recognized);$('recognize').close();paintLines();
};

let sourceTab='桂花音乐';
function listLibrary(){
  $('libFilter').replaceChildren();
  for(const name of ['桂花音乐','上传项','有歌词']){
    $('libFilter').append(button(name,()=>{sourceTab=name;listLibrary();$('libFilter').querySelector('.active')?.focus();},name===sourceTab?'active':''));
  }
  for(const b of $('libFilter').children)b.setAttribute('aria-pressed',String(b.textContent===sourceTab));
  sample.pause();const list=$('songs');list.replaceChildren();
  for(const item of songs){
    if(sourceTab==='有歌词'?!item.lyrics.length:item.id.startsWith('upload-')!==(sourceTab==='上传项'))continue;
    if(!item.title.toLowerCase().includes($('search').value.trim().toLowerCase()))continue;
    const row=node('div',undefined,'track');
    const label=node('div');label.append(node('strong',item.title),node('small',item.artist+(item.lyrics.length?' · 同步歌词':'')));
    const play=button('',async()=>{
      const wasPlaying=!sample.paused&&sample.dataset.id===item.id;
      sample.pause();for(const b of list.querySelectorAll('.listen'))b.replaceChildren(icon('Play'));
      if(wasPlaying)return;
      sample.src=item.audio;sample.dataset.id=item.id;
      try{
        await sample.play();play.replaceChildren(icon('Pause'));
        sample.onended=()=>play.replaceChildren(icon('Play'));
      }catch{errorBox('暂时无法试听这首歌');}
    },'listen');
    play.title='试听 '+item.title;play.append(icon('Play'));
    const choose=button('选择',()=>{if(!selecting){$('library').close();editRange(item,initialRange(item));}},'white');
    row.append(play,img(item.cover),label,node('small',stamp(item.duration)),choose);list.append(row);
  }
  if(!list.children.length)list.append(node('p',sourceTab==='上传项'?'可以从本机上传一首歌曲。':'没有匹配的歌曲。','empty'));
}
function openLibrary(){
  hideMenus();audio.pause();sample.pause();$('search').value='';
  sourceTab='桂花音乐';listLibrary();$('library').showModal();
}
$('library').onclose=()=>{
  sample.pause();
  if(inEditor&&!song&&!selecting&&!document.querySelector('dialog[open]'))closeEditor();
};
$('mobileNew').onclick=$('new').onclick=$('choose').onclick=$('quickSong').onclick=openLibrary;
$('search').oninput=()=>{sample.pause();listLibrary();};
$('clip').onclick=()=>{if(song)editRange(song,{start:data.start,end:data.start+data.duration});};
$('upload').onclick=$('importSong').onclick=()=>{hideMenus();$('audioFile').click();};
$('audioFile').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f||selecting)return;
  if(f.size>200*1024**2)return errorBox('请上传 200 MB 以内的音频');
  if($('library').open)$('library').close();
  const token=loadId;
  audio.pause();
  try{
    selecting=true;errorBox('正在读取本地音频…');
    const item=await request('/api/upload?name='+encodeURIComponent(f.name),{method:'POST',body:f});
    songs.unshift(mediaPath(item));
    if(token!==loadId)return;
    selecting=false;await editRange(item,initialRange(item));
  }catch(e){errorBox(e);}finally{selecting=false;}
};
async function editRange(item,range){
  if(selecting)return;
  const token=loadId;
  selecting=true;audio.pause();sample.pause();
  try{
    const spectrum=await getSpectrum(item);
    if(token!==loadId)return;
    $('toast').hidden=true;
    const result=await trimSong(item,spectrum,range.auto?highlight(item,spectrum,30):range);
    if(result==='back'){openLibrary();return;}
    if(!result)return;
    if(!inEditor){
      inEditor=true;$('shell').hidden=true;$('editor').hidden=false;sizeStage();selectTemplate(data.template);
    }
    await applySong(item,result);
  }catch(e){errorBox(e);}finally{selecting=false;}
}
function setupQuality(){
  const focused=$('qualityMenu').contains(document.activeElement)?document.activeElement?.parentElement?.id:'';
  $('quality').replaceChildren(document.createTextNode((quality===1440?'2K':quality+'p')+'  ·  '+fps+' 帧/秒'),icon('ChevronUp'));
  $('resolution').replaceChildren();$('fps').replaceChildren();
  for(const n of [480,720,1080,1440]){
    $('resolution').append(button(n===1440?'2K':n+'p',()=>{quality=n;setupQuality();},quality===n?'active':''));
  }
  for(const n of [24,30,60]){
    $('fps').append(button(n+' 帧/秒',()=>{fps=n;setupQuality();},fps===n?'active':''));
  }
  for(const item of all('#qualityMenu button'))item.setAttribute('aria-pressed',String(item.classList.contains('active')));
  if(focused)$(focused)?.querySelector('.active')?.focus();
}
function showVideo(entry){
  $('result').src=entry.url;$('download').href=entry.url;$('download').download=entry.title+'.mp4';
  const id=entry.url.match(/^\/visualizer\/exports\/([a-f0-9]{32})\.mp4$/)?.[1];
  $('toSoundtrack').hidden=!id;
  if(id)$('toSoundtrack').href='/soundtrack?panel=captions&source=visualizer/'+id;
  $('done').showModal();
}
$('done').onclose=()=>{$('result').pause();$('result').removeAttribute('src');$('result').load();};
$('make').onclick=async()=>{
  if(!song||$('make').disabled)return;
  audio.pause();hideMenus();$('make').disabled=true;
  const controller=new AbortController();
  const [width,height]=dimensions(quality);
  const snapshot={...data,lines:data.lines.map(l=>({...l}))};
  $('bar').value=0;$('percent').textContent='正在准备画面…';$('making').showModal();
  $('cancel').onclick=()=>controller.abort();
  $('making').oncancel=evt=>{evt.preventDefault();controller.abort();};
  try{
    const result=await exportVideo({
      width,height,fps,duration:data.duration,start:data.start,songId:song.id,
      title:(data.title||song.title)+' · '+data.template.name,
      draw:(canvas,time)=>drawScene(canvas,snapshot,time),
      onProgress:value=>{
        $('bar').value=value;
        $('percent').textContent=value>=.94?'正在合成音频与视频…':'正在渲染画面 '+Math.round(value*100)+'%';
      },
      signal:controller.signal
    });
    $('making').close();showVideo(mediaPath(result));
  }catch(e){
    $('making').close();
    if(e.name!=='AbortError')errorBox(e);
  }finally{$('make').disabled=false;}
};
async function history(){
  try{
    const entries=await request('/api/exports');
    const list=$('exports');list.replaceChildren();
    for(const entry of entries){
      mediaPath(entry);
      const row=node('div',undefined,'track'),label=node('div');
      label.append(node('strong',entry.title),node('small',new Date(entry.created).toLocaleString('zh-CN')));
      const link=node('a','下载 MP4','white');link.href=entry.url;link.download=entry.title+'.mp4';
      const preview=button('播放',()=>{$('history').close();showVideo(entry);},'white');
      row.append(icon('Film'),label,preview,link);list.append(row);
    }
    if(!entries.length)list.append(node('p','导出的视频会出现在这里。','empty'));
    $('history').showModal();
  }catch(e){errorBox(e);}
}
$('myVideos').onclick=document.querySelector('.videos').onclick=history;
$('myFav').onclick=()=>selectTab('收藏');
$('visuals').onclick=()=>selectTab('热门榜单');

async function init(){
  window.lucide.createIcons();
  hero();initRatios();setupQuality();
  for(const tab of ['收藏','热门榜单','精选','免费','歌词视频','节拍律动','节日热点','封面动效','梦幻','赛博朋克']){
    const control=button(tab,()=>selectTab(tab));if(tab==='精选')control.dataset.featured='';$('filters').append(control);
  }
  const [,items]=await Promise.all([loadArt(),request('/api/songs').catch(e=>{errorBox(e);return [];})]);
  songs=items.map(mediaPath);
  if(songId?.startsWith('mix-')){
    try{songs.unshift(mediaPath(await request('/api/mix?id='+encodeURIComponent(songId))))}catch{errorBox('未找到该版混音，请从 Studio 重新打开')}
  }
  picked=items.find(item=>item.id===songId)||songs[0];
  showRecents();selectTab(currentTab);setupRail();
  const preset=templates.find(t=>t.id===new URLSearchParams(location.search).get('template'));
  if(picked&&((songId&&picked.id===songId)||preset))openTemplate(preset||templates[3],picked);
  if(songId&&picked?.id!==songId)errorBox('没有找到这首歌，请从作品库重新选择');
  if(picked)getSpectrum(picked).catch(()=>{});
}
init().catch(error=>{
  errorBox(error);
  $('grid').setAttribute('aria-busy','false');
  $('grid').replaceChildren(button('模板加载失败，重新加载',()=>location.reload(),'white'));
});
