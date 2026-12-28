import {installControls,icon,setPlayback,observeFullscreen,renderIcons} from './controls.js';
import {steadyShot,directorShots,fitRate,wrapWords,arrange,frameAt,atTime,buildShots,captionAt,dims,mediaTime,clamp,timeText} from './beat-plan.js';
import {makeCamera} from './beat-scenes.js';
import {applyHandoff,reserved} from './beat-crew.js';
import {mountCrew} from './beat-crew-panel.js';
import {captions} from './captions.js';
import {exportVideo} from './export.js';
import {mountFilmReview,exportId,restoreFilm} from './film-review.js';

const $=id=>document.getElementById(id);
const player=$('audio'), canvas=$('preview');
const musicTitle=t=>String(t??'').replace(/^(?:写|创作)?一首叫《([^》]+)》的[^·\n]+?(?=\s*·|$)/u,'$1').trim()||'未命名歌曲';
const names=['落日回环','蓝色行星','穿越霓虹','雨夜车窗'];
const state={scene:0,seed:0,ratio:'16:9',density:4,style:0,shots:[],short:1080,lyrics:[]};
let song,selected=-1,until,controller,playingClip,loop=true,rendering=false,raf;
const path=url=>new URL('.'+url,location.href).href;
async function api(endpoint,options){
  const res=await fetch('./api/'+endpoint,options);
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw Error(data?.error||'本地服务未响应');
  return data;
}
function notice(msg){
  const el=$('notice');
  (document.querySelector('dialog[open]')||document.body).append(el);
  el.hidden=false;el.textContent=msg;
  clearTimeout(until);until=setTimeout(()=>el.hidden=true,3600);
}
function make(tag,label){
  const el=document.createElement(tag);
  if(label!=null)el.textContent=label;
  return el;
}
function pressed(el,on){el.setAttribute('aria-pressed',String(on));}
function select(id,index){[...$(id).children].forEach((b,i)=>pressed(b,i===index));}
function tabs(id,values,index,callback){
  select(id,index);
  [...$(id).children].forEach((b,i)=>b.onclick=async()=>{
    if(b.getAttribute('aria-pressed')==='true')return;
    if(await callback(values[i],i)!==false)select(id,i);
  });
}
function freeze(active,label){
  $('editor').inert=active;$('choose').disabled=active;$('save').disabled=active||!song;
  if(!song&&label==='选择一首歌曲开始')$('choose').disabled=false;
  $('loading').setAttribute('aria-busy',String(active&&$('choose').disabled));
  $('loading').hidden=!active;$('loading').textContent=label||'正在分析歌曲';
}
installControls({
  presets:['ratios','sizes','fonts','crewModes','crewScope'],
  commands:['paces','ranges','styles','thumbnails'],
  lists:['songs','exportsList']
});
observeFullscreen($('monitor').parentElement,$('fullscreen'));
function setRatio(ratio){
  state.ratio=ratio;
  [canvas.width,canvas.height]=dims(ratio,576);
  canvas.classList.toggle('portrait',ratio==='9:16'||ratio==='3:4');
  refresh();
}
function confirmReset(shots,changingRange=false){
  const clips=shots.some(s=>s.clip),locks=changingRange&&shots.some(s=>s.locked);
  if(!clips&&!locks)return Promise.resolve(true);
  $('confirmTitle').textContent=changingRange?'重新切分镜头？':'替换当前镜头？';
  $('confirm').querySelector('[value=yes] span').textContent=changingRange?'重新切镜':'确认替换';
  $('confirmReason').textContent=(clips?'已导入的视频会从时间线移除。':'')+(locks?'重新切镜会清除镜头锁定。':'');
  player.pause();
  return new Promise(resolve=>{
    $('confirm').onclose=()=>resolve($('confirm').returnValue==='yes');
    $('confirm').returnValue='';$('confirm').showModal();
  });
}
function dispose(shot){
  const video=shot.clip;
  if(!video)return;
  if(video===playingClip)playingClip=null;
  video.pause();URL.revokeObjectURL(video.src);video.removeAttribute('src');video.load();shot.clip=null;
}
function current(){return state.shots[selected];}
function duration(){return state.end-state.start;}
function songTime(){return clamp(player.currentTime,state.start,state.end);}
function motion(){
  if(!player.paused)player.pause();
  else{
    if(player.currentTime>=state.end-.03||player.currentTime<state.start)jump(state.start);
    player.play().catch(()=>notice('音频无法播放，请换一首歌曲'));
  }
}
function jump(t){
  player.currentTime=clamp(t,state.start,state.end);
  refresh();
}
function markShot(index){
  selected=index;
  const shot=current();
  if(!shot)return;
  $('shotName').textContent='镜头 '+String(index+1).padStart(2,'0')+(steadyShot(shot)?'　低旋转':'');
  [...$('thumbnails').children].forEach((b,i)=>{
    if(i===index)b.setAttribute('aria-current','true');
    else b.removeAttribute('aria-current');
  });
  crew.updateLock(index);reviews.validUndo();
  const strip=$('filmstrip'),button=$('thumbnails').children[index];
  if(button&&strip.scrollWidth>strip.clientWidth){
    const left=button.getBoundingClientRect().left-strip.getBoundingClientRect().left;
    if(left<0||left+button.offsetWidth>strip.clientWidth)
      strip.scrollLeft+=left-strip.clientWidth*.3;
  }
  $('reset').disabled=!shot.clip&&shot.scene===null;
  $('all').disabled=!!shot.clip;
  $('add').title=shot.clip?.dataset.name||'从当前镜头起依次放入本地视频';
  select('styles',shot.clip?-1:shot.scene??state.scene);
}
function refresh(){
  if(!song||!state.shots.length||rendering)return;
  const t=songTime();
  const idx=Math.max(0,atTime(state.shots,t));
  if(idx!==selected)markShot(idx);
  const shot=current();
  if(playingClip!==shot.clip){playingClip?.pause();playingClip=shot.clip;}
  if(shot.clip){
    const clip=shot.clip,span=shot.end-shot.start,src=mediaTime(clip.duration,t-shot.start,span);
    const speed=fitRate(clip.duration,span);
    if(Math.abs(clip.playbackRate-speed)>.001)clip.playbackRate=speed;
    if(!clip.seeking&&Math.abs(clip.currentTime-src)>(player.paused ? .014 : .092))clip.currentTime=src;
    if(!player.paused&&clip.paused&&src<clip.duration-.04)clip.play().catch(()=>{});
    if(player.paused||t>=shot.end)clip.pause();
  }
  paint(canvas,t,shot);
  const relative=t-state.start;
  $('seek').value=relative;
  $('playhead').style.left=relative/duration()*100+'%';
  if(player.paused)reviews.validUndo();
  $('clock').textContent=timeText(relative);
  $('sourceTime').textContent=timeText(t);
  $('nowLine').textContent=captionAt(state.lyrics,t)?.text||'';
}
function tick(){
  if(player.paused||rendering)return;
  if(player.currentTime>=state.end-.006){
    if(loop)player.currentTime=state.start;
    else {player.pause();jump(state.end);return;}
  }
  refresh();raf=requestAnimationFrame(tick);
}
function onPlaying(){
  cancelAnimationFrame(raf);
  const stopped=player.paused;
  setPlayback($('play'),!stopped);
  if(stopped){playingClip?.pause();refresh();}else tick();
}
player.onplay=player.onpause=onPlaying;
player.onended=()=>{if(loop&&!rendering){jump(state.start);motion();}};
$('play').onclick=canvas.onclick=motion;
$('repeat').onclick=()=>pressed($('repeat'),loop=!loop);
pressed($('repeat'),loop);
$('seek').oninput=()=>jump(+$('seek').value+state.start);
$('prev').onclick=()=>jump(state.shots[Math.max(0,selected-1)].start);
$('next').onclick=()=>jump(state.shots[(selected+1)%state.shots.length].start);
document.addEventListener('keydown',e=>{
  if($('editor').inert||document.querySelector('dialog[open]')||e.defaultPrevented||e.isComposing||e.target.closest('input,textarea,select,button,a,summary,video,[contenteditable]')||e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.code==='Space'){e.preventDefault();if(!e.repeat)motion();}
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();jump(songTime()+(e.key==='ArrowLeft'?-.25:.25));}
});

