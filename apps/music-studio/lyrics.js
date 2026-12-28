import {createLyricDisplay} from './studio-lyrics.js';
const el=id=>document.getElementById(id);
export function lyricSource(current,generation,state,preview,playback){
  if(playback?.id&&playback.kind==='preview'){const song=playback.song||{};return {key:'candidate:'+playback.id,kind:'candidate',id:playback.id,title:song.title,lyrics:song.lyrics||'',...(song.instrumental?{instrumental:true}:{}),time:playback.time||0};}
  if(playback?.kind==='engine'&&playback.id===current?.id){generation=null;state={...state,currentTime:playback.time};}
  if(generation&&!generation.project_ready&&generation.stage!=='error'&&(!state.playing||!preview.paused)){
    return {key:'generation:'+generation.id,kind:'generation',id:generation.id,title:generation.title,lyrics:generation.lyrics||'',...(generation.instrumental?{instrumental:true}:{}),time:preview.currentTime||0};}
  return current?{key:`project:${current.id}:${current.vocal_variant||'original'}:${current.source_sha256}`,kind:'project',id:current.id,title:current.title,...(current.instrumental?{instrumental:true}:{}),...(current.local_upload?{local_upload:true}:{}),time:state.currentTime}:null;
}
export function lineAt(lines,time){
  // Leave instrumental gaps unhighlighted. Repeated choruses retain distinct indices.
  let lo=0,hi=lines.length-1,found=-1;
  while(lo<=hi){const mid=(lo+hi)>>1;if(lines[mid].start<=time){found=mid;lo=mid+1;}else hi=mid-1;}
  if(found<0||time>=lines[found].end)return -1;
  return !lines[found].intervals||lines[found].intervals.some(([start,end])=>start<=time&&time<end)?found:-1;
}

export function lyricSyncMessage(selected,job,isCurrent,waitingForAudio=false){
  if(!isCurrent)return '播放这首歌后准备歌词同步';
  if(selected?.instrumental)return '';
  if(selected?.kind==='generation')return '歌曲音频就绪后准备歌词同步';
  if(job?.stage==='ready')return Array.isArray(job.lines)&&job.lines.length?'':'歌词时间轴为空，暂无法跟随';
  if(['error','interrupted'].includes(job?.stage))return `歌词暂无法跟随：${job.error||'同步未完成'}`;
  if(waitingForAudio)return '音频就绪后自动准备歌词同步';
  return '正在准备歌词同步…';
}
export function lyricScrollTop(surface,row){
  return Math.max(0,surface.scrollTop+row.getBoundingClientRect().top-surface.getBoundingClientRect().top-surface.clientHeight/2+row.clientHeight/2);
}

