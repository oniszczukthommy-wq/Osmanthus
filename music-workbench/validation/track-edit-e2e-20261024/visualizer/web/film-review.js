import {icon,navigateGroup,observeFullscreen} from './controls.js';
import {timeText,steadyShot,dims} from './beat-plan.js';

const filmId=/^[a-f0-9]{32}$/;
const angle=(s)=>Number.isInteger(s?.scene)&&s.scene>=0&&s.scene<4&&
  Number.isInteger(s.lens)&&s.lens>=0&&s.lens<6&&
  (s.steady===undefined||s.steady===false||steadyShot(s));
const sameTime=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<.00001;
export const exportId=url=>/^\/exports\/([a-f0-9]{32})\.mp4$/.exec(url)?.[1];

export function filmTimeline(state,songId){
  const {start,end,ratio,style,shots}=state;
  return {songId,ratio,style,start,end,shots:shots.map(s=>({
    start:s.start,end:s.end,scene:s.scene??state.scene,lens:s.lens,
    locked:!!s.locked,clip:!!s.clip,...(steadyShot(s)?{steady:true}:{})
  }))};
}
export function validTimeline(t){
  return !!(typeof t?.songId==='string'&&t.songId.length&&['16:9','9:16','1:1','3:4','4:3'].includes(t.ratio)&&
    [0,1,2].includes(t.style)&&t.start>=0&&t.end>t.start&&Array.isArray(t.shots)&&t.shots.length&&
    t.shots.every((s,i)=>angle(s)&&typeof s.locked==='boolean'&&typeof s.clip==='boolean'&&
      s.end>s.start&&sameTime(s.start,i?t.shots[i-1].end:t.start))&&sameTime(t.shots.at(-1).end,t.end));
}

export function matchesFilm(t,state,songId){
  if(!validTimeline(t)||songId!==t.songId||t.ratio!==state.ratio||t.style!==state.style||
     !sameTime(t.start,state.start)||!sameTime(t.end,state.end)||t.shots.length!==state.shots.length)return false;
  return t.shots.every((r,i)=>{
    const s=state.shots[i];
    return sameTime(s.start,r.start)&&sameTime(s.end,r.end)&&r.scene===(s.scene??state.scene)&&
      r.lens===s.lens&&steadyShot(r)===steadyShot(s)&&r.locked===!!s.locked&&r.clip===!!s.clip;
  });
}

// Rebuild only generated shots in a fresh tab. Local clips belong to the open editor.
export function restoreFilm(t){
  if(!validTimeline(t)||t.shots.some(s=>s.clip))return null;
  return {label:'审片原版',start:t.start,end:t.end,style:t.style,ratio:t.ratio,
    cuts:t.shots.slice(1).map(s=>s.start.toFixed(4)).join(',')||'single',
    original:t.shots,crew:t.shots.map(s=>s.scene+'.'+s.lens).join(','),
    crewLocks:t.shots.map(s=>s.locked?'1':'0').join('')};
}

export function shotNumber(id,t){
  if(typeof id!=='string'||!/^shot-[1-9]\d*$/.test(id))return -1;
  const i=Number(id.slice(5))-1;
  return i<t.shots.length?i:-1;
}
const actionable=issue=>issue&&(!('status' in issue)||issue.status==='accepted');
const reviewLabels={accepted:'可修改',manual:'待确认',rejected:'复核驳回'};
const roleNames={review:'成片审片',director:'分镜导演',camera:'摄影美术'};
export function evidenceSummary(e){
  if(!e||!Array.isArray(e.cuts)||!Array.isArray(e.black)||!Array.isArray(e.still))return '';
  const cuts=e.cuts.filter(c=>Number.isFinite(c.observed)).length;
  return [e.cuts.length?'检测到 '+cuts+' / '+e.cuts.length+' 处切镜':'单镜',
    '疑似黑帧 '+e.black.length+' 段','疑似静止 '+e.still.length+' 段',
    ...(e.hasAudio===false?['缺少音轨']:Number.isFinite(e.audioStartDeltaMs)?['音画起点相差 '+Math.abs(e.audioStartDeltaMs)+' ms']:[])].join('，');
}
export function filmChanges(t,report){
  if(!validTimeline(t)||report?.verdict!=='revise'||!Array.isArray(report.changes)||
     report.evidence?.flags?.length||
     !Array.isArray(report.issues))return [];
  const available=[];
  for(const change of report.changes){
    const i=shotNumber(change?.id,t),s=t.shots[i];
    if(!s||s.locked||s.clip||!angle(change)||(change.scene===s.scene&&change.lens===s.lens&&steadyShot(change)===steadyShot(s)))continue;
    if(report.changes.filter(x=>x?.id===change.id).length!==1)continue;
    const blocked=[...(report.evidence?.silence||[]),...(report.evidence?.black||[])];
    // Issue timestamps belong to the exported film, not to the original song.
    if(!report.issues.some(x=>x?.id===change.id&&actionable(x)&&Number.isFinite(x.at)&&x.at>=0&&
        x.at<=t.end-t.start&&x.at+t.start>=s.start-.05&&x.at+t.start<s.end+.05&&
        !blocked.some(b=>b.start<=x.at&&x.at<b.end)))continue;
    available.push(change);
  }
  return available;
}
export function applyFilm(state,songId,t,report,picked){
  if(!matchesFilm(t,state,songId))return null;
  const changes=filmChanges(t,report).filter(c=>picked.has(c.id));
  if(!changes.length||changes.length!==picked.size)return null;
  const before=changes.map(c=>{
    const shot=state.shots[shotNumber(c.id,t)];
    return {shot,scene:shot.scene,lens:shot.lens,steady:shot.steady};
  });
  for(const [i,c] of changes.entries()){
    before[i].shot.scene=c.scene;
    before[i].shot.lens=c.lens;
    if(steadyShot(c))before[i].shot.steady=true;
    else delete before[i].shot.steady;
  }
  const updated=filmTimeline(state,songId);
  let active=true;
  const current=id=>active&&matchesFilm(updated,state,id)&&before.every(r=>state.shots.includes(r.shot));
  return {updated,current,at:before[0].shot.start,count:changes.length,undo(id){
    if(!current(id))return false;
    for(const {shot,scene,lens,steady} of before){
      Object.assign(shot,{scene,lens});
      if(steady===undefined)delete shot.steady;
      else shot.steady=steady;
    }
    active=false;
    return true;
  }};
}

