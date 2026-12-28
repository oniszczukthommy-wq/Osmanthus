// Studio's transport, version log, project revision checks and render path are shared.
const open = document.getElementById('studio-clips-open');
const panel = document.createElement('dialog');
panel.id = 'studio-clips';
panel.setAttribute('aria-labelledby', 'clip-heading');
panel.innerHTML = `
  <div class="cl-header">
    <div><h2 id="clip-heading">片段编辑</h2><div id="cl-title"></div></div>
    <div class="cl-tools">
      <button id="cl-undo" title="撤销上一次工程修改">撤销</button>
      <button id="cl-redo">重做</button>
      <button id="cl-export">导出 WAV</button>
      <button id="cl-done" class="cl-primary" autofocus>完成</button>
    </div>
  </div>
  <div class="cl-toolbar cl-tools">
    <button id="cl-play" class="cl-primary">播放</button>
    <label>定位到 <input id="cl-at" type="number" step=".001" min="0"> 秒</label>
    <button id="cl-split">切分</button><button id="cl-delete">移除片段</button>
    <label class="cl-zoom">缩放 <input id="cl-zoom" type="range" min="1" max="16" step="1" value="1"></label>
  </div>
  <div class="cl-viewport"><div class="cl-sheet">
    <div class="cl-row"><span>时间</span><div id="cl-ruler"></div></div>
    <div id="cl-lanes"></div>
    <div class="cl-rail"><div id="cl-cursor"></div></div>
  </div></div>
  <div class="cl-readout"><span id="cl-selected"></span><span id="cl-info" role="status"></span></div>
  <fieldset id="cl-inspector">
    <div class="cl-tools">
      <label>移至 <select id="cl-track"></select></label>
      <label>起点 <input id="cl-start" type="number" step=".001" min="0"> 秒</label>
      <button id="cl-move">移动</button>
      <button id="cl-audition">试听接缝</button>
      <label class="cl-fade">时长 <input id="cl-fade" type="number" step=".001" value="0.25" min=".001"> 秒</label>
      <button id="cl-in">淡入</button><button id="cl-out">淡出</button>
      <button id="cl-blend" title="同轨两个片段的首尾部分重叠后可用">交叉淡化</button>
    </div>
    <div class="cl-curve-head"><b>片段音量</b><span id="cl-gain"></span><button id="cl-clear">重置曲线</button></div>
    <div class="cl-graph">
      <div class="cl-scale"><span>100%</span><span>50%</span><span>0%</span></div>
      <div id="cl-points" title="点按加点，拖动调音量，双击移除中间点"><svg preserveAspectRatio="none" viewBox="0 0 1000 100" aria-hidden="true">
      <path id="cl-shape"></path></svg><div id="cl-handles"></div><div id="cl-marker"></div></div>
    </div>

  </fieldset>
  <p>自动保存到当前工程</p>`;
