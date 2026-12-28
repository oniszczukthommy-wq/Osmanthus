import {icon,navigateGroup} from './controls.js';
import {dims,frameAt,timeText} from './beat-plan.js';
import {crewPlan,applyCrew,reserved} from './beat-crew.js';

const $=id=>document.getElementById(id);
const num=n=>String(n).padStart(2,'0');
function cameraName({scene,lens}){
  if(scene===3)return ['远景','中远景','中景','近景','低角度远景','低角度中远景'][lens];
  if(scene===2)return '旋转机位 '+num(lens+1);
  return ['正面推进','右侧推进','左侧推进','近景拉远','侧面近景','全景拉远'][lens];
}
function cueText({level,count,high,focus},map){
  const rhythm=map.bpm?count+' 拍':'自由节奏';
  if(level===null)return rhythm+'，缺少频谱';
  if(level<1)return rhythm+'，静音段';
  return rhythm+(high?'，能量偏高':'')+'，峰值 '+timeText(focus);
}
function lockButton(el,shot,withText){
  const hold=reserved(shot),action=shot.clip?'已导入视频':hold?'解除锁定':'锁定镜头';
  el.title=shot.clip?'导入视频不参与编排':hold?'解锁后可参与编排':'固定画面和机位';
  el.setAttribute('aria-label',action);
  el.disabled=!!shot.clip;
  el.setAttribute('aria-pressed',String(hold));
  if(el.dataset.action===action)return;
  el.dataset.action=action;
  el.replaceChildren(icon(hold?'Lock':'LockOpen'));
  if(withText)el.append(action);
}