function cameraName({scene,lens,steady}){
  if(steady&&scene===2&&lens===0)return '机位 01（低旋转）';
  if(scene===2)return '旋转机位 '+String(lens+1).padStart(2,'0');
  if(scene===3)return ['远景','中远景','中景','近景','低角度远景','低角度中远景'][lens];
  return ['正面推进','右侧推进','左侧推进','近景拉远','侧面近景','全景拉远'][lens];
}
const $=id=>document.getElementById(id);
function node(tag,text,cls){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text!=null)el.textContent=text;
  return el;
}
const label=i=>'镜头 '+String(i+1).padStart(2,'0');
const link=id=>'./beat-mv.html?film='+id;
const post=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

// The editor knows when captions are scheduled. It cannot infer word onsets from them.
export function captionEvidence(lyrics,t,at){
  if(!Array.isArray(lyrics)||!lyrics.length||!Number.isFinite(at)||t.style===2)return null;
  const moment=t.start+at;
  const rows=lyrics.filter(l=>l.end>t.start&&l.start<t.end);
  const active=rows.find(l=>l.start<=moment&&l.end>moment);
  const left=active||rows.filter(l=>l.end<=moment).at(-1);
  const right=active||rows.find(l=>l.start>moment);
  if(!left||!right)return null;
  const start=Math.max(0,(active?left.start:left.end)-t.start);
  const end=Math.min(t.end-t.start,(active?right.end:right.start)-t.start);
  return {start,end,gap:!active};
}

function readable(text){
  return String(text).replace(/lens\s*([0-5])\b/gi,(_,x)=>'机位 '+String(+x+1).padStart(2,'0'))
    .replace(/shot-(\d+)/gi,(_,x)=>'第 '+Number(x)+' 镜').replace(/steady低旋转/g,'低旋转');
}

// The song timeline has an absolute offset. The exported MP4 starts at zero.
export function filmCells(t,issues=[]){
  if(!validTimeline(t)||t.shots.length>12)return [];
  return t.shots.map((s,i)=>{
    const id='shot-'+(i+1),start=s.start-t.start,end=s.end-t.start;
    const issue=issues.find(x=>x.id===id&&x.status!=='rejected'&&x.at>=start&&x.at<end);
    return {id,start,midpoint:(start+end)/2,seek:issue?.at??Math.min(start+.06,(start+end)/2)};
  });
}