document.body.append(panel);
const el = id => panel.querySelector('#cl-' + id);
const limit = (x, a, b) => Math.min(b, Math.max(a, x));
const engine = () => window.osmanthusEngine;
let project, frames, sr, chosen, idx, pos, active, waiting, timer, pointDrag, moveDrag;
const clips = track => track.clips ?? [{source:track.id, start:0, offset:0, length:frames, curve:[]}];
const lane = id => project.tracks.find(t => t.id === id);
const clip = () => clips(lane(chosen))[idx];
const sec = n => (n / sr).toFixed(3);
const pct = value => 100 * value + '%';
const clipsIcons={done:'check',undo:'undo-2',redo:'redo-2',export:'download',split:'scissors',delete:'trash-2',move:'move-horizontal',audition:'headphones',in:'trending-up',out:'trending-down',blend:'shuffle',clear:'rotate-ccw'};
for(const [id,name] of Object.entries(clipsIcons))el(id).insertAdjacentHTML('afterbegin',`<i data-lucide="${name}" aria-hidden="true"></i>`);
el('track').title='移动后使用目标轨的音量和静音设置';
window.lucide?.createIcons({attrs:{'stroke-width':1.8}});
const text = (id, value) => {
  if(id==='play'){
    const playing=value==='暂停';
    el(id).innerHTML=`<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${playing?'M5 4h5v16H5zM14 4h5v16h-5z':'M6 3v18l15-9z'}"/></svg>${value}`;
  }else el(id).textContent = value;
};
const info = (msg, error=false) => {text('info',msg);el('info').classList.toggle('cl-warn',error);};
const num = id => {
  const n = el(id).valueAsNumber;
  if (!Number.isFinite(n)) throw Error('请填写有效的时间');
  return Math.round(n * sr);
};
function section(tag, className, value) {
  const item = document.createElement(tag);
  item.className = className;
  if (value != null) item.textContent = value;
  return item;
}
function waveform(peaks) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path = document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 ' + peaks.length + ' 100');
  svg.setAttribute('preserveAspectRatio','none');
  const max = Math.max(.001, ...peaks);
  path.setAttribute('d',peaks.map((v,i) => `M${i} ${50-48*v/max}v${96*v/max}`).join(''));
  svg.append(path);
  return svg;
}
function drawTracks() {
  el('lanes').replaceChildren();
  el('track').replaceChildren();
  for (const [i, t] of project.tracks.entries()) {
    const row = section('div','cl-row');
    const muted = t.muted || (project.tracks.some(s => s.solo) && !t.solo);
    row.classList.toggle('cl-muted',muted);
    row.append(section('span','',t.label + (muted?' · 静音':'')));
    el('track').add(new Option(t.label,t.id));
    const line = section('div','cl-lane');
    line.dataset.track = t.id;
    line.style.setProperty('--track', ['#a2ccc6','#e8be83','#a5b9ee','#dc9bc0','#a7c891'][i%5]);
    if (t.peaks?.length) line.append(waveform(t.peaks));
    const ends = [];
    // Overlaps stay visible and separately draggable, including full-length lanes.
    const items = clips(t).map((c,k) => ({c,k})).sort((a,b) => a.c.start-b.c.start);
    for (const {c,k} of items) {
      let level = ends.findIndex(end => end <= c.start);
      if (level < 0) level = ends.length;
      ends[level] = c.start + c.length;
      const label = (lane(c.source)?.label ?? c.source) + '  ' + (k+1);
      const bar = section('button','cl-clip',label);
      bar.title = label + ' · ' + sec(c.start) + ' – ' + sec(c.start+c.length) + ' 秒';
      bar.setAttribute('aria-label',bar.title);
      bar.dataset.index = k;
      bar.style.left = pct(c.start/frames);
      bar.style.width = pct(c.length/frames);
      bar.style.top = (level*46+3) + 'px';
      if (c.curve.length) bar.classList.add('cl-automated');
      line.append(bar);
    }
    line.style.height = Math.max(1,ends.length)*46+'px';
    row.append(line);
    el('lanes').append(row);
  }
  zoom();
}
function zoom() {
  const z = +el('zoom').value;
  el('zoom').setAttribute('aria-valuetext',z+' 倍');
  panel.querySelector('.cl-sheet').style.width = pct(z);
  const clock = n => Math.floor(n/60) + ':' + (n%60).toFixed(1).padStart(4,'0');
  const count = Math.max(3, Math.floor(el('ruler').clientWidth/85));
  el('ruler').replaceChildren(...Array.from({length:count},(_,i) => section('span','',clock(i*frames/sr/count))));
  const view = panel.querySelector('.cl-viewport');
  view.scrollLeft = (view.scrollWidth - view.clientWidth) * pos / frames;
}
function drawCursor() {
  el('cursor').style.left = pct(pos/frames);
  if (document.activeElement!==el('at')) el('at').value = sec(pos);
  const c = clip();
  el('marker').hidden = !c || pos<c.start || pos>=c.start+c.length;
  if (c) el('marker').style.left = pct((pos-c.start)/c.length);
}
function curve(c) {
  return c.curve.length ? c.curve.map(p => p.slice()) : [[0,1],[c.length-1,1]];
}
function graph(points, moving=false) {
  const n = clip().length-1;
  el('shape').setAttribute('d','M'+points.map(([f,v])=>1000*f/n+' '+(100-100*v)).join('L'));
  if (!moving) el('handles').replaceChildren();
  points.forEach(([f,v],i) => {
    const b = moving ? el('handles').children[i] : section('button','cl-point');
    b.dataset.point = i;
    b.setAttribute('role','slider');
    b.setAttribute('aria-orientation','vertical');
    b.setAttribute('aria-valuemin','0');
    b.setAttribute('aria-valuemax','100');
    b.setAttribute('aria-valuenow',String(Math.round(v*100)));
    b.style.left = pct(f/n);
    b.style.top = pct(1-v);
    b.title = sec(clip().start+f)+' 秒 · '+Math.round(v*100)+'%';
    b.setAttribute('aria-label','音量点 '+(i+1)+'，'+b.title);
    if (!moving) el('handles').append(b);
  });
}
function overlaps() {
  const c = clip();
  return clips(lane(chosen)).map((o,i) => ({o,i})).filter(({o}) => {
    const [l,r] = c.start < o.start ? [c,o] : [o,c];
    return l.start < r.start && l.start+l.length-r.start >= 2 && l.start+l.length < r.start+r.length;
  }).map(({i})=>i);
}
function inspect() {
  const c = clip();
  panel.querySelectorAll('.cl-clip').forEach(b => b.setAttribute('aria-pressed',
    String(b.parentNode.dataset.track===chosen && Number(b.dataset.index)===idx)));
  el('inspector').hidden = !c;
  el('split').disabled = el('delete').disabled = !c;
  el('undo').disabled = !project.can_undo;
  el('redo').disabled = !project.can_redo;
  drawCursor();
  if (!c) {text('selected','当前轨道为空');return;}
  el('track').value = chosen;
  el('start').value = sec(c.start);
  el('start').max = sec(frames-c.length);
  el('blend').disabled = !overlaps().length;
  text('selected',lane(chosen).label+'  /  '+sec(c.start)+' – '+sec(c.start+c.length)+' 秒');
  text('gain','');
  graph(curve(c));
}
function redraw() {
  project = engine().getProject();
  frames = project.frames;
  sr = project.sample_rate;
  if (!lane(chosen)) chosen = project.tracks[0].id;
  idx = limit(idx,0,Math.max(0,clips(lane(chosen)).length-1));
  text('title',project.title+'  ·  版本 '+project.revision);
  el('at').max = sec(frames);
  const view = panel.querySelector('.cl-viewport');
  const scroll = [view.scrollLeft,view.scrollTop];
  drawTracks();
  inspect();
  view.scrollTo(...scroll);
}
function pause() {
  if (active) {
    pos = limit(Math.round(engine().transport.state().currentTime*sr),0,frames);
    engine().pause();
    active=false;
  }
  text('play','播放');
}
function tick() {
  if (!panel.open) return;
  if (active) {
    const state = engine().transport.state();
    if (!state.playing) pause();
    else pos = Math.round(state.currentTime * sr);
    drawCursor();
  }
  timer = requestAnimationFrame(tick);
}
function seek(frame) {
  pause();
  pos = limit(frame,0,frames);
  drawCursor();
}
async function listen(joint=false) {
  if (active && !joint) {pause();return;}
  pause();
  engine().pause();
  const mode = document.getElementById('listen-mode');
  if (mode.value!=='mix') {mode.value='mix';mode.dispatchEvent(new Event('change'));}
  const c = clip();
  if (joint) {
    const at = Math.abs(pos-c.start) < Math.abs(pos-c.start-c.length) ? c.start : c.start+c.length;
    pos = Math.max(0,at-2*sr);
    await engine().playRange(pos/sr, Math.min(frames,at+2*sr)/sr);
  } else {
    if (pos>=frames) pos=0;
    await engine().playRange(pos/sr,frames/sr);
  }
  active=true;
  text('play','暂停');
}
async function run(task) {
  if (waiting || pointDrag || moveDrag) return;
  waiting = true;
  panel.setAttribute('aria-busy','true');
  try {await task();}
  catch (e) {info(e.message,true);}
  finally {waiting=false;panel.removeAttribute('aria-busy');}
}
async function commit(command, target=chosen, index=idx) {
  pause();
  const live = engine().getProject();
  if (live.id !== project.id || live.revision !== project.revision) {
    redraw();
    throw Error('工程已变化，已重新读取。请确认片段后再试');
  }
  const message = command==='undo'?'已撤销':command==='redo'?'已重做':'已保存';
  info('正在更新音轨…');
  const data = typeof command==='string' ?
    await engine().mutate('/api/'+command,{},message) :
    await engine().mutate('/api/edit',{command:{...command,track_id:chosen,index:idx}},message);
  if (data) {chosen=target;idx=index;}
  redraw();
  info(data ? message : document.getElementById('notice').textContent||'修改未完成，请稍后重试',!data);
}
function move(target,frame) {
  const changed = target!==chosen;
  return commit({type:'clip_move',target,frame},target,changed ? clips(lane(target)).length : idx);
}
function setCurve(points) {
  return commit({type:'clip_curve',points});
}
function removePoint(i) {
  const pts = curve(clip());
  if (i===0||i===pts.length-1) return;
  pts.splice(i,1);
  return setCurve(pts);
}
function crossfade() {
  const [other] = overlaps().sort((a,b) => {
    const cs = clips(lane(chosen));
    return Math.abs(cs[a].start-pos)-Math.abs(cs[b].start-pos);
  });
  if (other!=null) return commit({type:'clip_crossfade',other});
}
const actions = {
  play:()=>listen(),
  audition:()=>listen(true),
  split:()=>{pause();return commit({type:'clip_split',frame:pos},chosen,idx+1);},
  delete:()=>commit({type:'clip_delete'}),
  undo:()=>commit('undo'),redo:()=>commit('redo'),
  move:()=>move(el('track').value,num('start')),
  in:()=>commit({type:'clip_fade',side:'in',count:num('fade')}),
  out:()=>commit({type:'clip_fade',side:'out',count:num('fade')}),
  blend:crossfade,clear:()=>setCurve([]),
  export:async()=>{
    info('正在导出…');
    const wav = await engine().api('/api/export',{project_id:project.id,revision:project.revision,format:'wav'});
    const link = section('a','','重新下载 WAV');
    link.href=wav.url;
    link.download=wav.filename;
    info('已导出版本 '+wav.revision+' · ');
    el('info').append(link);
    link.click();
  },
  done:()=>panel.close(),
};
for (const [id,action] of Object.entries(actions)) el(id).onclick=()=>run(action);
el('at').onchange=()=>run(()=>{seek(num('at'));el('at').value=sec(pos);});
el('zoom').oninput=zoom;
const frameAt = (event,node) => {
  const box = node.getBoundingClientRect();
  return limit(Math.round((event.clientX-box.left)*frames/box.width),0,frames);
};
el('ruler').onpointerdown=e=>{if (!waiting) seek(frameAt(e,el('ruler')));};