export function initializeLyrics({getProject,transport}){
  const box=el('lyric-lines'),preview=el('generation-audio');
  const display=createLyricDisplay();
  let plain=[],timingByRow=new Map();
  let sourceKey='',textKey='',lines=[],rows=[],active=-1,follow=true,job=null,pollAt=0,fetching=false,serial=0,lastTick=0;
  let failed=false,source=null,previousLine=-1,waitingForAudio=false;
  const clock=n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(Math.floor(n%60)).padStart(2,'0')}`;
  function status(text){if(el('lyric-status').textContent!==text)el('lyric-status').textContent=text;}
  function setFollow(value){follow=value;el('lyric-follow').setAttribute('aria-pressed',String(value));el('lyric-follow').textContent=value?'跟随演唱：开':'跟随演唱：关';if(value)center(active>=0?active:previousLine);}
  function center(index){const row=rows[index];if(row)box.scrollTo({top:Math.max(0,row.offsetTop-box.clientHeight/2+row.clientHeight/2),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}
  function showText(text=""){if(text===textKey)return;textKey=text;active=-1;previousLine=-1;
    plain=text.split('\n').map(x=>x.trim()).filter(x=>x&&!x.startsWith('['));
    rows=plain.map((text,index)=>{const row=document.createElement('button');row.type='button';row.className='lyric-line';row.textContent=text;row.disabled=true;
      row.onclick=async()=>{const at=timingByRow.get(index)?.start;if(!Number.isFinite(at)||!source)return;try{
        if(source.kind==='project'){await transport.seek(source.id,at);}else if(source.kind==='candidate'){await window.osmanthusSeekTo?.(at);}else preview.currentTime=at;
      }catch(e){status(e.message);}};return row;});
    box.replaceChildren(...rows);box.scrollTop=0;
    if(!rows.length){const p=document.createElement('p');p.textContent='正在生成歌词…';box.append(p);}
  }
  function setTiming(timing){lines=timing?.stage==='ready'&&Array.isArray(timing.lines)?timing.lines:[];
    timingByRow=new Map(lines.map((line,i)=>[line.index??i,line]));
    rows.forEach((row,index)=>{const line=timingByRow.get(index);row.disabled=!line;row.title=line?`定位到 ${clock(line.start)}`:'';});
    el('lyric-retry').hidden=!failed;
  }
  async function load(expected,token){fetching=true;
    try{
      const path=expected.kind==='candidate'?'/api/lyrics/song/'+expected.id:'/api/lyrics/project/'+expected.id;
      const r=await fetch(path,{signal:AbortSignal.timeout(12000)});const value=await r.json();if(!r.ok)throw Error(value.error||'暂时无法读取歌词');
      if(token!==serial)return;
      const text=value.lyrics??value.job?.lyrics??expected.lyrics;
      if(!value.job && value.can_align!==false && (typeof text!=='string'||!text.trim()))throw Error('暂无可同步的歌词');
      if(!failed && job?.stage==='ready' && value.job?.stage==='ready' && text===textKey &&
         value.job.id===job.id && JSON.stringify(job.lines)===JSON.stringify(value.job.lines)){
        pollAt=performance.now()+30000;return;
      }
      showText(typeof text==='string'?text:'');job=value.job;
      waitingForAudio=!job&&value.can_align===false;
      if(waitingForAudio){failed=false;setTiming(null);status('音频就绪后自动准备歌词同步');pollAt=performance.now()+2000;return;}
      if(!job){const result=await fetch(expected.kind==='candidate'?path:'/api/lyrics/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({project_id:expected.id}),signal:AbortSignal.timeout(12000)});
        const created=await result.json();if(!result.ok)throw Error(created.error||'歌词同步暂未启动');if(token!==serial)return;job=created;}
      failed=['error','interrupted'].includes(job.stage);setTiming(job);
      status(job.stage==='ready'?(job.timing_review_score_job_id?'已采用乐句复核后的歌词时间 · 点击可定位；仍需听辨核对':'演唱同步已准备好 · 点击歌词可定位；算法对齐，漏唱或重复处仍需听辨核对'):failed?job.error:'歌词已生成 · 正在对齐实际演唱，完成后自动跟随');
      pollAt=performance.now()+(job.stage==='ready'||failed?30000:2000);
    }catch(e){if(token!==serial)return;failed=true;el('lyric-retry').hidden=false;status(e.name==='TimeoutError'?'歌词同步连接超时，可重试；播放不受影响':e.message);pollAt=performance.now()+15000;}
    finally{if(token===serial)fetching=false;}
  }
  function choose(){return lyricSource(getProject(),window.generationWorkflowState?.job,transport.state(),preview,window.osmanthusPlaybackState);}
  function paintSurfaces(selected,index){
    display.begin(selected);
    for(const surface of document.querySelectorAll('[data-lyrics-song]')){
      const current=surface.dataset.lyricsSong===selected.id;
      const heading=surface.parentElement?.querySelector('.studio-detail-lyric-heading');
      if(heading){
        let notice=surface.parentElement.querySelector('[data-lyric-sync-status]');
        if(!notice){notice=document.createElement('p');notice.className='studio-status';notice.dataset.lyricSyncStatus='';notice.setAttribute('role','status');heading.insertAdjacentElement('afterend',notice);}
        const button=heading.querySelector('[data-lyrics-follow]');
        const visibleJob=job||(failed?{stage:'error',error:el('lyric-status').textContent}:null);
        const message=button&&current&&!selected.local_upload?lyricSyncMessage(selected,visibleJob,current,waitingForAudio):'';
        if(notice.textContent!==message)notice.textContent=message;
        if(notice.hidden===!!message)notice.hidden=!message;
        const disabled=!current || !lines.length || !!message;
        if(button && button.disabled!==disabled)button.disabled=disabled;
        let retry=surface.parentElement.querySelector('[data-lyric-sync-retry]');
        if(!retry){retry=document.createElement('button');retry.type='button';retry.dataset.lyricSyncRetry='';retry.textContent='重试歌词同步';retry.addEventListener('click',()=>el('lyric-retry').click());notice.insertAdjacentElement('afterend',retry);}
        const hideRetry=!button||!current||!failed||!message;
        if(retry.hidden!==hideRetry)retry.hidden=hideRetry;
        if(retry.disabled!==fetching)retry.disabled=fetching;
      }
      display.render(surface,selected,lines,plain,index);
    }
  }
  function paint(now){requestAnimationFrame(paint);if(now-lastTick<display.step)return;lastTick=now;
    const selected=choose();
    if(!selected){
      if(source){serial++;source=null;sourceKey='';lines=[];fetching=false;}
      display.begin(null);
      for(const surface of document.querySelectorAll('[data-lyrics-song]')){
        const button=surface.parentElement.querySelector('[data-lyrics-follow]');
        if(button && !button.disabled)button.disabled=true;
        display.render(surface,{},lines,plain,-1);
      }
      return;
    }
    source=selected;
    if(selected.key!==sourceKey){sourceKey=selected.key;serial++;fetching=false;failed=false;waitingForAudio=false;job=null;lines=[];pollAt=0;
      if(rows[active]){rows[active].classList.remove('singing');rows[active].removeAttribute('aria-current');}active=-1;previousLine=-1;
      textKey=null;showText(selected.lyrics||'');setTiming(null);setFollow(true);el('lyric-title').textContent=selected.title;status(selected.kind==='project'?'正在读取这首歌的歌词…':'正在生成歌词…');}
    el('lyric-follow').disabled=!!selected.instrumental;
    if(selected.local_upload){
      if(!box.dataset.localTrack){box.dataset.localTrack='true';box.replaceChildren();status('本地分轨工程可在音乐可视化中识别或导入歌词。');}
      el('lyric-retry').hidden=true;el('lyric-clock').textContent=clock(selected.time);paintSurfaces(selected,-1);return;
    }
    delete box.dataset.localTrack;
    if(selected.instrumental){if(box.dataset.instrumental!=='true'){box.dataset.instrumental='true';box.replaceChildren();const p=document.createElement('p');p.textContent='纯音乐 · 不含演唱与歌词';box.append(p);}status('纯音乐，无需加载歌词');el('lyric-retry').hidden=true;el('lyric-clock').textContent=clock(selected.time);paintSurfaces(selected,-1);return;}delete box.dataset.instrumental;
    if(selected.kind==='generation'){showText(selected.lyrics);status('歌词随歌曲一并生成 · 演唱同步将在整曲分轨完成后准备');}
    else if(!fetching&&now>=pollAt)void load(selected,serial);
    const pos=lineAt(lines,selected.time),index=lines[pos]?.index??pos;
    if(index!==active){if(rows[active]){rows[active].classList.remove('singing');rows[active].removeAttribute('aria-current');}
      active=index;if(rows[index]){rows[index].classList.add('singing');rows[index].setAttribute('aria-current','true');previousLine=index;if(follow)center(index);}}
    paintSurfaces(selected,index);el('lyric-clock').textContent=clock(selected.time);
  }
  el('lyric-follow').onclick=()=>setFollow(!follow);
  for(const event of ['wheel','touchstart','pointerdown'])box.addEventListener(event,()=>setFollow(false),{passive:true});
  box.addEventListener('keydown',e=>{if(['ArrowDown','ArrowUp','PageDown','PageUp','Home','End'].includes(e.key))setFollow(false);});
  el('lyric-retry').onclick=async()=>{if(!['project','candidate'].includes(source?.kind))return;const expected=source,token=serial;fetching=true;
    try{const r=await fetch(expected.kind==='candidate'?'/api/lyrics/song/'+expected.id:'/api/lyrics/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({project_id:expected.id}),signal:AbortSignal.timeout(12000)});const value=await r.json();if(!r.ok)throw Error(value.error||'重试失败');if(token!==serial)return;job=value;failed=false;setTiming(job);pollAt=0;status('正在准备演唱同步…');}
    catch(e){if(token===serial)status(e.message);}finally{if(token===serial)fetching=false;}};
  Object.defineProperty(window,'lyricPlaybackState',{get:()=>({sourceKey,songId:source?.id,sourceKind:source?.kind,projectId:source?.kind==='project'?source.id:null,jobId:job?.id,stage:job?.stage,activeLine:active,currentLine:rows[active]?.textContent||null,follow,lineCount:rows.length,timedLineCount:lines.length,currentTime:source?.time,lines})});
  requestAnimationFrame(paint);
}