// Use a separate muted decoder. Thumbnail generation must not move the
// playback head. Even if decoding fails, the numbered shortcuts work.
function mountStrip(movie,t,issues,seek){
  const strip=$('filmStrip'),cells=filmCells(t,issues);
  if(cells.length<2||!movie.src)return ()=>{};
  strip.hidden=false;
  const probe=document.createElement('video');
  probe.muted=true;probe.playsInline=true;probe.preload='auto';
  const drawings=[];
  const buttons=cells.map(({seek:at},i)=>{
    const btn=node('button'),canvas=node('canvas');
    if(issues?.some(issue=>issue.id===cells[i].id&&issue.status!=='rejected')){
      btn.classList.add('noted');
      const flag=icon('ScanEye');flag.classList.add('film-marker');btn.append(flag);
    }
    canvas.width=288;canvas.height=162;canvas.setAttribute('aria-hidden','true');
    btn.type='button';btn.title=label(i)+'　'+timeText(at);
    btn.setAttribute('aria-label',btn.title);
    btn.append(canvas,node('span',String(i+1).padStart(2,'0')));
    btn.onclick=()=>seek(at);
    drawings.push(canvas);strip.append(btn);
    return btn;
  });
  let previous=-1,index=0;
  function follow(){
    const active=cells.findLastIndex(s=>s.start<=movie.currentTime+.0001);
    if(active===previous||active<0)return;
    previous=active;
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===active)));
    const a=buttons[active].getBoundingClientRect(),b=strip.getBoundingClientRect();
    if(a.left<b.left||a.right>b.right)strip.scrollLeft+=a.left-b.left-(b.width-a.width)/2;
  }
  const step=e=>navigateGroup(e,buttons,true);
  strip.addEventListener('keydown',step);
  movie.addEventListener('timeupdate',follow);
  movie.addEventListener('seeking',follow);
  follow();
  function finish(){
    clearTimeout(timer);
    probe.onloadedmetadata=probe.onseeked=probe.onerror=null;
    if(probe.hasAttribute('src')){probe.removeAttribute('src');probe.load();}
  }
  probe.onloadedmetadata=()=>{probe.currentTime=cells[0].midpoint;};
  probe.onseeked=()=>{
    const canvas=drawings[index],w=probe.videoWidth,h=probe.videoHeight;
    if(!w||!h||!canvas)return finish();
    const scale=Math.max(canvas.width/w,canvas.height/h);
    canvas.getContext('2d')?.drawImage(probe,(canvas.width-w*scale)/2,(canvas.height-h*scale)/2,w*scale,h*scale);
    if(++index===cells.length)return finish();
    probe.currentTime=cells[index].midpoint;
  };
  probe.onerror=finish;
  const timer=setTimeout(finish,15000);
  probe.src=movie.src;
  return ()=>{
    finish();
    strip.removeEventListener('keydown',step);
    movie.removeEventListener('timeupdate',follow);
    movie.removeEventListener('seeking',follow);
    strip.hidden=true;strip.replaceChildren();
  };
}


// A trial always runs on a copy of the validated camera track. The MP4 is
// the sole audio clock. Imported footage and locked shots never get repainted.
export function trialShots(t,state,change){
  if(!validTimeline(t)||!angle(change)||!state?.shots||!matchesFilm(t,state,t.songId))return null;
  const i=shotNumber(change.id,t),s=state.shots[i];
  if(!s||s.clip||s.locked||t.shots[i].locked||t.shots[i].clip)return null;
  const shots=state.shots.map(shot=>({...shot}));
  shots[i].scene=change.scene;
  shots[i].lens=change.lens;
  if(steadyShot(change))shots[i].steady=true;else delete shots[i].steady;
  return {shots,at:i,from:s.start-t.start,to:s.end-t.start};
}