const lanes = el('lanes');
lanes.onpointerdown = e => {
  if (waiting || moveDrag || pointDrag || e.button!==0) return;
  const line = e.target.closest('.cl-lane');
  if (!line) return;
  chosen = line.dataset.track;
  const bar = e.target.closest('.cl-clip');
  idx = bar ? +bar.dataset.index : 0;
  seek(frameAt(e,line));
  inspect();
  if (!bar) return;
  e.preventDefault();
  moveDrag = {id:e.pointerId,line,bar,x:e.clientX,y:e.clientY};
  lanes.setPointerCapture(e.pointerId);
};
lanes.onpointermove = e => {
  const d=moveDrag;
  if (!d || e.pointerId!==d.id) return;
  if (!d.moved && Math.hypot(e.clientX-d.x,e.clientY-d.y)<4) return;
  d.moved=true;
  const line = document.elementFromPoint(e.clientX,e.clientY)?.closest('.cl-lane') || d.line;
  const c = clip();
  const step = d.line.getBoundingClientRect().width / frames;
  d.start=limit(c.start+Math.round((e.clientX-d.x)/step),0,frames-c.length);
  d.target=line.dataset.track;
  d.bar.classList.add('cl-moving');
  d.bar.style.transform=`translate(${(d.start-c.start)*step}px,${e.clientY-d.y}px)`;
  pos = d.start;
  drawCursor();
  info(lane(d.target).label+' · '+sec(d.start)+' 秒');
};
function drop(e) {
  const d = moveDrag;
  if (!d || e.pointerId!==d.id) return;
  moveDrag=null;
  d.bar.classList.remove('cl-moving');
  d.bar.style.transform='';
  if (d.moved && e.type==='pointerup') {
    if (d.start!==clip().start || chosen!==d.target) void run(()=>move(d.target,d.start));
    else info('片段已占满时间线，请先切分再移动');
  }
}
lanes.onpointerup=lanes.onpointercancel=lanes.onlostpointercapture=drop;
lanes.onclick=e=>{
  const bar=e.target.closest('.cl-clip');
  if (!bar || e.detail || waiting) return;
  chosen=bar.parentNode.dataset.track;
  idx=+bar.dataset.index;
  seek(clip().start);
  inspect();
};
const box=el('points');
function dragPoint(e) {
  const d=pointDrag;
  if (!d || d.id!==e.pointerId) return;
  const {i,pts}=d;
  const bounds=box.getBoundingClientRect();
  const frame=Math.round((e.clientX-bounds.left)*(clip().length-1)/bounds.width);
  if (i>0 && i<pts.length-1) pts[i][0]=limit(frame,pts[i-1][0]+1,pts[i+1][0]-1);
  pts[i][1]=Math.round(100*limit(1-(e.clientY-bounds.top)/bounds.height,0,1))/100;
  text('gain',sec(pts[i][0]+clip().start)+' 秒 · '+Math.round(pts[i][1]*100)+'%');
  d.changed=true;
  graph(pts,true);
}
box.onpointerdown=e=>{
  if (waiting || pointDrag || moveDrag || e.button!==0) return;
  pause();
  const pts=curve(clip());
  let i=Number(e.target.dataset.point);
  const insert=Number.isNaN(i);
  if (insert) {
    const f=limit(frameAt(e,box)/frames,0,1)*(clip().length-1);
    i=pts.findIndex(([at])=>at>=Math.round(f));
    if (i>0 && pts[i][0]!==Math.round(f)) {
      if (pts.length>=128) {info('每个片段最多可设 128 个音量点',true);return;}
      pts.splice(i,0,[Math.round(f),1]);
      graph(pts);
    }
  }
  pointDrag={pts,i,id:e.pointerId};
  (insert ? box : e.target).setPointerCapture(e.pointerId);
  if (insert) dragPoint(e);
};
box.onpointermove=dragPoint;
function release(e) {
  const d=pointDrag;
  if (!d || d.id!==e.pointerId) return;
  pointDrag=null;
  if (e.type==='pointerup' && d.changed) void run(()=>setCurve(d.pts));
  else if (d.changed) inspect();
}
box.onpointerup=box.onpointercancel=box.onlostpointercapture=release;
box.ondblclick=e=>{
  const i=Number(e.target.dataset.point);
  if (Number.isInteger(i)) void run(()=>removePoint(i));
};
panel.onkeydown=e=>{
  if (waiting && e.key!=='Tab') {e.preventDefault();return;}
  if (e.target.matches('input,select')) return;
  if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z') {
    e.preventDefault();
    const action = e.shiftKey?'redo':'undo';
    if (!el(action).disabled) void run(actions[action]);
  }
  if (e.key===' '&&!e.target.matches('button')) {e.preventDefault();void run(actions.play);}
  if (e.target.matches('.cl-point')) {
    const i=Number(e.target.dataset.point);
    if (e.key==='Delete'||e.key==='Backspace') {
      e.preventDefault();
      void run(async()=>{await removePoint(i);el('handles').children[i]?.focus();});
    } else if (['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(e.key)) {
      e.preventDefault();
      const pts=curve(clip());
      const delta=['ArrowUp','ArrowRight'].includes(e.key)?.05:-.05;
      const gain=e.key==='Home'?0:e.key==='End'?1:limit(pts[i][1]+delta,0,1);
      if(gain===pts[i][1])return;
      pts[i][1]=Math.round(gain*100)/100;
      void run(async()=>{await setCurve(pts);el('handles').children[i]?.focus();});
    }
  }
};
panel.oncancel=e=>{if(waiting) e.preventDefault();};
panel.onclose=()=>{cancelAnimationFrame(timer);pause();moveDrag=pointDrag=null;};
new ResizeObserver(()=>{if(panel.open && project) zoom();}).observe(panel.querySelector('.cl-viewport'));
open.addEventListener('click',()=>run(async()=>{
  panel.showModal();
  info('正在准备音轨…');
  try {
    const api=engine();
    if (!api || !await api.settle()) throw Error('请等待当前修改保存完成');
    await api.prepareAudio();
    api.pause();
    window.pauseGenerationPreview?.();
    const state=window.trackEditorState;
    const p=api.getProject();
    if (!p?.tracks?.length) throw Error('请先完成歌曲分轨');
    pos=limit(Math.round((state.currentTime||state.selection.start_seconds||0)*p.sample_rate),0,p.frames);
    chosen=state.selection.track_id;
    idx=Math.max(0,p.tracks.find(t=>t.id===chosen)?.clips?.findIndex(c=>c.start<=pos && pos<c.start+c.length)??0);
    redraw();
    info('');
    tick();
  } catch(e) {
    panel.close();
    open.title=e.message;
    const notice=document.getElementById('notice');
    notice.textContent=e.message;
    notice.className='error';
  }
}));