// The same draw call drives timeline thumbnails, playback and every exported frame.
let camera;
try{camera=makeCamera();}catch(e){console.warn('WebGL',e);}
function sky(ctx,w,h,f){
  if(camera){ctx.drawImage(camera(w,h,f),0,0);return;}
  // Native canvas fallback for older devices.
  const colors=[['#302233','#fc835b'],['#161839','#50a7ed'],['#180d38','#f13271'],['#182248','#8465a9']][f.scene];
  const bg=ctx.createLinearGradient(0,0,0,h);
  bg.addColorStop(0,colors[0]);bg.addColorStop(.48,colors[1]);bg.addColorStop(1,'#070b1e');
  ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
  ctx.save();ctx.translate(w*(.5+(steadyShot(f) ? .0225 : .09)*Math.sin(f.tm*.51+f.lens)),h*.43);
  for(let n=0;n<18;n++){
    const z=(n+f.tm*.92)%18/18;
    ctx.strokeStyle='rgba(255,255,255,'+Math.sin(z*Math.PI)*.6+')';
    ctx.lineWidth=1+f.kick;ctx.beginPath();ctx.ellipse(0,0,z*h*.65,z*h*.53,f.tm*(steadyShot(f) ? .069 : .23)+z*3,0,2*Math.PI);ctx.stroke();
  }
  ctx.restore();
}
function cover(ctx,media,w,h){
  const scale=Math.max(w/media.videoWidth,h/media.videoHeight);
  const dw=media.videoWidth*scale,dh=media.videoHeight*scale;
  ctx.drawImage(media,(w-dw)/2,(h-dh)/2,dw,dh);
}
function paint(target,t,shot,thumb=false,plan=state){
  const ctx=target.getContext('2d',{alpha:false}),w=target.width,h=target.height;
  const f=frameAt(plan,t);
  if(shot.clip?.readyState>=2)cover(ctx,shot.clip,w,h);
  else sky(ctx,w,h,f);
  if(thumb||state.style===2)return;
  const line=captionAt(state.lyrics,t);
  if(!line)return;
  const echo=state.style===1;
  const unit=Math.min(w,h);
  const grad=ctx.createLinearGradient(0,h*.62,0,h);
  grad.addColorStop(0,'transparent');grad.addColorStop(1,'#0206179c');
  ctx.fillStyle=grad;ctx.fillRect(0,0,w,h);
  const fade=clamp((t-line.start)*8,0,1)*clamp((line.end-t)*5,0,1);
  const rows=wrapWords(line.text,echo?(w<h?8:13):(w<h?12:22));
  const px=unit*(echo ? .075 : .043)*(w<h?1.19:1);
  ctx.save();
  ctx.translate(w*.5,h*(w<h?.765:.827)+(1-fade)*unit*.008);
  ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.font=(echo?'800 ':'600 ')+px+'px "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif';
  ctx.letterSpacing=(px*(echo ? .07 : .11))+'px';
  ctx.shadowColor='#0008';ctx.shadowBlur=px*.24;
  rows.forEach((label,i)=>{
    const y=(i-(rows.length-1)*.5)*px*1.45;
    if(echo){
      ctx.save();const mag=1+f.kick*.028;ctx.scale(mag,mag);
      ctx.fillStyle='#ffd79f';ctx.globalAlpha=.26*fade;
      ctx.fillText(label,0,y+px*(.08+f.kick*.22),w*.88);
      ctx.fillStyle='#fff9ee';ctx.globalAlpha=fade;ctx.fillText(label,0,y,w*.88);
      ctx.restore();
    }else{
      ctx.fillStyle='#fffdf5';ctx.globalAlpha=fade;
      ctx.fillText(label,0,y,w*.87);
    }
  });
  ctx.restore();
}
function swatches(){
  for(const [i,title] of names.entries()){
    const button=make('button'),pic=make('canvas');
    pic.width=210;pic.height=150;
    sky(pic.getContext('2d'),210,150,{scene:i,tm:31.7,lens:0,u:.4,energy:.6,kick:0});
    button.append(pic,make('span',title));$('styles').append(button);
    button.onclick=async()=>{
      const shot=current();
      if(!await confirmReset([shot]))return;
      dispose(shot);if(shot.scene!==i)delete shot.steady;shot.scene=i;shot.locked=true;
      markShot(selected);thumbnail(selected);refresh();
    };
  }
}
const reviews=mountFilmReview({api,state,songId:()=>song?.id,names,notice,
  preview(target,time,variant){
    const plan={...state,shots:variant};
    const shot=variant[Math.max(0,atTime(variant,time))];
    paint(target,time,shot,false,plan);
  },
  applyCut(at){player.pause();crew.clear();timeline();jump(at+.00001);}
});
const crew=mountCrew({state,player,names,sky,getIndex:()=>selected,timeline,refresh,jump,tabs,notice});
for(const pin of ['crewLock','crewPin'])$(pin).addEventListener('click',reviews.validUndo);
function thumbnail(i){
  const shot=state.shots[i],t=shot.start+(shot.end-shot.start)*.45;
  const target=$('thumbnails').children[i].firstChild;
  paint(target,t,shot,true);
}
function timeline(){
  const total=duration();
  $('thumbnails').replaceChildren();
  $('seek').max=total;
  $('cutCount').textContent=state.shots.length+' 镜';
  const narrow=state.shots.length>20;
  const widthNeeded=state.shots.length*47;
  $('thumbnails').style.minWidth=widthNeeded+'px';
  $('track').classList.toggle('long',widthNeeded>$('filmstrip').clientWidth);
  $('filmstrip').scrollLeft=0;
  const cache=new Map();
  state.shots.forEach((s,i)=>{
    const b=make('button'),pic=make('canvas');
    pic.width=narrow?96:210;pic.height=narrow?60:112;
    b.setAttribute('aria-label','镜头 '+(i+1)+' · '+timeText(s.start));
    b.title=b.getAttribute('aria-label');
    b.style.width=(s.end-s.start)/total*100+'%';
    b.append(pic);
    if(!narrow)b.append(make('span',String(i+1).padStart(2,'0')));
    $('thumbnails').append(b);
    crew.updateLock(i);
    b.onclick=()=>jump(s.start+.00001);
    if(s.steady&&!steadyShot(s))delete s.steady;
    const key=[s.scene??state.scene,s.lens,steadyShot(s)].join('-');
    if(narrow&&!s.clip&&cache.has(key))pic.getContext('2d').drawImage(cache.get(key),0,0);
    else {thumbnail(i);if(!s.clip)cache.set(key,pic);}
  });
  const wave=$('wave'),g=wave.getContext('2d');
  wave.width=Math.max(600,Math.floor(wave.getBoundingClientRect().width*2));
  const width=wave.width;
  for(let x=1;x<width;x+=6){
    const t=state.start+x/width*total;
    const samples=state.trace?.frames[Math.floor(t*state.trace.fps)]||[96];
    const level=2+samples.reduce((a,b)=>a+b,0)/samples.length/255*52;
    g.fillStyle='#b4d969';g.fillRect(x,48-level,3,level*2);
  }
  g.fillStyle='#ffffff44';
  for(const beat of state.map.beats){
    if(beat<state.start||beat>=state.end)continue;
    g.fillRect(Math.round((beat-state.start)*width/total),0,1.7,96);
  }
  markShot(Math.max(0,atTime(state.shots,songTime())));
}
new ResizeObserver(()=>{
  const el=$('filmstrip');
  $('track').classList.toggle('long',el.scrollWidth>el.clientWidth);
}).observe($('filmstrip'));
function setRange(r){
  player.pause();crew.clear();reviews.clear();
  state.shots.forEach(dispose);
  state.start=r.start;state.end=r.end;
  state.explicit=r.cuts;
  state.shots=directorShots(r.start,r.end,r.cuts,state.seed)||buildShots(state.map,r.start,r.end,state.density,state.seed);
  select('paces',r.cuts?-1:[8,4,2].indexOf(state.density));
  arrange(state.shots,state.lyrics,state.trace);
  if(r.original)state.shots=r.original.map(s=>({...s,clip:null}));
  else if(r.cuts)applyHandoff(state.shots,r.crew,r.crewLocks);
  $('duration').textContent=duration().toFixed(2)+' s';
  $('rangeLabel').textContent=timeText(r.start)+' — '+timeText(r.end);
  $('editTime').querySelector('span').textContent=r.label==='自定义'?'编辑选段':'自定义';
  select('ranges',state.ranges.indexOf(r));
  selected=-1;
  timeline();jump(r.start);
}
function buildRanges(preferred){
  const end=Math.floor(song.duration*1000)/1000;
  const ranges=state.map.highlights.filter(r=>r.start>=0&&r.start<r.end&&r.end<=end+.001).slice(0,4);
  const q=new URLSearchParams(location.search),startAt=+q.get('start'),endAt=+q.get('end');
  if(q.get('song')===song.id&&startAt>=0&&endAt>startAt&&endAt<=end+.001){
    const cuts=q.get('cuts');
    const valid=directorShots(startAt,Math.min(end,endAt),cuts);
    ranges.unshift({label:valid?'导演试排':'导演选段',start:startAt,end:Math.min(end,endAt),cuts:valid?cuts:null,crew:valid?q.get('crew'):null,crewLocks:valid?q.get('crewLocks'):null});
  }
  if(end>30&&!ranges.length)ranges.push({label:'前 30 秒',start:0,end:30});
  ranges.push({label:'整首',start:0,end});
  state.ranges=ranges;
  $('ranges').replaceChildren();
  for(const r of ranges){
    const item=make('button',r.label);
    item.onclick=async()=>{
      if(r.start===state.start&&r.end===state.end&&(r.cuts||null)===(state.explicit||null))return jump(r.start);
      if(await confirmReset(state.shots,true))setRange(r);
    };
    $('ranges').append(item);
  }
  setRange(ranges[preferred]||ranges[0]);
}


