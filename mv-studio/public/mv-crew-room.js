import {icon} from './icons.js';
import {localBoard,scenes,angles,retake,changeShot,briefText,sampleURL,applyTeam} from './mv-crew-board.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=i=>String(i+1).padStart(2,'0');
const seconds=t=>t.toFixed(2)+' s';
const lockIcon=hold=>icon(hold?'lock':'unlock');
const options=(list,active)=>list.map((text,i)=>`<option value="${i}" ${active===i?'selected':''}>${text}</option>`).join('');
const sampleClock=(shot,t)=>Math.max(0,Math.min(1,(t-shot.start)/(shot.end-shot.start)));
let cameraPromise;
function camera(){
  return cameraPromise??=import('/visualizer/beat-scenes.js').then(m=>m.makeCamera()).catch(()=>null);
}
export function createCrewRoom({audio,listen,ready,cloud,confirm,accept,consult,valid}){
  const room=document.createElement('dialog');
  room.id='director-crew';
  room.setAttribute('aria-labelledby','crew-title');
  document.body.append(room);
  const $=key=>room.querySelector('[data-part="'+key+'"]');
  let info,board,draw,focus=0,past=[],run=0,pending=false,playing=false,loopId,storageKey='';
  let offset=0;
  const caches=new Map();
  function position(value){
    const s=board.shots[focus],max=s.end-s.start;
    offset=Math.min(max,Math.max(0,value));
    $('progress').value=offset;
    $('progress').style.setProperty('--filled',100*offset/max+'%');
    $('progress').setAttribute('aria-valuetext',seconds(offset)+' / '+seconds(max));
    $('clock').textContent=offset.toFixed(2);
  }
  function playback(active){
    $('play').setAttribute('aria-pressed',String(active));
    $('play').setAttribute('aria-label',active?'暂停':'试听这镜');
    $('play').title=active?'暂停':'试听这镜';
    $('play').innerHTML=icon(active?'pause':'play');
  }
  function message(text){
    const box=$('message');
    if(box){box.hidden=!text;box.textContent=text;}
  }
  function keep(){
    if(!board)return;
    caches.set(storageKey,{board,focus,past});
    if(caches.size>8)caches.delete(caches.keys().next().value);
  }
  function stop(){
    playing=false;
    cancelAnimationFrame(loopId);
    audio.pause();
    if($('play')){
      playback(false);
      $('stage').classList.remove('running');
    }
  }
  function image(canvas,s,t){
    if(!canvas||!s||!draw)return;
    const u=sampleClock(s,t);
    const kick=s.accent!==null?Math.exp(-10*Math.abs(t-s.accent)):0;
    try{
      const source=draw(canvas.width,canvas.height,{scene:s.scene,lens:s.lens,tm:t,u,kick,energy:.55});
      canvas.getContext('2d').drawImage(source,0,0);
      canvas.setAttribute('data-render','ok');
    }catch{draw=null;}
  }
  function finishPlayback(){
    const shot=board.shots[focus];
    stop();
    position(0);
    image($('screen'),shot,shot.start);
  }
  function animate(){
    if(!room.open||!playing)return;
    const s=board.shots[focus],now=audio.currentTime;
    if(now>=s.end)return finishPlayback();
    if(audio.paused)return stop();
    if(now>=s.start){
      image($('screen'),s,now);
      position(now-s.start);
    }
    loopId=requestAnimationFrame(animate);
  }
  async function play(){
    if(playing){stop();return;}
    const s=board.shots[focus],token=run;
    playback(true);
    if(offset>=s.end-s.start-.08)position(0);
    $('stage').classList.add('running');
    playing=true;
    await listen(s.start+offset,s.end);
    if(token===run&&room.open&&playing)animate();
  }
  audio.addEventListener('pause',()=>{
    if(!playing||!room.open||!audio.paused)return;
    if(audio.currentTime>=board.shots[focus].end-.02)return finishPlayback();
    stop();
  });
  room.addEventListener('cancel',e=>{if(pending)e.preventDefault();});
  room.onclose=()=>{run++;stop();keep();};
  function frames(tilesOnly=false){
    if(!board||!room.open)return;
    const s=board.shots[focus];
    if(!tilesOnly){
      image($('screen'),s,s.start+offset);
      if(draw)$('ambient').getContext('2d').drawImage($('screen'),0,0,96,54);
    }
    const track=$('rail');
    for(const el of track.children){
      if(el.offsetLeft+el.offsetWidth<track.scrollLeft-120||el.offsetLeft>track.scrollLeft+track.clientWidth+120)continue;
      const row=board.shots[Number(el.dataset.index)];
      const tile=el.querySelector('canvas');
      if(!tile.hasAttribute('data-render'))image(tile,row,row.accent??(row.start+row.end)*.5);
    }
  }
  room.addEventListener('keydown',event=>{
    const item=event.target.closest('.crew-rail [data-index]');
    if(!item||pending||!board||event.altKey||event.ctrlKey||event.metaKey)return;
    const index=Number(item.dataset.index);
    const last=board.shots.length-1;
    const next={ArrowLeft:Math.max(0,index-1),ArrowRight:Math.min(last,index+1),Home:0,End:last}[event.key];
    if(!Number.isInteger(next))return;
    event.preventDefault();
    select(next);
    $('rail').children[next].focus({preventScroll:true});
  });
  function select(i){
    stop();
    focus=i;
    const s=board.shots[i];
    const locked=s.locked?'disabled':'';
    const actual=board.model&&s.fromModel;
    let editing=false;
    $('rail').querySelectorAll('button').forEach((el,j)=>{
      el.setAttribute('aria-pressed',String(j===i));
      el.tabIndex=j===i?0:-1;
    });
    const current=$('rail').children[i],rail=$('rail');
    if(current.offsetLeft<rail.scrollLeft||current.offsetLeft+current.offsetWidth>rail.scrollLeft+rail.clientWidth)
      rail.scrollLeft=current.offsetLeft-rail.clientWidth/2+current.offsetWidth/2;
    $('index').textContent=number(i);
    $('duration').textContent=seconds(s.end-s.start);
    $('lyric').textContent=s.lyric;
    $('progress').max=s.end-s.start;
    position(0);
    $('mark').hidden=s.accent===null;
    if(s.accent!==null){
      $('mark').style.left=100*sampleClock(s,s.accent)+'%';
      $('mark').title='重音 '+seconds(s.accent-s.start);
    }
    $('stage').classList.toggle('no-render',!draw);
    $('visual').textContent=draw?'本地预演 · '+info.ratio:'节奏预演 · '+scenes[s.scene];
    $('inspector').innerHTML=`
      <div class="crew-topline">
        <h3>镜头 <em>${number(i)}</em></h3>
        <span>${s.start.toFixed(2)} – ${seconds(s.end)}</span>
        <button data-act="pin" aria-pressed="${s.locked}" title="${s.locked?'解锁镜头':'锁定镜头'}">${lockIcon(s.locked)}${s.locked?'已锁定':'锁定'}</button>
      </div>
      <label class="crew-script" title="分镜导演">
        <textarea aria-label="分镜导演" rows="2" maxlength="160" placeholder="写下这镜的画面" data-part="story" ${locked}>${esc(s.story)}</textarea>
        ${s.locked?'':icon('edit')}
      </label>
      <div class="crew-controls" role="group" aria-label="摄影美术">
        <select aria-label="预演场景" data-part="scene" ${locked}>${options(scenes,s.scene)}</select>
        <select aria-label="预演机位" data-part="lens" ${locked}>${options(angles(s.scene),s.lens)}</select>
        <button data-act="retake" ${locked} title="只换这镜的预演机位" aria-label="换个机位">${icon('refresh')}</button>
      </div>
      ${actual?`<p class="crew-camera">${esc(s.camera)}</p>`:''}
      <div class="crew-check">
        <div>${icon('cut')}<b data-part="reviewLabel">剪辑审片${s.reviewChanged?' · 原提案':''}</b>
          ${s.accent!==null?`<button data-act="accent" title="定位重音">${icon('bars')}重音 ${seconds(s.accent-s.start)}</button>`:''}
        </div>
        <p>${esc(s.review)}${s.duplicate!==null?` <button data-act="retake" ${locked}>${icon('refresh')}更换机位</button>`:''}</p>
      </div>`;
    $('story').oninput=()=>{
      const row=board.shots[focus];
      if(row.locked)return;
      if(!editing){
        past.push(board);if(past.length>16)past.shift();editing=true;
      }
      if(row.fromModel)$('reviewLabel').textContent='剪辑审片 · 原提案';
      board=changeShot(board,focus,{story:$('story').value});
      updateControls();
    };
    $('story').onblur=()=>editing=false;
    for(const field of ['scene','lens'])$(field).onchange=()=>update(changeShot(board,focus,{[field]:Number($(field).value)}));
    updateControls();
    frames();
  }
  function updateControls(){
    const shots=board.shots;
    const blank=shots.some(s=>!s.story.trim());
    $('apply').disabled=blank;
    $('undo').disabled=!past.length;
    $('ai').hidden=!info.enabled;
    $('ai').disabled=shots.length>12||shots.every(s=>s.locked)||blank;
    $('ai').title=shots.length>12?'云端协作一次最多 12 镜，请缩短选段':'最多 3 次文字模型调用';
    $('sample').hidden=!info.id;
    $('sample').href=sampleURL(info.id,info.ratio,shots);
    message(blank?'请补全镜头描述':(info.enabled&&shots.length>12?'云端协作最多 12 镜，可缩短选段或继续本地编辑。':''));
  }
  function fill(){
    const pos=$('rail')?.scrollLeft||0;
    const shots=board.shots;
    const duration=shots.at(-1).end-shots[0].start;
    const [w,h]=info.ratio.split(':').map(Number);
    room.innerHTML=`<div class="crew-shell">
      <canvas data-part="ambient" aria-hidden="true" width="96" height="54"></canvas>
      <div class="crew-head"><h2 id="crew-title">导演组</h2>
        <span class="crew-title">${esc(info.title)}</span>
        <button data-act="cloud" data-part="ai" hidden>${icon('users')}AI 联合提案</button>
        <button aria-label="关闭导演组" data-act="close">${icon('close')}</button>
      </div>
      <div class="crew-layout">
        <div class="crew-left">
          <div class="crew-stage" data-part="stage">
            <canvas data-part="screen" width="${Math.round(900*Math.min(1,w/h))}" height="${Math.round(900*Math.min(1,h/w))}" aria-label="本地动态预演"></canvas>
            <span class="crew-stamp"><b data-part="index"></b> / ${String(shots.length).padStart(2,'0')}</span>
            <span class="crew-visual" data-part="visual">本地预演 · ${esc(info.ratio)}</span>
            <span class="crew-lyric" data-part="lyric"></span>
            <div class="crew-deck">
              <button data-act="play" data-part="play" aria-label="试听这镜"></button>
              <div class="crew-scrub"><input type="range" min="0" step="0.01" value="0" data-part="progress" aria-label="镜头试听进度"><i data-part="mark" hidden></i></div>
              <span class="crew-duration"><b data-part="clock"></b> / <span data-part="duration"></span></span>
            </div>
          </div>
          <div class="crew-timeline"><b>${shots.length} 镜</b><span>${seconds(duration)}</span>${info.bpm?`<span>${Math.round(info.bpm)} BPM</span>`:''}
            <button data-act="undo" data-part="undo">${icon('undo')}撤销</button>
          </div>
          <div class="crew-rail" data-part="rail" aria-label="按音乐分镜">${shots.map((s,i)=>`<button data-index="${i}" aria-label="镜头 ${number(i)}${s.locked?' 已锁定':''}">
            <canvas width="240" height="135"></canvas><span>${number(i)}</span>${s.locked?lockIcon(true):''}</button>`).join('')}</div>
        </div>
        <section data-part="inspector" aria-label="逐镜编辑"></section>
      </div>
      ${board.model?`<details class="crew-whole"><summary>${icon('book')}全片提案与审片意见${icon('chevron')}</summary><p>${esc(board.model)}</p><p><b>构思</b>${esc(board.brief)}</p><p><b>摄影</b>${esc(board.look)}</p><p><b>审片</b>${esc(board.summary)}</p></details>`:''}
      <p data-part="message" role="status" hidden></p>
      <div class="crew-foot">
        <button data-act="consult" title="问导演" aria-label="问导演">${icon('edit')}<span>问导演</span></button>
        <span class="crew-origin" title="${esc(board.model||'本地编排')}">${esc(board.model||'本地编排')}</span>
        <button data-act="apply" data-part="apply" aria-label="写入画面想法">${icon('check')}写入想法</button>
        <a data-part="sample" target="_blank" rel="noopener" class="primary" hidden>去剪辑 ${icon('arrow-right')}</a>
      </div>
    </div>`;
    $('rail').scrollLeft=pos;
    $('rail').onscroll=()=>frames(true);
    $('progress').oninput=()=>{
      const shot=board.shots[focus];
      position($('progress').valueAsNumber);
      if(playing)audio.currentTime=shot.start+offset;
      image($('screen'),shot,shot.start+offset);
    };
    $('sample').onclick=()=>stop();
    select(focus);
  }
  function update(next,remember=true){
    if(next===board)return;
    stop();
    if(remember){past.push(board);if(past.length>16)past.shift();}
    const active=document.activeElement;
    const action=room.contains(active)&&active.dataset.act;
    const part=room.contains(active)&&active.dataset.part;
    const at=offset;
    board=next;fill();
    if(at>0){position(at);frames();}
    const replacement=part?$(part):action&&room.querySelector(`[data-act="${action}"]`);
    if(replacement)(replacement.disabled?$('rail').children[focus]:replacement).focus({preventScroll:true});
  }
  async function request(){
    stop();
    const idea=briefText(info.base,board,true);
    const token=run;
    const locked=board.shots.filter(s=>s.locked).length;
    const featured=board.shots.slice(0,6);
    const strip=featured.map((shot,i)=>`<span><canvas width="168" height="112" data-proposal="${i}"></canvas><b>${number(i)}</b>${shot.locked?lockIcon(true):''}</span>`).join('');
    const reel=draw?`<div class="crew-preview" aria-label="当前分镜">${strip}</div>`:'';
    const decision=confirm('AI 联合提案',`${reel}
      <p class="crew-impact">更新 <b>${board.shots.length-locked}</b> 镜${locked?`，保留 ${locked} 镜锁定`:''}，可撤销</p>
      <p>分镜导演、摄影美术和剪辑预审将收到画面想法、选段歌词、节奏与锁定镜头描述。</p>
      <p class="crew-cost">${icon('info')}按用量计费，最多调用 3 次文字模型</p>`,'生成提案');
    document.querySelectorAll('#confirm [data-proposal]').forEach(canvas=>{
      const shot=featured[Number(canvas.dataset.proposal)];
      image(canvas,shot,shot.accent??(shot.start+shot.end)*.5);
    });
    if(!await decision)return;
    if(!room.open||token!==run||!valid(info))return;
    pending=true;
    const shell=room.querySelector('.crew-shell');
    shell.inert=true;room.setAttribute('aria-busy','true');
    $('ai').innerHTML=icon('refresh')+'提案中';
    message('');
    try{
      const response=await cloud(info,idea);
      if(!room.open||run!==token||!valid(info))throw Error('当前选段已改变，未写入旧提案');
      update(applyTeam(board,response));
    }finally{
      pending=false;room.removeAttribute('aria-busy');
      room.querySelector('.crew-shell').inert=false;
      $('ai').innerHTML=icon('users')+'AI 联合提案';
      if(room.open)$('ai').focus({preventScroll:true});
    }
  }
  room.onclick=async event=>{
    if(pending)return;
    const button=event.target.closest('button');
    if(!button||button.disabled)return;
    try{
      const action=button.dataset.act;
      if(action==='close')return room.close();
      if(action==='consult'){stop();return consult(board.shots[focus],focus);}
      if(!board)return;
      if(button.dataset.index!==undefined)return select(+button.dataset.index);
      if(action==='play')return await play();
      if(action==='accent'){
        const shot=board.shots[focus];
        if(shot.accent===null)return;
        $('progress').value=shot.accent-shot.start;
        $('progress').oninput();
        return;
      }
      if(action==='pin'){
        const next={...board,shots:board.shots.map((s,i)=>i===focus?{...s,locked:!s.locked}:s)};
        return update(next);
      }
      if(action==='retake')return update(retake(board,focus));
      if(action==='undo'&&past.length)return update(past.pop(),false);
      if(action==='cloud')return await request();
      if(action==='apply'){
        if(!valid(info))throw Error('选段或想法已改变，请重新打开导演组');
        const idea=briefText(info.base,board);
        accept(info,idea);
        room.close();
      }
    }catch(e){stop();message(e.message||'暂时无法完成，请重试');}
  };
  return async function open(input){
    if(room.open||pending)return;
    stop();
    const token=++run;
    board=null;draw=null;info=input;
    room.innerHTML=`<div class="crew-loading"><h2 id="crew-title">导演组</h2><span role="status" data-part="message">正在读取节奏与歌词…</span><button data-act="close">关闭</button></div>`;
    room.showModal();
    try{
      const plan=await ready(input);
      if(!room.open||token!==run)return;
      if(!valid(input))throw Error('当前选段已改变，请重新打开');
      storageKey=JSON.stringify([input.key,input.base,plan.slots]);
      const prior=caches.get(storageKey);
      board=prior?.board||localBoard({...input,idea:input.base,slots:plan.slots});
      past=prior?.past||[];focus=prior?.focus||0;
      info.bpm=plan.bpm;
      fill();
      if(info.mounted){
        const render=await camera();
        if(token!==run||!room.open)return;
        draw=render;frames();
        $('stage').classList.toggle('no-render',!draw);
        if(draw)$('visual').textContent='本地预演 · '+info.ratio;
      }
    }catch(e){if(token===run)message(e.message);}
  };
}