function reviewTransport(t,state,preview,ready,notice){
  const movie=$('movie'),room=$('screenRoom'),art=$('tryFrame'),badge=$('tryLabel');
  const toggle=$('movieToggle'),mute=$('movieMute'),level=$('movieVolume'),wide=$('movieWide');
  const seek=$('movieSeek'),track=$('movieTrack'),ticks=$('movieTicks');
  const controller=new AbortController(),on=(el,k,fn)=>el.addEventListener(k,fn,{signal:controller.signal});
  let trial,clock=0,stopAt=null,activeShot=-1;
  const cells=filmCells(t);
  function followNotes(at){
    const i=cells.findLastIndex(cell=>cell.start<=at+.0001);
    if(i===activeShot)return;
    activeShot=i;
    const notes=$('filmReport').querySelectorAll('[data-observation]');
    for(const btn of notes){
      const current=Number(btn.dataset.observation)===i;
      btn.setAttribute('aria-expanded',String(current));
      btn.nextElementSibling.hidden=!current;
    }
    const current=[...notes].find(btn=>Number(btn.dataset.observation)===i);
    if(current?.offsetHeight)current.parentElement.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  const duration=()=>Number.isFinite(movie.duration)&&movie.duration>0?movie.duration:(validTimeline(t)?t.end-t.start:0);
  const button=(el,name,glyph)=>{
    if(el.title===name&&el.childElementCount)return;
    el.title=name;el.setAttribute('aria-label',name);el.replaceChildren(icon(glyph));
  };
  const play=()=>movie.play().catch(e=>{if(e.name!=='AbortError'&&movie.isConnected&&!controller.signal.aborted)notice('请点击播放重试')});
  function clear(){
    trial=null;stopAt=null;art.hidden=badge.hidden=true;
    for(const b of document.querySelectorAll('#filmReport [data-trial]'))b.setAttribute('aria-pressed','false');
  }
  function draw(){
    if(!trial)return;
    const at=movie.currentTime;
    const active=at>=trial.from&&at<trial.to;
    art.hidden=!active;
    if(active){
      try{preview(art,at+t.start,trial.shots);}
      catch{clear();notice('当前镜头暂时无法试播，已切回原片');}
    }
  }
  function sync(){
    const d=duration(),at=movie.currentTime||0;
    const running=!movie.paused&&!movie.ended;
    button(toggle,running?'暂停成片':'播放成片',running?'Pause':'Play');
    $('movieNow').textContent=timeText(at).split('.')[0];
    $('movieLength').textContent=timeText(d).split('.')[0];
    seek.disabled=!d;seek.max=d||1;seek.value=at;
    seek.setAttribute('aria-valuetext',timeText(at)+' / '+timeText(d));
    track.style.setProperty('--progress',100*at/(d||1)+'%');
    if(stopAt!=null&&at>=stopAt){
      const end=stopAt;stopAt=null;
      movie.pause();movie.currentTime=Math.max(0,end-.05);
    }
    followNotes(at);
    draw();
    cancelAnimationFrame(clock);
    if(!movie.paused&&!movie.ended)clock=requestAnimationFrame(sync);
  }
  function volume(){
    const quiet=movie.muted||!movie.volume;
    level.value=quiet?0:movie.volume;
    button(mute,quiet?'恢复成片声音':'静音成片',quiet?'VolumeX':'Volume2');
  }
  function toggleMovie(){
    if(movie.paused){if(stopAt===null)clear();play()}else movie.pause();
  }
  on(toggle,'click',toggleMovie);on($('reviewStage'),'click',toggleMovie);
  on(seek,'input',()=>{clear();movie.currentTime=Number(seek.value);sync()});
  on(level,'input',()=>{movie.volume=Number(level.value);movie.muted=false;});
  on(mute,'click',()=>{if(!movie.volume){movie.volume=.7;movie.muted=false;}else movie.muted=!movie.muted;});
  const closeScreen=observeFullscreen(room,wide,'全屏播放');
  on(movie,'volumechange',volume);
  for(const k of ['loadedmetadata','timeupdate','seeked','play','pause','ended'])on(movie,k,sync);
  on($('output'),'keydown',e=>{
    if(e.code==='Space'&&!e.repeat&&!e.target.closest('button,summary,input,select,textarea,a')){
      e.preventDefault();e.stopPropagation();toggleMovie();
    }
  });
  if(validTimeline(t))for(const shot of t.shots.slice(1)){
    const mark=node('i');mark.style.left=(shot.start-t.start)/(t.end-t.start)*100+'%';ticks.append(mark);
  }
  movie.controls=false;$('filmTransport').hidden=false;
  sync();volume();
  const header=$('reviewActions'),tools=document.querySelector('.film-toolbar');
  header.append($('filmParent'),$('download'));
  $('download').setAttribute('aria-label','下载 MP4');
  $('reviewTrack').textContent=$('download').download.replace(/\.mp4$/i,'').replace(/ · (?:导演试排|导演组修订|竖版|节拍 MV)$/,'');
  function compare(change,abr,id){
    if(!ready())return notice('时间线已变，请重新打开成片');
    const plan=trialShots(t,state,change);
    if(!plan)return;
    if(id.getAttribute('aria-pressed')==='true'&&stopAt!==null){toggleMovie();return;}
    clear();movie.pause();
    if(abr){
      [art.width,art.height]=dims(t.ratio,540);
      trial=plan;badge.hidden=false;
    }
    id.setAttribute('aria-pressed','true');
    stopAt=plan.to;
    movie.currentTime=Math.max(0,plan.from-1.1);sync();play();
  }
  return {clear,compare,refresh(){activeShot=-1;followNotes(movie.currentTime)},dispose(){
    closeScreen();controller.abort();cancelAnimationFrame(clock);clear();
    ticks.replaceChildren();movie.controls=true;$('filmTransport').hidden=true;
    tools.prepend($('download'),$('filmParent'));$('reviewTrack').textContent='';
    $('filmTabs').replaceChildren();
  }};
}

function reportTabs(box,heading,changes,refresh){
  const tabs=$('filmTabs'),items=[...box.children],buttons=[];
  const diagnostics=items.filter(el=>el.tagName==='DETAILS'&&!el.classList.contains('film-notes'));
  const groups=[
    ['建议',items.filter(el=>el.tagName!=='DETAILS')],
    ['逐镜',items.filter(el=>el.classList.contains('film-notes'))],
    ['记录',diagnostics]
  ].filter(([,rows])=>rows.length);
  function select(i){
    groups.forEach(([,rows],index)=>{
      buttons[index].setAttribute('aria-selected',String(i===index));
      buttons[index].tabIndex=i===index?0:-1;
      for(const row of rows)row.hidden=i!==index;
    });
    box.setAttribute('aria-labelledby',buttons[i].id);
    box.scrollTop=0;
    if(groups[i][0]==='逐镜')refresh();
  }
  for(const [i,[title,rows]] of groups.entries()){
    const btn=node('button',title);btn.id='report-tab-'+i;
    btn.setAttribute('role','tab');btn.setAttribute('aria-controls',box.id);
    if(i===0&&changes)btn.append(node('span',changes));
    buttons.push(btn);tabs.append(btn);
    btn.onclick=()=>select(i);
    if(title==='逐镜')rows[0].open=true;
  }
  tabs.onkeydown=e=>navigateGroup(e,buttons,true);
  const alert=heading.querySelector('.film-alert');
  if(alert)alert.onclick=()=>{
    const d=box.querySelector('.film-detect');
    if(d){buttons.at(-1).click();d.open=true;d.querySelector('summary').focus();}
  };
  box.setAttribute('role','tabpanel');
  select(0);
}

export function mountFilmReview({api,state,songId,names,notice,applyCut,preview}){
  let id,record,pending=false,nonce=0,applied;
  const panel=$('filmPanel'),status=$('filmState'),box=$('filmReport');
  const output=$('output'),movie=$('movie'),trigger=$('filmReview'),apply=$('filmApply');
  const snapshots=new Map();
  let transport,releaseStrip=()=>{};
  const key=()=>encodeURIComponent(id);
  function enabled(value,text){
    trigger.disabled=!value;
    trigger.querySelector('span').textContent=text;
  }
  function seek(t){
    transport?.clear();
    movie.pause();
    if(Number.isFinite(t)&&t>=0)movie.currentTime=Math.min(t,movie.duration||Infinity);
  }
  function disclosure(title,symbol){
    const details=node('details'),summary=node('summary',title);
    summary.prepend(icon(symbol));
    summary.append(icon('ChevronDown'));
    details.append(summary);
    return details;
  }
  function stamp(at,name){
    const button=node('button',timeText(at),'film-time');
    button.prepend(icon('LocateFixed'));
    button.setAttribute('aria-label','定位到'+name+' '+timeText(at));
    button.onclick=()=>seek(at);
    return button;
  }
  function sourceMatches(){
    const t=record?.timeline;
    if(!matchesFilm(t,state,songId()))return false;
    const snap=snapshots.get(id);
    if(snap&&state.lyrics!==snap.lyrics)return false;
    return t.shots.every((s,i)=>!s.clip||snap?.clips[i]?.deref()===state.shots[i].clip);
  }
  function showStatus(text){
    $('filmStatus').textContent=text||'';
    $('filmStatus').parentElement.hidden=!text&&apply.hidden&&$('filmRestore').hidden;
  }
  function measurements(e){
    const more=disclosure('技术检测','ScanLine');
    more.classList.add('film-detect');
    more.append(node('p',evidenceSummary(e),'film-evidence'));
    for(const cut of e.cuts){
      const measured=Number.isFinite(cut.observed);
      const at=measured?cut.observed:cut.planned;
      if(!Number.isFinite(at))continue;
      const row=node('div',null,'film-observe');
      const detail=measured?'检测到切镜'+(Number.isFinite(cut.deltaMs)?'，偏差 '+Math.abs(cut.deltaMs)+' ms':''):'预计切点，未发现明显突变';
      row.append(stamp(at,'切点'),node('span',detail));
      more.append(row);
    }
    for(const [title,spans] of [['疑似黑帧',e.black],['疑似静止',e.still],['近似静音',e.silence||e.silent]]){
      if(!Array.isArray(spans))continue;
      for(const span of spans){
        if(!Number.isFinite(span.start)||!Number.isFinite(span.end))continue;
        const row=node('div',null,'film-observe');
        row.append(stamp(span.start,title),node('span',title+'　'+(span.end-span.start).toFixed(2)+' 秒'));
        more.append(row);
      }
    }
    const flags={timeline_mismatch:'成片时长与剪辑时间表不匹配',missing_audio:'缺少音轨',av_start_offset:'音画轨道起点偏差较大',av_end_offset:'音画轨道结尾偏差较大'};
    for(const k of e.flags||[])more.append(node('p',flags[k]||k));
    if(Number.isFinite(e.audioEndDeltaMs))more.append(node('p','音画轨道末尾相差 '+Math.abs(e.audioEndDeltaMs)+' ms'));
    if(more.childElementCount>1)box.append(more);
  }
  function present(){
    const {timeline:t,report}=record;
    const ok=validTimeline(t);
    status.textContent='';
    trigger.hidden=!!report;
    panel.hidden=!report;
    output.classList.toggle('with-review',!!report);
    const isRepeat=filmId.test(record.parentId);
    $('filmParent').hidden=!isRepeat;
    if(isRepeat)$('filmParent').href=link(record.parentId);
    if(!report){
      const reason=!ok?'没有镜头时间表，请从节拍 MV 重新导出。':
        t.end-t.start<1.9||t.end-t.start>60.0001||t.shots.length>12?'审片支持 2 至 60 秒、最多 12 镜。':
        !record.enabled?'云端审片尚未启用。':'';
      enabled(!reason,isRepeat?'复审新版':'导演组审片');
      status.textContent=reason;
      return;
    }
    $('outputTitle').textContent=isRepeat?'新版复审':'导演组审片';
    box.replaceChildren();box.scrollTop=0;
    releaseStrip();
    transport?.dispose();
    transport=reviewTransport(t,state,preview,sourceMatches,notice);
    releaseStrip=mountStrip(movie,t,report.issues,seek);
    const playable=filmChanges(t,report),selected=new Set(playable.map(c=>c.id));
    const canApply=ok&&sourceMatches();
    const update=()=>{
      apply.disabled=!selected.size;
      apply.querySelector('span').textContent='应用 '+selected.size+' 镜';
    };
    const heading=node('div',null,'film-summary');
    const manual=report.issues?.some(s=>s.status==='manual')||report.evidence?.flags?.length||
      report.evidence?.black?.length||report.evidence?.silence?.length;
    const faults=report.evidence?.flags?.length||report.evidence?.black?.length||report.evidence?.silence?.length;
    if(!playable.length)heading.append(node('strong',manual?'需要你确认':'建议保留原片'));
    if(!playable.length&&!manual&&report.summary)heading.append(node('p',report.summary));
    if(faults){
      const check=node('button','检查异常','film-alert');
      heading.append(check);
    }
    if(report.comparison){
      const details=disclosure('导演对比意见','Columns2');
      details.append(node('p',readable(report.comparison),'film-compare'));
      heading.append(details);
    }
    const evidence=evidenceSummary(report.evidence);
    const count=report.issues?.filter(i=>i.status==='rejected').length||0;
    const rejected=disclosure('已驳回 '+count+' 项','ScanEye');
    box.append(heading);
    const offered=new Set();
    for(const issue of [...(report.issues||[])].sort((a,b)=>Number(a.status==='rejected')-Number(b.status==='rejected'))){
      const i=ok?shotNumber(issue.id,t):-1;
      const row=node('div',null,'film-issue');
      const top=node('div',null,'film-reel');
      const title=i>=0?label(i):'成片';
      top.append(node('strong',title));
      if(Number.isFinite(issue.at)&&issue.at>=0)top.append(stamp(issue.at,title));
      if(issue.status==='manual'&&playable.length)top.append(node('span',reviewLabels[issue.status],'film-flag '+issue.status));
      const change=actionable(issue)&&playable.find(c=>c.id===issue.id);
      if(change&&canApply&&!offered.has(change.id)){
        const select=node('label','采用');
        const cb=node('input');cb.type='checkbox';cb.checked=true;cb.dataset.shot=playable.indexOf(change);
        cb.setAttribute('aria-label','采用'+title+'修改');
        cb.onchange=()=>{if(cb.checked)selected.add(change.id);else selected.delete(change.id);update();};
        select.prepend(cb);
        top.append(select);
      }else if(i>=0&&(t.shots[i].locked||t.shots[i].clip)){
        top.append(node('small',t.shots[i].clip?'导入素材':'已锁定'));
      }
      row.append(top,node('p',issue.problem));
      const proof=disclosure('查看依据','ScanEye');
      proof.className='film-proof';
      if(issue.evidence)proof.append(node('p',issue.evidence,'film-evidence'));
      if(issue.check)proof.append(node('p','复核　'+readable(issue.check),'film-compare'));
      if(canApply&&/字幕|词句|歌词/.test(issue.problem)){
        const cue=captionEvidence(state.lyrics,t,issue.at);
        if(cue){
          const timing=node('div',null,'film-cue');
          const replay=node('button','试听前后');
          replay.prepend(icon('Play'));
          replay.onclick=()=>{
            seek(Math.max(0,cue.start-1.55));
            movie.play().catch(()=>notice('请点播放器试听'));
          };
          timing.append(node('span','歌词表　'+cue.start.toFixed(2)+' – '+cue.end.toFixed(2)+' 秒'+(cue.gap?' 留白':' 有字幕')),replay);
          row.append(timing);
        }
      }
      if(issue.status==='manual'&&issue.fix)proof.append(node('p','初审建议　'+issue.fix,'film-evidence'));
      if(change&&!offered.has(change.id)){
        const chain=node('dl');
        chain.append(node('dt','分镜'),node('dd',readable(change.story)));
        chain.append(node('dt','摄影'),node('dd',names[change.scene]+'　'+cameraName(change)));
        if(change.reason)chain.append(node('dt','理由'),node('dd',readable(change.reason)));
        const plan=node('div',null,'film-proposal');
        plan.append(icon('Clapperboard'),node('span',names[change.scene]+'　'+cameraName(change)));
        row.append(plan);proof.append(chain);offered.add(change.id);
        if(canApply&&preview){
          const variant=trialShots(t,state,change);
          if(variant){
            const pair=node('div',null,'film-pair');
            const time=t.start+(variant.from+variant.to)*.5;
            try{
              for(const proposed of [false,true]){
                const b=node('button'),pic=node('canvas');
                b.dataset.trial=proposed?'suggested':'original';
                const label=proposed?'试改':'原片';
                b.setAttribute('aria-pressed','false');b.setAttribute('aria-label','试播'+title+'的'+label);
                [pic.width,pic.height]=dims(t.ratio,200);
                preview(pic,time,proposed?variant.shots:state.shots);
                const caption=node('span',label);caption.prepend(icon('Play'));
                b.append(pic,caption);b.onclick=()=>transport.compare(change,proposed,b);pair.append(b);
              }
              row.append(pair);
            }catch{ /* A comparison is optional on devices without a working canvas. */ }
          }
        }
      }
      if(proof.childElementCount>1)row.append(proof);
      (issue.status==='rejected'?rejected:box).append(row);
    }
    if(count)box.append(rejected);
    if(ok&&report.observations?.length){
      const more=disclosure('逐镜声画记录','Clapperboard');
      more.className='film-notes';
      for(const item of report.observations){
        const i=shotNumber(item.id,t);
        if(i<0)continue;
        const row=node('section',null,'film-observation');
        const at=t.shots[i].start-t.start;
        const jump=node('button'),body=node('div');
        body.id='observation-'+i;body.hidden=true;
        jump.setAttribute('aria-controls',body.id);jump.setAttribute('aria-expanded','false');
        jump.dataset.observation=i;
        const shot=t.shots[i],title=shot.clip?'导入镜头':names[shot.scene];
        jump.append(node('span',String(i+1).padStart(2,'0')),node('strong',title),node('time',timeText(at)),icon('LocateFixed'));
        jump.setAttribute('aria-label','查看'+label(i)+' '+title);
        jump.onclick=()=>seek(Math.min(at+.06,(shot.start+shot.end)/2-t.start));
        if(item.visual)body.append(node('p',item.visual));
        if(item.audio){
          const audio=node('p',item.audio,'film-audio');audio.prepend(icon('Volume2'));body.append(audio);
        }
        row.append(jump,body);
        more.append(row);
      }
      if(report.firstImpression){
        const overview=disclosure('初审总评','Clapperboard');
        overview.append(node('p',report.firstImpression));more.append(overview);
      }
      box.append(more);
    }
    if(evidence)measurements(report.evidence);
    if(report.calls?.length){
      const more=disclosure('本次模型调用','Activity');
      for(const call of report.calls)more.append(node('p',(roleNames[call.role]||call.role)+'　'+call.model));
      if(report.summary)more.append(node('p',report.summary,'film-evidence'));
      box.append(more);
    }
    reportTabs(box,heading,playable.length,transport.refresh);
    update();
    apply.hidden=!canApply||!playable.length;
    $('filmRestore').hidden=!!record.sourceUnavailable||!playable.length||canApply||!restoreFilm(t);
    $('filmRestore').href=link(id);
    apply.title='应用到时间线，可撤销';
    showStatus(!playable.length||canApply?'':record.sourceUnavailable?'原音频不可用，已切换到只读审片':
      t.shots.some(s=>s.clip)?'导入素材仅能在原编辑页修改。':'当前时间线与原片不同');
  }
  function cancelPrompt(){
    status.replaceChildren();trigger.hidden=false;
    enabled(true,filmId.test(record?.parentId)?'复审新版':'导演组审片');
    trigger.focus();
  }
  output.addEventListener('cancel',event=>{
    if(status.querySelector('.film-actions')){
      event.preventDefault();
      cancelPrompt();
    }
  });
  function prompt(){
    if(!record||pending||record.report||trigger.disabled)return;
    const text=node('p','将本版成片（含原声）、镜头截图和剪辑时间表发给阿里百炼。审片、分镜、摄影最多调用 3 次，按用量计费。');
    const actions=node('div',null,'film-actions');
    const back=node('button','取消','secondary');
    const yes=node('button','确认审片','accent');
    text.id='reviewCost';yes.setAttribute('aria-describedby',text.id);
    yes.prepend(icon('ScanEye'));
    back.onclick=cancelPrompt;yes.onclick=request;
    actions.append(back,yes);
    movie.pause();
    trigger.hidden=true;
    const models=['review','director','camera'].map(role=>record.models?.[role]).filter(Boolean);
    status.replaceChildren(text);
    if(models.length){
      const more=disclosure('参与模型','Activity');
      more.append(node('p',[...new Set(models)].join(' / '),'film-models'));
      status.append(more);
    }
    status.append(actions);
    back.focus();
    actions.scrollIntoView({block:'nearest'});
  }
  function block(on){
    pending=on;
    output.querySelector('h2 .close').disabled=on;
    status.setAttribute('aria-busy',String(on));
  }
  async function request(){
    if(pending||record?.report)return;
    const token=nonce;
    block(true);
    status.textContent='导演组正在审片，通常需要一两分钟…';
    try{
      const data=await api('film-review?id='+key(),post({confirmed:true}));
      if(token!==nonce)return;
      if(!data?.report)throw Error('未读到审片结果，请从我的成片查看。');
      record=data;
      present();
      box.focus({preventScroll:true});
    }catch(error){
      if(token!==nonce)return;
      cancelPrompt();
      status.textContent=(error?.message||'审片未完成')+'。未自动重试，已提交的调用可能计费。';
    }finally{if(token===nonce)block(false);}
  }
  trigger.onclick=prompt;
  function reset(){
    releaseStrip();transport?.dispose();transport=null;
    nonce++;block(false);
    panel.hidden=true;box.replaceChildren();
    output.classList.remove('with-review');
    $('outputTitle').textContent='导出 MP4';
    $('filmParent').hidden=true;trigger.hidden=false;
    enabled(false,'导演组审片');
    id=null;record=null;status.replaceChildren();trigger.removeAttribute('aria-busy');
  }
  function snapshot(){
    return {timeline:filmTimeline(state,songId()),parentId:applied?.cmd.current(songId())?applied.id:undefined};
  }
  function validUndo(){
    const match=applied?.cmd.current(songId());
    if($('filmUndo').hidden===!match)return !!match;
    $('filmUndo').hidden=!match;
    $('save').lastElementChild.textContent=match?'新版':' MP4';
    $('save').classList.toggle('film-revised',!!match);
    return !!match;
  }
  function clear(){
    applied=null;validUndo();
  }
  async function open(entry,saved=null,data=null){
    reset();
    $('outputTitle').textContent='我的成片';
    const token=nonce;
    id=exportId(entry.url);
    if(!id)return;
    trigger.setAttribute('aria-busy','true');
    if(saved){
      snapshots.set(id,{lyrics:state.lyrics,clips:state.shots.map(s=>s.clip?new WeakRef(s.clip):null)});
      if(snapshots.size>24)snapshots.delete(snapshots.keys().next().value);
    }
    try{
      const info=data||await api('film?id='+key(),saved?post(saved):undefined);
      if(nonce!==token)return;
      record=info;present();
    }catch(e){
      if(nonce!==token)return;
      status.textContent=saved?'已保存视频，镜头时间表未能保存。':(e?.message||'无法读取审片信息');
    }finally{if(nonce===token)trigger.removeAttribute('aria-busy');}
  }
  apply.onclick=()=>{
    if(!sourceMatches())return present();
    const changes=filmChanges(record.timeline,record.report);
    const selected=new Set();
    for(const cb of box.querySelectorAll('input:checked')){
      const i=Number(cb.dataset.shot);
      if(Number.isInteger(i)&&changes[i])selected.add(changes[i].id);
    }
    const cmd=applyFilm(state,songId(),record.timeline,record.report,selected);
    if(!cmd)return notice('时间线已变，请重新查看成片');
    applied={id,cmd};
    output.close();
    applyCut(cmd.at);
    validUndo();
    notice('已修改 '+cmd.count+' 镜，导出新版后可复审');
  };
  $('filmUndo').onclick=()=>{
    if(!validUndo()||!applied.cmd.undo(songId()))return notice('已保留后续编辑');
    const at=applied.cmd.at;clear();
    applyCut(at);notice('已撤销审片修改');
  };
  return {reset,open,snapshot,clear,validUndo,isBusy:()=>pending};
}