function waitFor(el,event,signal){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(fail,12000);
    function cleanup(){
      clearTimeout(timer);el.removeEventListener(event,ok);el.removeEventListener('error',fail);
      signal?.removeEventListener('abort',fail);
    }
    function ok(){cleanup();resolve();}
    function fail(){cleanup();reject(Error('素材读取失败，请换用浏览器支持的音视频'));}
    el.addEventListener(event,ok);el.addEventListener('error',fail);signal?.addEventListener('abort',fail);
  });
}
async function getClip(file){
  const video=make('video');
  video.preload='auto';video.muted=true;video.playsInline=true;
  try{
    const ready=waitFor(video,'loadeddata');
    video.dataset.name=file.name;video.src=URL.createObjectURL(file);
    await ready;
    if(!Number.isFinite(video.duration)||video.duration<.1||!video.videoWidth)throw Error('没有有效视频画面');
    video.onseeked=()=>{if(!rendering&&player.paused&&video===playingClip)refresh();};
    return video;
  }catch(e){dispose({clip:video});throw e;}
}
$('add').onclick=()=>{player.pause();$('videoIn').click();};
$('videoIn').onchange=async event=>{
  const files=Array.from(event.target.files);
  event.target.value='';
  if(!files.length)return;
  const targets=state.shots.slice(selected,selected+files.length);
  if(targets.length<files.length)return notice('所选视频数量超出剩余镜头数');
  if(files.length>24)return notice('每次最多导入 24 段视频');
  if(!await confirmReset(targets))return;
  freeze(true,'正在读取本地视频');
  const clips=[];
  try{
    for(const file of files)clips.push(await getClip(file));
    targets.forEach((s,i)=>{dispose(s);delete s.steady;s.clip=clips[i];s.locked=false;thumbnail(selected+i);crew.updateLock(selected+i);});
    markShot(selected);refresh();
  }catch(e){clips.forEach(clip=>dispose({clip}));notice(e.message);}
  finally{freeze(false);}
};
$('reset').onclick=async()=>{
  const s=current();if(!await confirmReset([s]))return;
  dispose(s);delete s.steady;s.scene=null;s.locked=false;markShot(selected);thumbnail(selected);refresh();
};
$('all').onclick=()=>{
  crew.clear();
  const scene=current().scene??state.scene;
  for(const s of state.shots){
    if(reserved(s)){if(s.scene===null)s.scene=state.scene;}
    else s.scene=null;
  }
  state.scene=scene;
  timeline();refresh();
};
$('arrange').onclick=()=>{
  crew.clear();arrange(state.shots,state.lyrics,state.trace);
  timeline();refresh();
};
$('remix').onclick=()=>{
  crew.clear();state.seed=(state.seed+1)%12;
  const next=directorShots(state.start,state.end,state.explicit,state.seed)||buildShots(state.map,state.start,state.end,state.density,state.seed);
  state.shots.forEach((s,i)=>{if(!reserved(s))s.lens=next[i].lens;});
  timeline();refresh();
};
$('subs').onclick=()=>{player.pause();$('lyricIn').click();};
$('lyricIn').onchange=async event=>{
  const file=event.target.files[0];
  event.target.value='';
  if(!file)return;
  if(file.size>2e6)return notice('字幕文件请控制在 2 MB 以内');
  try{
    const rows=captions(await file.text(),file.name.split('.').at(-1).toLowerCase(),song.duration);
    if(!rows.length)throw Error('字幕文件没有可用时间轴');
    state.lyrics=rows;
    if(state.style===2)state.style=0;
    select('fonts',state.style);
    refresh();notice('已导入 '+rows.length+' 行字幕');
  }catch(e){notice(e.message);}
};
$('editTime').onclick=()=>{
  player.pause();
  $('start').value=state.start.toFixed(3);$('end').value=state.end.toFixed(3);
  $('start').max=$('end').max=song.duration.toFixed(3);$('range').showModal();$('start').focus();$('start').select();
};
$('custom').onsubmit=async e=>{
  e.preventDefault();
  const start=+$('start').value,end=+$('end').value;
  if(start<0||end>song.duration+.001||end-start<1)return notice('选段至少 1 秒，且不能超出原曲');
  $('range').close();
  if(await confirmReset(state.shots,true))setRange({start,end,label:'自定义'});
};
const ratios=['16:9','9:16','1:1'];
const handoffRatio=new URLSearchParams(location.search).get('ratio');
if(['4:3','3:4'].includes(handoffRatio)){
  ratios.push(handoffRatio);$('ratios').append(make('button',handoffRatio));
}
tabs('ratios',ratios,0,setRatio);
tabs('fonts',[0,1,2],0,style=>{
  if(style!==2&&!state.lyrics.length){notice('请先导入带时间的歌词字幕');return false;}
  state.style=style;refresh();
});
tabs('paces',[8,4,2],1,async density=>{
  if(!await confirmReset(state.shots,true))return false;
  const t=songTime();
  crew.clear();state.density=density;state.explicit=null;
  state.shots.forEach(dispose);
  const old=state.shots;
  state.shots=buildShots(state.map,state.start,state.end,density,state.seed);
  for(const s of state.shots)s.scene=old[Math.max(0,atTime(old,(s.start+s.end)/2))].scene;
  timeline();jump(t);
});
function configure(){
  const [w,h]=dims(state.ratio,state.short);
  $('outputTitle').textContent=reviews.validUndo()?'导出新版':'导出 MP4';
  $('format').textContent=w+' × '+h+'　'+duration().toFixed(2)+' s';
}
tabs('sizes',[720,1080],1,short=>{state.short=short;configure();});
function output(page){
  for(const part of ['done','settings','busy'])$(part).hidden=page!==part;
  $('output').querySelector('h2 .close').disabled=page==='busy';
  $('output').scrollTop=0;
  if($('output').open)$(page==='busy'?'cancel':page==='settings'?'render':'movie').focus({preventScroll:true});
}
function showResult(entry,title,saved=null,info=null){
  $('download').href=$('movie').src=path(entry.url);
  $('download').download=title.replace(/[\\/:?<>|*"]/g,'_')+'.mp4';
  output('done');reviews.open(entry,saved,info);
}
$('history').onclick=async()=>{
  player.pause();const list=$('exportsList');list.textContent='读取中…';list.setAttribute('aria-busy','true');$('exports').showModal();
  try{
    const items=await api('exports');
    list.replaceChildren();
    for(const entry of items.sort((a,b)=>String(b.created).localeCompare(String(a.created)))){
      if(!/^\/exports\/[a-f0-9]{32}\.mp4$/.test(entry.url))continue;
      const line=make('button'),title=musicTitle(entry.title);
      line.append(icon('Film'),make('span',title),make('small',String(entry.created||'').slice(5,16).replace('T',' ')),icon('ChevronRight'));
      line.onclick=()=>{$('exports').close();showResult(entry,title);$('output').showModal();};
      list.append(line);
    }
    if(!list.childElementCount)list.textContent='还没有导出的成片';
  }catch(e){list.textContent=e.message;}
  finally{list.removeAttribute('aria-busy');}
};
$('save').onclick=()=>{
  player.pause();reviews.reset();output('settings');configure();$('output').showModal();
};
$('output').oncancel=e=>{if(rendering||reviews.isBusy())e.preventDefault();};
$('output').onclose=()=>{
  reviews.reset();
  $('movie').pause();$('movie').removeAttribute('src');$('movie').load();
};
$('cancel').onclick=()=>{
  if(!controller||$('cancel').disabled)return;
  $('cancel').disabled=true;
  $('cancel').querySelector('span').textContent='取消中…';
  controller.abort();
};
$('render').onclick=async()=>{
  if(rendering)return;
  rendering=true;
  controller=new AbortController();
  const {signal}=controller;
  const [width,height]=dims(state.ratio,state.short);
  const saved=reviews.snapshot();
  const title=song.title+' · '+(saved.parentId?'导演组修订':state.explicit?'导演试排':state.ratio==='9:16'?'竖版':'节拍 MV');
  $('cancel').disabled=false;
  $('cancel').querySelector('span').textContent='取消导出';
  $('step').textContent='准备画面';
  $('percent').textContent='0%';
  $('busy').querySelector('progress').value=0;
  output('busy');
  try{
    const entry=await exportVideo({width,height,fps:24,start:state.start,duration:duration(),
      songId:song.id,title,signal,onProgress(value){
        $('step').textContent=value>=.94?'正在合成原曲':'绘制镜头';
        $('percent').textContent=Math.floor(value*100)+'%';
        $('busy').querySelector('progress').value=value;
        if(value>=.94)$('cancel').disabled=true;
      },
      async draw(target,relative){
        const t=state.start+relative;
        const shot=state.shots[Math.max(0,atTime(state.shots,t))],video=shot.clip;
        if(video){
          video.pause();
          const position=mediaTime(video.duration,t-shot.start,shot.end-shot.start);
          if(video.seeking)await waitFor(video,'seeked',signal);
          if(Math.abs(video.currentTime-position)>.001){
            const wait=waitFor(video,'seeked',signal);video.currentTime=position;await wait;
          }
          if(video.readyState<2)throw Error('镜头读取失败，请重新导入视频');
        }
        paint(target,t,shot);
      }});
    showResult(entry,title,saved);
  }catch(e){
    output('settings');if(!signal.aborted)notice(e.message);
  }finally{
    controller=null;rendering=false;refresh();
  }
};

async function load(item,preselect=0,restoring=false){
  if(!item||!(item.duration>0)||!item.audio)throw Error('请先选择可用的音频');
  if(!await confirmReset(state.shots,true))return;
  player.pause();freeze(true);
  try{
    const id=encodeURIComponent(item.id);
    const [map,trace]=await Promise.all([api('beatmap?id='+id),api('spectrum?id='+id).catch(()=>null)]);
    const ready=waitFor(player,'loadedmetadata');
    player.src=path(item.audio);await ready;
    state.map=map;state.trace=trace;song={...item,title:musicTitle(item.title)};
    $('name').textContent=song.title;
    $('bpm').textContent=map.bpm?Number(map.bpm.toFixed(1))+' BPM':'自由节奏';
    state.lyrics=song.lyrics||[];state.style=state.lyrics.length?0:2;
    select('fonts',state.style);buildRanges(preselect);
    const url=new URL(location.href);
    if(url.searchParams.get('song')!==item.id)for(const k of ['start','end','cuts','ratio','crew','crewLocks'])url.searchParams.delete(k);
    if(!restoring)url.searchParams.delete('film');
    url.searchParams.set('song',item.id);url.searchParams.delete('part');
    history.replaceState(null,'',url);
    if(!camera)notice('当前设备使用轻量画面');
  }catch(e){
    if(song)player.src=path(song.audio);
    throw e;
  }finally{freeze(!song,'选择一首歌曲开始');}
}
async function choose(){
  player.pause();
  $('library').showModal();
  const list=$('songs');
  list.textContent='读取中…';list.setAttribute('aria-busy','true');
  try{
    const data=await api('songs');
    list.replaceChildren();
    for(const item of data){
      const b=make('button');
      b.append(icon('Music2'),make('span',musicTitle(item.title)),icon('ChevronRight'));
      if(item.id===song?.id)b.setAttribute('aria-current','true');
      b.onclick=async()=>{
        $('library').close();try{await load(item);}catch(e){notice(e.message);}
      };
      list.append(b);
    }
    if(!list.childElementCount)list.textContent='暂无歌曲，请导入音频';
  }catch(e){list.textContent=e.message;}
  finally{list.removeAttribute('aria-busy');}
}
$('choose').onclick=choose;
$('library').onclose=()=>{if(!song)$('choose').disabled=false;};
$('upload').onclick=()=>$('audioIn').click();
$('audioIn').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';
  if(!file)return;
  $('library').close();freeze(true,'正在导入音乐');
  try{const item=await api('upload?name='+encodeURIComponent(file.name),{method:'POST',body:file});await load(item);}
  catch(ex){notice(ex.message);}
  finally{freeze(!song,'选择一首歌曲开始');$('choose').disabled=false;}
};
document.querySelectorAll('.close').forEach(el=>el.onclick=()=>el.closest('dialog').close());
window.addEventListener('pagehide',()=>{player.pause();$('movie').pause();});
async function boot(){
  swatches();renderIcons();
  const query=new URLSearchParams(location.search),id=query.get('song');
  const film=query.get('film');
  if(/^[a-f0-9]{32}$/.test(film)){
    try{
      const items=await api('exports');
      const entry=items.find(item=>exportId(item.url)===film);
      if(!entry)throw Error('找不到这版成片');
      const data=await api('film?id='+film);
      const range=restoreFilm(data.timeline);
      if(range){
        try{
          const item=await api('mix?id='+encodeURIComponent(data.timeline.songId));
          await load(item,0,true);
          if(range.end<=song.duration+.001){
            if(!ratios.includes(range.ratio)){
              ratios.push(range.ratio);$('ratios').append(make('button',range.ratio));
              tabs('ratios',ratios,ratios.indexOf(range.ratio),setRatio);
            }
            setRatio(range.ratio);select('ratios',ratios.indexOf(range.ratio));
            state.style=range.style;select('fonts',state.style);
            setRange(range);
          }
        }catch{data.sourceUnavailable=true;freeze(!song,'选择一首歌曲开始');}
      }else freeze(true,'选择一首歌曲开始');
      showResult(entry,musicTitle(entry.title),null,data);$('output').showModal();
      return;
    }catch(e){notice(e.message);}
  }
  const ratioIndex=ratios.indexOf(query.get('ratio'));
  if(ratioIndex>=0){setRatio(query.get('ratio'));select('ratios',ratioIndex);}
  try{
    if(id)await load(await api('mix?id='+encodeURIComponent(id)),Number(query.get('part')||0));
    else await choose();
  }catch(e){
    $('choose').disabled=false;await choose();notice(e.message);
  }
}
void boot();