export function mountCrew({state,player,names,sky,getIndex,timeline,refresh,jump,tabs,notice}){
  let mode='lyric',one=false,focus,reference,plan,last;
  const dialog=$('crew');
  function updateLock(index){
    const s=state.shots[index],b=$('thumbnails').children[index];
    if(!s||!b)return;
    b.classList.toggle('reserved',reserved(s));
    b.title=b.getAttribute('aria-label')+(s.clip?' · 导入视频':s.locked?' · 已锁定':'');
    if(index===getIndex())lockButton($('crewLock'),s,false);
  }
  function toggle(index){
    const shot=state.shots[index];
    if(!shot||shot.clip)return;
    shot.locked=!shot.locked;
    updateLock(index);
    if(dialog.open)draw();
  }
  const listen=$('crewListen'),scrub=$('crewScrub'),queue=$('crewQueue');
  let track,raf=0,buttons=[];
  function playState(on){
    const title=on?'暂停同步试听':'同步试听本镜';
    listen.setAttribute('aria-label',title);listen.title=title;
    listen.replaceChildren(icon(on?'Pause':'Play'));
  }
  function stopCompare(){
    cancelAnimationFrame(raf);
    if(track){track.pause();track.removeAttribute('src');track.load();track=null;}
    playState(false);
  }
  function sample(offset){
    const row=plan.rows[focus],{shot}=row;
    const at=Math.min(shot.end-.00001,shot.start+offset);
    preview($('crewBefore'),row,row.before,at);
    preview($('crewAfter'),row,row.after,at);
    $('crewTime').textContent=timeText(shot.start+offset);
    scrub.value=offset;
    scrub.style.setProperty('--position',100*offset/(shot.end-shot.start)+'%');
    scrub.setAttribute('aria-valuetext',$('crewTime').textContent);
  }
  function cycle(){
    if(!track)return;
    const {start,end}=plan.rows[focus].shot;
    if(track.ended||track.currentTime>=end){
      stopCompare();sample(end-start);return;
    }
    sample(Math.max(0,track.currentTime-start));
    raf=requestAnimationFrame(cycle);
  }
  listen.onclick=()=>{
    if(track){stopCompare();return;}
    const {start,end}=plan.rows[focus].shot;
    if(+scrub.value>=end-start-.02)sample(0);
    const audio=track=new Audio(player.currentSrc||player.src);
    audio.volume=player.volume;audio.muted=player.muted;
    audio.currentTime=start+Number(scrub.value);
    playState(true);
    audio.play().then(()=>{if(track===audio)cycle()}).catch(()=>{
      if(track!==audio)return;
      stopCompare();notice('无法读取音频');
    });
  };
  scrub.oninput=()=>{
    if(track)track.currentTime=plan.rows[focus].shot.start+Number(scrub.value);
    sample(Number(scrub.value));
  };
  dialog.addEventListener('close',stopCompare);
  window.addEventListener('pagehide',stopCompare);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stopCompare()});
  queue.onkeydown=e=>navigateGroup(e,buttons,true);
  function buildQueue(){
    buttons=state.shots.map((shot,i)=>{
      const b=document.createElement('button'),thumb=document.createElement('canvas');
      thumb.width=154;thumb.height=88;
      const original=$('thumbnails').children[i]?.querySelector('canvas');
      if(original)thumb.getContext('2d').drawImage(original,0,0,154,88);
      b.setAttribute('aria-label','切到镜头 '+num(i+1));
      b.append(thumb,document.createTextNode(num(i+1)));
      b.onclick=()=>{focus=i;draw()};
      return b;
    });
    queue.replaceChildren(...buttons);
  }
  function preview(canvas,row,take,t){
    const {shot}=row;
    const [w,h]=dims(state.ratio,270);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    const ctx=canvas.getContext('2d');
    if(shot.clip)ctx.drawImage($('thumbnails').children[focus].firstChild,0,0,canvas.width,canvas.height);
    else sky(ctx,canvas.width,canvas.height,{...frameAt(state,t),...take});
  }
  function draw(){
    plan=crewPlan(state,{mode,focus,one,reference});
    const row=plan.rows[focus],total=plan.rows.length,count=plan.changes.length;
    $('crewShot').textContent='镜头 '+num(focus+1)+' / '+num(total);
    $('crewPrev').disabled=focus===0;
    $('crewNext').disabled=focus===total-1;
    lockButton($('crewPin'),row.shot,true);
    stopCompare();
    scrub.max=row.shot.end-row.shot.start;
    $('crewEnd').textContent=timeText(row.shot.end);
    sample(0);
    buttons.forEach((b,i)=>{
      b.setAttribute('aria-pressed',String(i===focus));
      b.classList.toggle('changed',plan.rows[i].changed);
      b.tabIndex=i===focus?0:-1;
    });
    const selected=buttons[focus];
    queue.scrollLeft=selected.offsetLeft-(queue.clientWidth-selected.offsetWidth)/2;
    $('crewPitch').textContent=row.hold||names[row.after.scene]+'　'+cameraName(row.after);
    $('crewAfterName').textContent=row.shot.clip?'保留 · 静帧预览':row.changed?'提案':'保留';
    $('crewMusic').textContent=cueText(row.cue,state.map);
    $('crewArt').textContent=row.hold||row.why+'，'+names[row.after.scene];
    $('crewCut').textContent=(row.clip?'保留原视频':cameraName(row.after))+'　'+(row.shot.end-row.shot.start).toFixed(2)+' 秒';
    const check=row.corrected?'避开相邻重复机位':row.hold?'跳过本镜':row.changed?'保留原切点':'沿用原画面';
    $('crewCheck').textContent=check+(!one&&plan.protected?'，保护 '+plan.protected+' 镜':'');
    $('crewApply').disabled=!count;
    $('crewApply').querySelector('span').textContent=count?'应用 '+count+' 镜':one&&row.shot.locked?'请先解锁':'无需调整';
  }
  function clear(){last=null;$('crewUndo').hidden=true;}
  $('crewOpen').onclick=()=>{
    player.pause();
    focus=reference=getIndex();
    buildQueue();dialog.showModal();
    draw();
  };
  $('crewLock').onclick=()=>toggle(getIndex());
  $('crewPin').onclick=()=>toggle(focus);
  $('crewPrev').onclick=()=>{if(focus>0){focus--;draw();}};
  $('crewNext').onclick=()=>{if(focus<plan.rows.length-1){focus++;draw();}};
  tabs('crewModes',['lyric','pulse','match'],0,v=>{mode=v;draw();});
  tabs('crewScope',[false,true],0,v=>{one=v;draw();});
  $('crewApply').onclick=()=>{
    const applied=applyCrew(state,plan);
    if(!applied.count)return draw();
    last=applied;
    dialog.close();
    $('crewUndo').hidden=false;
    timeline();
    if(focus!==getIndex())jump(state.shots[focus].start+.00001);
    else refresh();
    notice('已调整 '+applied.count+' 镜');
  };
  $('crewUndo').onclick=()=>{
    if(!last)return;
    const count=last.undo();clear();
    timeline();refresh();
    notice(count?'已还原 '+count+' 镜':'已保留后续修改');
  };
  return {clear,updateLock};
}
