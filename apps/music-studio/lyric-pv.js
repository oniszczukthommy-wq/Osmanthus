// Only loaded on demand. Audio, draft choices and renders stay in this tab.
const looks = {
  blueprint:'蓝图', specimen:'黑白字排', crimson:'猩红', mint:'薄荷终端', paper:'纸与墨',
  caution:'警示黄', mono:'灰阶色散', synth80:'合成器', noir:'暗色流光', rouge:'胭脂',
  ocean:'深海', gold:'黑金', newsprint:'铅印', magenta:'洋红', transit:'路标', acid:'酸性',
  sunset:'日落', sakura:'樱色', hud:'暗场', vapor:'蒸汽波', forest:'森林', candy:'糖果',
  kraft:'牛皮纸', sumi:'墨朱', hrRuin:'废墟', hrNightRec:'夜视', hrCurse:'旧信'
};
const aspects=['16:9','9:16','1:1','3:4','4:3','4:5','21:9'];
const icons={
  close:'m14 5-7 7 7 7', redo:'m14 5 5 5-5 5M19 10H9a5 5 0 0 0 0 10h2',
  undo:'M10 5l-5 5 5 5M5 10h10a5 5 0 0 1 0 10h-2',
  save:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  collapse:'M4 9h5V4m6 0v5h5M9 20v-5H4m16 0h-5v5',
  shuffle:'M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3.5-1.5 5-4m4-5c1-2 2-3 4-3h3m-3-3 3 3-3 3',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 4v3',
  unlock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8-1m-4 8v3',
  play:'M7 4v16l13-8z', pause:'M7 5h3v14H7zm7 0h3v14h-3z',
  edit:'M4 20l4-1L20 7l-3-3L5 16zM14 7l3 3', left:'m15 6-6 6 6 6', right:'m9 6 6 6-6 6',
  loop:'m16 3 3 3-3 3M19 6H8a5 5 0 0 0-5 5m5 10-3-3 3-3M5 18h11a5 5 0 0 0 5-5',
  check:'m4 12 5 5L20 6'
};
const ico=name=>`<svg width="18" height="18" viewBox="0 0 24 24" fill="${['play','pause'].includes(name)?'currentColor':'none'}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
const button=(name,label,symbol=name,text='')=>`<button type="button" data-pv="${name}" title="${label}" aria-label="${label}">${symbol?ico(symbol):''}${text}</button>`;
const pad=n=>String(n).padStart(2,'0');
const clock=t=>pad(Math.floor(Math.max(0,t)/60))+':'+pad(Math.floor(Math.max(0,t)%60));
const stamp=t=>clock(Math.round(t*1000)/1000)+'.'+String(Math.round(t*1000)%1000).padStart(3,'0');
const limit=(x,a,b)=>Math.max(a,Math.min(b,x));
const drafts=new Map();
const cn=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'word'}):null;

// Keep short Chinese lines whole or make a small number of balanced cuts at word boundaries.
export function phraseLine(text,seconds) {
  const words=text.split('/').map(s=>s.trim()).filter(Boolean);
  if (words.length>1) return words.slice(0,5).concat(words.length>5?[words.slice(5).join('')]:[]);
  const s=words[0]||text;
  if (!cn || !/^[\p{Script=Han}，。！？、]+$/u.test(s) || s.length<6 || seconds<1.65) return [s];
  const stops=[...cn.segment(s)].map(part=>part.index).filter(i=>i>=2 && i<=s.length-2 && !/[，。！？、]/.test(s[i]));
  if (!stops.length) return [s];
  const target=Math.ceil(s.length/2);
  const score=i=>Math.abs(i-target)-(/[，。！？、]/.test(s[i-1])?1:0);
  const at=stops.sort((a,b)=>score(a)-score(b))[0];
  return [s.slice(0,at),s.slice(at)];
}

export function pvLines(lines,start,end) {
  return lines.filter(l=>typeof l?.text==='string' && l.text.trim() && Number.isFinite(l.start) &&
    Number.isFinite(l.end) && l.start<end && l.end>start && l.start<l.end)
    .sort((a,b)=>a.start-b.start).map(l=>{
      const text=l.text.trim().replace(/[\r\n]+/g,' ').replace(/\|/g,'｜').replace(/\*/g,'＊').replace(/!$/,'！')
        .replace(/^\[/,'［').replace(/<(\d+:)/g,'＜$1');
      const parts=phraseLine(text,l.end-l.start);
      return {...l, text:parts.join(''), parts};
    });
}

// Use a word boundary only if its text and timestamp belong to this line.
export function cutTimes(line,parts) {
  const times={}, clean=s=>s.replace(/[^\p{L}\p{N}]/gu,'');
  if (!line.words?.length || clean(line.words.map(w=>w.text).join(''))!==clean(parts.join(''))) return times;
  let count=0;
  const map=new Map();
  for (const word of line.words) {
    if (word.start>=line.start && word.start<line.end) map.set(count,word.start-line.start);
    count+=clean(word.text).length;
  }
  count=0;
  for (let k=1;k<parts.length;k++) {
    count+=clean(parts[k-1]).length;
    if (map.has(count)) times[k]=map.get(count);
  }
  return times;
}

function shell(){
  return `<header class="pv-top">
    ${button('close','返回')}<strong>文字 PV</strong><span class="pv-name"></span>
    <div class="pv-options">
      ${button('undo','撤销')}${button('redo','重做')}
      <select aria-label="画幅" data-pv="aspect">${aspects.map(s=>`<option>${s}</option>`).join('')}</select>
      <select aria-label="分辨率" data-pv="res"><option value="720">720p</option><option value="1080">1080p</option></select>
      ${button('export','导出 MP4','save','导出 MP4')}
    </div>
  </header>
  <div class="pv-body" inert>
    <div class="pv-main">
      <div class="pv-stage"><iframe sandbox="allow-scripts" title="JIZURA 文字 PV" tabindex="-1"></iframe></div>
      <div class="pv-transport">
        ${button('play','播放')}<time data-pv="now"></time>
        <div class="pv-track"><canvas></canvas><div class="pv-progress"></div>
          <input data-pv="seek" aria-label="播放进度" type="range" step="0.01">
        </div>
        <time data-pv="duration"></time>${button('loop','循环播放')}${button('expand','放大预览')}
      </div>
      <div class="pv-strip">
        <div class="pv-heading"><strong>画面风格</strong>${button('shuffle','重排未锁定的分镜','shuffle','换一版')}
          <span class="pv-spacer"></span>${button('left','上一组风格')}${button('right','下一组风格')}
        </div>
        <div class="pv-looks"></div>
      </div>
    </div>
    <div class="pv-rail">
      <div class="pv-heading"><strong>歌词分镜</strong><span class="pv-count"></span>
        <span class="pv-spacer"></span>${button('follow','回到播放位置',null,'跟随播放')}</div>
      <div class="pv-lines"></div>
      <div class="pv-bottom">
        <div class="pv-range"><select data-pv="from" aria-label="从这句开始"></select><span>至</span>
          <select data-pv="to" aria-label="在这句结束"></select></div>
        <div class="pv-meta"><a href="/jizura-LICENSE.txt" target="_blank" rel="noopener">JIZURA ↗</a>
          <span class="pv-spacer"></span>${button('project','下载 JIZURA 工程',null,'保存工程')}</div>
      </div>
    </div>
  </div>
  <div class="pv-loading" role="status">正在分析节拍…</div>
  <div class="pv-exporting" hidden><strong>正在导出 MP4</strong><progress value="0" max="1"></progress>
    <output></output>${button('cancel','取消导出',null,'取消')}</div>
  <div class="pv-notice" role="status" hidden></div>`;
}

function download(blob,name) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}

async function readAudio(src,signal) {
  if (src instanceof Blob) return src;
  const url=new URL(src,location.href);
  if (url.origin!==location.origin || !['blob:','http:','https:'].includes(url.protocol)) throw Error('请选择本地音频。');
  const response=await fetch(url,{signal,redirect:'error'});
  if (!response.ok) throw Error('无法读取完整音频，请稍后重试。');
  return response.blob();
}

function paintWave(canvas,peaks,start,end,duration) {
  const ctx=canvas.getContext('2d'), width=canvas.width=canvas.clientWidth*2, height=canvas.height=72;
  const at=t=>Math.floor(peaks.length*t/duration);
  const peak=Math.max(.01,...peaks);
  for (let x=0;x<width;x+=7) {
    const y=Math.max(4,Math.max(...peaks.slice(at(start+(end-start)*x/width),at(start+(end-start)*(x+7)/width)+1))/peak*height);
    ctx.fillStyle='#62697a';
    ctx.fillRect(x,(height-y)/2,4,y);
  }
}

// Text-only PV previews use a monotonic clock; exports have no synthetic audio track.
function silentPlayer() {
  let paused=true, offset=0;
  const now=()=>performance.now()/1000;
  return {
    get paused(){return paused;},
    get currentTime(){return paused?offset:now()-offset;},
    set currentTime(t){offset=paused?t:now()-t;},
    async play(){if(paused){offset=now()-offset;paused=false;this.onplaying?.();}},
    pause(){if(!paused){offset=this.currentTime;paused=true;this.onpause?.();}}
  };
}

export async function openLyricPV(source) {
  if (document.getElementById('lyric-pv')) return;
  const title=source.title||'未命名歌曲', artist=source.artist||'';
  if (!source.rawLyrics?.trim() && !source.lines?.length) throw Error('请先输入歌词。');
  if (!document.querySelector('link[data-pv-css]')) {
    const link=document.createElement('link');
    link.rel='stylesheet';link.href='/lyric-pv.css';link.dataset.pvCss='';
    document.head.append(link);
  }
  const box=document.createElement('dialog');
  box.id='lyric-pv';box.setAttribute('aria-label','文字 PV');
  box.innerHTML=shell();
  const q=sel=>box.querySelector(sel), ui=key=>q(`[data-pv="${key}"]`);
  const frame=q('iframe'), body=q('.pv-body'), list=q('.pv-lines'), strip=q('.pv-looks');
  const track=q('.pv-track canvas'), loading=q('.pv-loading'), progress=q('.pv-exporting');
  const top=q('.pv-options'), toast=q('.pv-notice'), channel=new MessageChannel();
  const compact=matchMedia('(max-width:805px)');
  function moveShuffle() {
    if(compact.matches) q('.pv-count').after(ui('shuffle'));
    else q('.pv-strip strong').after(ui('shuffle'));
  }
  moveShuffle();
  compact.addEventListener('change',moveShuffle);
  const player=source.audio?new Audio():silentPlayer(), controller=new AbortController();
  const send=(type,data={})=>channel.port1.postMessage({type,...data});
  let data, pending, scene, draftKey, start, end, inPoint, outPoint, lines, blobURL;
  let edited=-1, current=-1, nextFrame, lastTime=-1, timeout, noticeTimer, folded=false;
  let following=true, canPlay=false, working=false, first=true;
  const undo=[], redo=[], queue=[];
  const fileName=(title+(source.version?' - '+source.version:'')).replace(/[\\/:*?"<>|]+/g,'_').slice(0,90);
  const range=()=>({t0:inPoint,t1:outPoint});
  const pressed=(b,on)=>b.setAttribute('aria-pressed',String(on));
  function notify(message) {
    clearTimeout(noticeTimer);toast.hidden=false;toast.textContent=message;
    noticeTimer=setTimeout(()=>toast.hidden=true,3500);
  }
  function fail(message) {
    if (working) finish();
    if (canPlay) notify(message);
    else {clearTimeout(timeout);loading.textContent=message;}
  }
  function seek(time) {
    player.currentTime=limit(time,inPoint,outPoint);
    update(true);
  }
  function setFollow(value) {
    following=value;
    ui('follow').hidden=value;
  }
  function center(row) {
    if (!row || !following || edited!==-1) return;
    const y=row.getBoundingClientRect().top-list.getBoundingClientRect().top;
    list.scrollTo({top:list.scrollTop+y-(list.clientHeight-row.offsetHeight)*.42,
      behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'});
  }
  // Show a poster while cued at the start, without advancing the media clock.
  function frameTime(t) {
    if (!player.paused || Math.abs(t-inPoint)>.001) return t;
    const next=lines.find(l=>l.end>inPoint);
    const lead=next?.start-inPoint;
    const offset=lead>1.5?Math.min(lead*.5,1.4):Math.max(0,lead||0)+.43;
    return Math.min(t+offset,outPoint-.01);
  }
  function update(force=false) {
    const t=player.currentTime;
    if (!force && Math.abs(lastTime-t)<1/35) return;
    lastTime=t;
    ui('now').textContent=clock(t-inPoint);
    ui('seek').value=t;
    q('.pv-track').style.setProperty('--played',(100*limit((t-inPoint)/(outPoint-inPoint),0,1))+'%');
    send('frame',{time:frameTime(t)});
    const i=lines.findLastIndex(line=>line.start<=t+.0005);
    if (current!==i || force) {
      list.children[current]?.removeAttribute('aria-current');
      current=i;
      const row=list.children[i];
      if (row) {
        row.setAttribute('aria-current','true');
        if (!force) center(row);
      }
    }
  }
  function enforceEnd(){
    if (player.paused || !box.open) return;
    if (player.currentTime>=outPoint) {
      if (ui('loop').getAttribute('aria-pressed')==='true') seek(inPoint);
      else { player.pause(); seek(outPoint);return; }
    }
  }
  function tick(){
    enforceEnd();
    if (player.paused || !box.open) return;
    update();
    nextFrame=requestAnimationFrame(tick);
  }
  function play() {
    if (player.currentTime>=outPoint-.015) seek(inPoint);
    player.play().catch(error=>{if(error.name!=='AbortError')notify('请点击播放重试');});
  }
  const toggle=()=>{if (player.paused) play();else {player.pause();update(true);}};
  function playerIcon() {
    ui('play').innerHTML=ico(player.paused?'play':'pause');
    ui('play').title=player.paused?'播放':'暂停';
    ui('play').setAttribute('aria-label',ui('play').title);
  }
  player.ontimeupdate=enforceEnd;
  player.onplaying=()=>{lastTime=-1;playerIcon();cancelAnimationFrame(nextFrame);tick();};
  player.onpause=()=>{playerIcon();cancelAnimationFrame(nextFrame);if(canPlay && !working) update(true);};
  player.onended=()=>{if(ui('loop').getAttribute('aria-pressed')==='true'){seek(inPoint);play();}};
  const wave=()=>{
    if(data.peaks) paintWave(track,data.peaks,inPoint,outPoint,data.duration);
    else {
      const ctx=track.getContext('2d'),w=track.width=track.clientWidth*2;
      track.height=72;ctx.fillStyle='#62697a';
      for (const l of lines) {
        const x=(l.start-inPoint)/(outPoint-inPoint)*w;
        ctx.fillRect(x,24,Math.max(1,(l.end-l.start)/(outPoint-inPoint)*w-5),24);
      }
    }
    q('.pv-progress').style.maskImage='url('+track.toDataURL()+')';
  };
  const resize=new ResizeObserver(()=>{if (data && lines?.length) wave();});
  function bounds(reset=false) {
    const a=Number(ui('from').value),b=Number(ui('to').value);
    inPoint=a<0?start:Math.max(start,lines[a].start);
    outPoint=b<0?end:Math.min(end,lines[b].end);
    for (const o of ui('from').options) o.disabled=b>=0 && Number(o.value)>b;
    for (const o of ui('to').options) o.disabled=Number(o.value)>=0 && Number(o.value)<a;
    for (const [i,row] of [...list.children].entries()) {
      row.hidden=(a>=0 && i<a)||(b>=0 && i>b);
      row.querySelector('time').textContent=clock(lines[i].start-inPoint);
    }
    ui('seek').min=inPoint;ui('seek').max=outPoint;
    ui('duration').textContent=clock(outPoint-inPoint);
    wave();
    if (reset) {setFollow(true);seek(inPoint);center(list.children[current]);}
  }
  function buildLines() {
    list.replaceChildren();
    const opt=(s,t,i)=>s.add(new Option(t,i));
    opt(ui('from'),start?'片段开头':'歌曲开头',-1);
    opt(ui('to'),end<data.duration-.05?'片段结束':'歌曲结束',-1);
    for (const [i,line] of lines.entries()) {
      const row=document.createElement('div');
      row.dataset.row=i;
      row.innerHTML=`<button type="button" data-pv="line"><time></time><span></span></button>
        <div class="pv-actions">${button('edit','调整断句')}${button('roll','重排这一句','shuffle')}${button('lock','锁定分镜','unlock')}</div>`;
      list.append(row);
      for (const k of ['from','to']) opt(ui(k),pad(i+1)+'  '+line.text,i);
    }
  }
  function partsAt(i) {return scene.rows[i].parts||lines[i].parts;}
  function rows() {
    for (const [i,row] of [...list.children].entries()) {
      const node=row.querySelector('span'), parts=partsAt(i);
      node.replaceChildren();
      parts.forEach((part,k)=>{
        if (k) { const cut=document.createElement('i');cut.textContent='/';node.append(cut); }
        node.append(part);
      });
      const locked=!!scene.rows[i].lockedCuts;
      const lock=row.querySelector('[data-pv=lock]');
      pressed(lock,locked);
      lock.innerHTML=ico(locked?'lock':'unlock');
      lock.title=locked?'解除锁定':'锁定分镜';
      lock.setAttribute('aria-label',lock.title);
      for(const action of row.querySelectorAll('[data-pv=edit],[data-pv=roll]')) action.disabled=locked;
    }
    ui('shuffle').disabled=scene.rows.every(row=>row.lockedCuts);
  }
  function compose(){
    const lyrics=[],overrides={};
    lines.forEach((line,i)=>{
      const parts=partsAt(i), {lockedCuts,lockedSeed,keptCuts,reroll}=scene.rows[i];
      lyrics.push(`[${stamp(line.start)}]${parts.join('/')}`);
      overrides[i]={cuts:parts.length,cutTime:cutTimes(line,parts),lock:!!lockedCuts,lockedCuts,lockedSeed,keptCuts,reroll};
    });
    send('compose',{style:scene.style, aspect:scene.aspect, seed:scene.seed, time:frameTime(player.currentTime),
      title,artist,lyrics:lyrics.join('\n'), overrides,count:lines.length,
      lastDur:lines.at(-1).end-lines.at(-1).start});
    ui('aspect').value=scene.aspect;
    ui('undo').disabled=!undo.length;ui('redo').disabled=!redo.length;
    for(const b of strip.children) pressed(b,b.value===scene.style);
    rows();
    drafts.set(draftKey,scene);
    if (drafts.size>8) drafts.delete(drafts.keys().next().value);
  }
  function change(patch) {
    undo.push(scene);if (undo.length>40) undo.shift();
    redo.length=0;
    scene={...scene,...patch};
    compose();
  }
  function patchLine(i,patch) {
    const next=scene.rows.slice();
    next[i]={...next[i],...patch};
    change({rows:next});
  }
  function endEdit(){
    if (edited<0) return;
    list.children[edited].classList.remove('is-editing');q('.pv-split')?.remove();edited=-1;
  }
  function edit(i) {
    if (edited===i) return endEdit();
    endEdit();player.pause();edited=i;
    seek(lines[i].start+.24);
    const target=list.children[i];
    target.classList.add('is-editing');
    const panel=document.createElement('div');
    panel.className='pv-split';
    const field=document.createElement('input');
    field.type='text';field.setAttribute('aria-label','用斜线分隔歌词');
    field.value=partsAt(i).join('/');
    panel.append(field);
    panel.insertAdjacentHTML('beforeend',`<div>${button('break','在光标处插入斜线',null,'插入 /')}${button('one','整句显示',null,'整句')}${button('ok','确认断句','check','完成')}</div>`);
    target.append(panel);
    const apply=()=>{
      const parts=field.value.split('/').filter(s=>s.trim());
      if (parts.join('')!==lines[i].text) return notify('在原歌词中插入 / 来断句');
      if (parts.length>Math.max(1,Math.min(6,Math.floor((lines[i].end-lines[i].start)/.23)))) return notify('切分过密，请减少断句');
      endEdit();patchLine(i,{parts,keptCuts:undefined});seek(lines[i].start+.25);center(target);
    };
    ui('break').onclick=()=>{field.setRangeText('/',field.selectionStart,field.selectionStart,'end');field.focus();};
    ui('one').onclick=()=>{field.value=lines[i].text;field.focus();};
    ui('ok').onclick=apply;
    field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)apply();};
    target.scrollIntoView({block:'nearest'});field.focus();field.setSelectionRange(field.value.length,field.value.length);
  }
  function thumb(){
    if (!box.open || !queue.length || working) return;
    const key=queue.shift();
    const sample=Array.from(title==='文字 PV'?lines[0].text:title).slice(0,4).join('');
    send('thumb',{key,sample:sample||'回声'});
  }
  function buildLooks(keys) {
    for (const [key,label] of Object.entries(looks)) {
      if (!keys.includes(key)) continue;
      const b=document.createElement('button');
      b.type='button';b.value=key;b.dataset.pv='style';
      b.innerHTML=`<img alt=""><span>${label}</span>`;
      strip.append(b);queue.push(key);
    }
    thumb();
  }
  function loadSong() {
    start=Math.max(0,Number(source.start)||0);
    end=Math.min(data.duration,Number(source.end)||data.duration);
    lines=pvLines(data.lines||source.lines,start,end);
    if (!lines.length) return fail('当前片段没有可用的歌词。');
    const aspect=aspects.includes(source.aspect)?source.aspect:'16:9';
    draftKey=JSON.stringify([String(source.audio),title,artist,aspect,start,end,lines.map(l=>[l.text,l.parts,l.start,l.end])]);
    scene=drafts.get(draftKey)||{aspect,style:'blueprint',seed:78210675,rows:lines.map(()=>({}))};
    player.volume=limit(source.volume??1,0,1);
    setFollow(true);buildLines();bounds();buildLooks(data.styles);
    player.currentTime=limit(source.time??start,start,end);
    compose();update(true);
    ui('export').disabled=!data.canEncode;
    if (!data.canEncode) ui('export').title='请用支持音视频编码的 Chrome 或 Edge 打开';
  }
  function finish() {
    working=false;progress.hidden=true;
    body.inert=false;top.inert=false;ui('close').disabled=false;
    thumb();
  }
  function exportVideo(){
    endEdit();player.pause();working=true;
    body.inert=true;top.inert=true;ui('close').disabled=true;
    progress.hidden=false;q('progress').value=0;q('output').textContent='0%';
    ui('cancel').disabled=false;ui('cancel').focus();
    send('export',{range:range(),res:Number(ui('res').value)});
  }
  channel.port1.onmessage=({data:msg})=>{
    if (!box.open) return;
    switch (msg.type) {
      case 'connected':
        pending.then(blob=>{
          if (box.open && (blob||!source.audio)) send('load',{blob,rawLyrics:source.rawLyrics,start:source.start,end:source.end});
        });
        break;
      case 'ready':data=msg;loadSong();break;
      case 'plan':
        q('.pv-count').textContent=msg.cuts+' 镜';
        if(first){
          first=false;canPlay=true;clearTimeout(timeout);loading.hidden=true;body.inert=false;top.inert=false;
          center(list.children[current]);resize.observe(track);
          q('[data-pv=style][aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
          if(source.playing) play();
        }
        break;
      case 'thumb':
        if (msg.url) strip.querySelector(`[value="${msg.key}"] img`).src=msg.url;
        requestAnimationFrame(thumb);
        break;
      case 'locked':patchLine(msg.row,msg.snapshot);break;
      case 'progress':
        q('progress').value=msg.progress;q('output').textContent=Math.round(msg.progress*100)+'%';break;
      case 'movie':finish();download(msg.blob,fileName+'.mp4');notify('已导出 MP4');break;
      case 'file':download(new Blob([JSON.stringify(msg.project,null,1)],{type:'application/json'}),fileName+'.json');break;
      case 'cancelled':finish();notify('已取消导出');break;
      case 'error':fail(msg.message);break;
    }
  };

  function expand(){
    folded=!folded;
    box.classList.toggle('is-cinema',folded);
    ui('expand').innerHTML=ico(folded?'collapse':'expand');
    ui('expand').title=folded?'退出放大':'放大预览';
    ui('expand').setAttribute('aria-label',ui('expand').title);
  }
  ui('close').onclick=()=>box.close();
  ui('cancel').onclick=()=>{ui('cancel').disabled=true;send('cancel');};
  ui('play').onclick=toggle;
  q('.pv-stage').onclick=toggle;
  ui('seek').oninput=()=>{setFollow(true);seek(Number(ui('seek').value));center(list.children[current]);};
  pressed(ui('loop'),false);
  ui('loop').onclick=()=>pressed(ui('loop'),ui('loop').getAttribute('aria-pressed')!=='true');
  ui('expand').onclick=expand;
  ui('export').onclick=exportVideo;
  ui('project').onclick=()=>send('project');
  ui('follow').onclick=()=>{setFollow(true);center(list.children[current]);};
  ui('from').onchange=ui('to').onchange=()=>{endEdit();bounds(true);};
  ui('aspect').onchange=()=>change({aspect:ui('aspect').value});
  ui('shuffle').onclick=()=>change({seed:Math.floor(Math.random()*1e9),
    rows:scene.rows.map(row=>row.lockedCuts?row:{parts:row.parts})});
  for(const [key,to,from] of [['undo',redo,undo],['redo',undo,redo]]) {
    ui(key).onclick=()=>{if(from.length){endEdit();to.push(scene);scene=from.pop();compose();}};
  }
  for(const event of ['wheel','touchmove']) list.addEventListener(event,()=>setFollow(false),{passive:true});
  list.onclick=e=>{
    const b=e.target.closest('button');
    if (!b?.closest('[data-row]')) return;
    const i=Number(b.closest('[data-row]').dataset.row);
    switch(b.dataset.pv){
      case 'line':endEdit();setFollow(true);seek(lines[i].start);center(list.children[i]);break;
      case 'edit':edit(i);break;
      case 'roll':endEdit();seek(lines[i].start+.35);patchLine(i,{keptCuts:undefined,reroll:(scene.rows[i].reroll||0)+1});break;
      case 'lock':
        if (scene.rows[i].lockedCuts) patchLine(i,{keptCuts:scene.rows[i].lockedCuts,lockedCuts:undefined,lockedSeed:undefined});
        else send('lock',{row:i});
        break;
    }
  };
  strip.onclick=e=>{
    const b=e.target.closest('button');
    if (b && b.value!==scene.style) change({style:b.value});
  };
  for (const [name,sign] of [['left',-1],['right',1]]) ui(name).onclick=()=>strip.scrollBy({left:sign*strip.clientWidth*.85,behavior:'smooth'});
  box.onkeydown=e=>{
    e.stopPropagation();
    if (!canPlay || working || e.target.matches('input:not([type=range]),select')) return;
    if (e.code==='Space' && !e.target.matches('button')) {e.preventDefault();if(!e.repeat)toggle();}
    if ((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z') {e.preventDefault();ui(e.shiftKey?'redo':'undo').click();}
  };
  box.oncancel=e=>{
    if (working || edited>=0 || folded) {
      e.preventDefault();
      if (folded) expand(); else if (!working) endEdit();
    }
  };
  box.onclose=()=>{
    const time=player.currentTime,playing=!player.paused;
    player.ontimeupdate=player.onpause=player.onplaying=player.onended=null;
    player.pause();if (source.audio) {player.removeAttribute('src');player.load();}
    clearTimeout(timeout);clearTimeout(noticeTimer);
    cancelAnimationFrame(nextFrame);controller.abort();resize.disconnect();
    compact.removeEventListener('change',moveShuffle);
    channel.port1.close();channel.port2.close();box.remove();
    if(blobURL) URL.revokeObjectURL(blobURL);
    source.onClose?.(canPlay?{time,playing}:null);
  };
  q('.pv-name').textContent=[title==='文字 PV'?'':title,source.version,!source.audio?'无配乐':''].filter(Boolean).join('  ·  ');
  top.inert=true;
  if (!source.audio) loading.textContent='正在编排文字…';
  pending=!source.audio ? Promise.resolve(null) : readAudio(source.audio,controller.signal).then(blob=>{
    if (box.open) player.src=blobURL=URL.createObjectURL(blob);
    return blob;
  }).catch(e=>{if (box.open)fail(e.message);});
  frame.onload=()=>frame.contentWindow?.postMessage('osmanthus:pv','*',[channel.port2]);
  frame.src='/jizura.html';
  document.body.append(box);box.showModal();
  timeout=setTimeout(()=>fail('加载超时，请返回重试。'),30000);
}
