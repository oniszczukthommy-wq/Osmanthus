// The player owns the only clock. Display settings never touch an audio element.
const preferenceKey = 'osmanthus.lyrics.v1';
const options = {
  effect: {off:'原样', focus:'聚焦', shine:'流光', wave:'波浪', dust:'星尘'},
  mode: {line:'逐行', word:'逐字', pair:'双行'},
  face: {sans:'黑体', serif:'宋体'},
  size: {small:'小', regular:'中', large:'大'},
  align: {start:'左对齐', center:'居中'},
};
const defaults = {effect:'focus',mode:'line',face:'sans',size:'regular',align:'start'};
function readPreferences() {
  const values = {...defaults};
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));
    for (const key in options) if (Object.hasOwn(options[key],saved?.[key])) values[key] = saved[key];
  } catch { /* Storage is optional in private sessions. */ }
  return values;
}
const prefs = readPreferences();
const symbols = {
  off:'M4 8h16M4 12h16M4 16h16',
  focus:'M3 9V5h4m10 0h4v4m0 6v4h-4M7 19H3v-4m4-3h10',
  shine:'m5 20 9-16m-2 16 7-13M4 12l3-5',
  wave:'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  dust:'m9 3 1.6 5.4L16 10l-5.4 1.6L9 17l-1.6-5.4L2 10l5.4-1.6L9 3Zm9 10v8m-4-4h8M19 3v3m-1.5-1.5h3',
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  close:'m5 9 7 7 7-7',
  follow:'M12 2v4m0 12v4M2 12h4m12 0h4M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
};
const icon = key => `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${symbols[key]}"/></svg>`;
const choices = (key,label) => `<div class="verse-options" role="group" aria-label="${label}">${Object.entries(options[key]).map(([value,text])=>
  `<button type="button" data-verse-set="${key}" value="${value}" aria-pressed="${prefs[key]===value}">${key==='effect'?icon(value):''}${text}</button>`).join('')}</div>`;

export function lyricControls(full=false) {
  return `<div class="studio-detail-lyric-heading verse-controls">
    ${full?`<button type="button" data-verse-close aria-label="收起歌词" title="收起歌词">${icon('close')}</button>`:'<h2>歌词</h2>'}
    ${choices('effect','歌词特效')}
    <button type="button" data-verse-pv aria-label="文字 PV" aria-haspopup="dialog" title="文字 PV"><span>文字</span> PV</button>
    <button type="button" data-lyrics-follow aria-pressed="true" aria-label="跟随播放" title="跟随播放">${icon('follow')}</button>
    <button type="button" data-verse-type aria-label="歌词排版" title="歌词排版" aria-expanded="false">Aa</button>
    ${full?'':`<button type="button" data-verse-expand aria-label="展开歌词" title="展开歌词">${icon('expand')}</button>`}
  </div>`;
}

// Preserve punctuation and original spacing. Never divide a line evenly into fake syllables.
export function matchedWords(text,line) {
  const words=line?.words;
  if (!Array.isArray(words) || !words.length) return null;
  const chars=Array.from(text), parts=[];
  const token=s=>s.replace(/[^\p{L}\p{N}]/gu,'');
  let start=0, cursor=0, last=line.start;
  for (const word of words) {
    if (!Number.isFinite(word?.start) || !Number.isFinite(word.end) || word.start<last ||
        word.end<=word.start || word.end>line.end || typeof word.text!=='string') return null;
    const target=token(word.text);
    if (!target) return null;
    for (const char of target) {
      while (cursor<chars.length && !token(chars[cursor])) cursor++;
      if (chars[cursor++]!==char) return null;
    }
    while (cursor<chars.length && !token(chars[cursor])) cursor++;
    parts.push({text:chars.slice(start,cursor).join(''),start:word.start,end:word.end});
    start=cursor;
    last=word.end;
  }
  return cursor===chars.length ? parts : null;
}

// The line index addresses the original text, including rows skipped by alignment.
export function lyricFocus(lines,index,time) {
  const pos=index<0 ? lines.findLastIndex(line=>line.start<=time)
                    : lines.findIndex((line,i)=>(line.index??i)===index);
  const focus=Math.max(0,pos);
  const next=lines[focus+1] ? (lines[focus+1].index??focus+1) : -1;
  return {row:lines[focus]?.index??focus,next};
}

// Effects sample the active cue's media time. Pausing, seeking or replaying a
// phrase always produces the same frame. Only actual word timing drives --sung.
const datasets=new WeakMap();
const reduceMotion=typeof window==='undefined'?null:window.matchMedia('(prefers-reduced-motion: reduce)');
const splitGlyphs=typeof Intl.Segmenter==='function' ? new Intl.Segmenter(undefined,{granularity:'grapheme'}) : null;
const clamp=value=>Math.max(0,Math.min(value,1));
function clearWords(row) {
  if (!row || !datasets.has(row)) return;
  row.textContent=datasets.get(row).text;
  row.classList.remove('verse-words');
  datasets.delete(row);
}

function makeGlyphs(row,text,parts,effect) {
  const glyphs=[];
  const animated=['dust','wave','shine'].includes(effect);
  if (!animated && !parts) return glyphs;
  const fragment=document.createDocumentFragment();
  const groups=parts || [{text}];
  for (const group of groups) {
    const units=animated && splitGlyphs ? [...splitGlyphs.segment(group.text)].map(item=>item.segment)
      : animated ? Array.from(group.text) : [group.text];
    group.nodes=[];
    for (const str of units) {
      const node=document.createElement('span');
      node.textContent=str;
      node.className='verse-unit';
      fragment.append(node);
      group.nodes.push(node);
      glyphs.push(node);
    }
  }
  row.classList.toggle('verse-words',!!parts);
  row.replaceChildren(fragment);
  return glyphs;
}

// Sample the chosen typeface's contours once when a cue or layout changes.
function dustField(row,glyphs) {
  const font=getComputedStyle(row);
  const em=parseFloat(font.fontSize),pad=Math.ceil(em*1.4);
  const canvas=document.createElement('canvas');
  const width=row.clientWidth,height=row.clientHeight+2*pad;
  if (!width || !height || width*height>1400000) return null;
  const ratio=Math.min(2,devicePixelRatio||1);
  canvas.className='verse-dust';
  canvas.setAttribute('aria-hidden','true');
  canvas.width=Math.ceil(width*ratio);
  canvas.height=Math.ceil(height*ratio);
  canvas.style.height=height+'px';
  canvas.style.top=-pad+'px';
  const ctx=canvas.getContext('2d');
  const mask=document.createElement('canvas');
  mask.width=width;
  mask.height=height;
  const ink=mask.getContext('2d',{willReadFrequently:true});
  if (!ctx || !ink) return null;
  ink.font=`${font.fontWeight} ${font.fontSize} ${font.fontFamily}`;
  ink.textBaseline='middle';
  for (const glyph of glyphs) {
    ink.fillText(glyph.textContent,glyph.offsetLeft,glyph.offsetTop+glyph.offsetHeight/2+pad);
  }
  const alpha=ink.getImageData(0,0,width,height).data;
  const points=[];
  let seed=421;
  const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const step=Math.max(1,Math.floor(em/24));
  for (let y=0;y<height;y+=step) for(let x=0;x<width;x+=step) {
    if (alpha[(y*width+x)*4+3]<105 || random()<.35) continue;
    points.push({x,y,phase:random(),dx:random()-.32,dy:random()+.16,r:random()});
  }
  const dots=points.length<=1450?points:Array.from({length:1450},()=>points[Math.floor(random()*points.length)]);
  ctx.scale(ratio,ratio);
  row.append(canvas);
  return {canvas,ctx,dots,em,width,height,color:font.color};
}

function paintDust(field,phase,elapsed) {
  const {canvas,ctx,dots,em,width,height,color}=field;
  const gather=clamp(1-phase*4.6),scatter=clamp((phase-.71)/.29);
  const spread=gather*gather+scatter*scatter;
  ctx.clearRect(0,0,width,height);
  ctx.fillStyle=color;
  for (const p of dots) {
    const life=(p.phase+elapsed*(.42+.26*p.r))%1;
    const drift=life*life;
    const v=spread*(.35+p.phase)+.8*drift;
    const x=p.x+em*(v*p.dx*1.5+.11*Math.sin(5*life+p.phase*4));
    const y=p.y-em*v*p.dy*1.36;
    ctx.globalAlpha=clamp((1-life)*(.36+.78*p.r)+spread*.32);
    const size=(.55+1.42*p.r)*(em/35)**.6;
    ctx.fillRect(x,y,size,size);
    if (p.r>.968 && life<.85) {
      ctx.globalAlpha*=.5;
      ctx.fillRect(x-size,y+.5,size*3.2,.8);
      ctx.fillRect(x+.5,y-size,.8,size*3.2);
    }
  }
  ctx.globalAlpha=1;
}

function highlight(row,line,time) {
  if (!line || !row) return;
  const effect=reduceMotion?.matches?'off':prefs.effect;
  const key=[effect,prefs.mode,prefs.face,prefs.size,prefs.align].join('.');
  let cache=datasets.get(row);
  if (cache?.line!==line || cache?.key!==key) {
    clearWords(row);
    const text=row.textContent;
    const parts=prefs.mode==='word' ? matchedWords(text,line) : null;
    const glyphs=makeGlyphs(row,text,parts,effect);
    cache={key,line,text,parts,glyphs};
    datasets.set(row,cache);
  }
  if (cache.last===time) return;
  cache.last=time;
  for (const part of cache.parts || []) {
    const progress=clamp((time-part.start)/(part.end-part.start));
    if (part.progress===progress) continue;
    part.progress=progress;
    part.nodes.forEach((node,i)=>node.style.setProperty('--sung',(100*clamp(progress*part.nodes.length-i)).toFixed(1)+'%'));
  }
  const {glyphs}=cache;
  if (!glyphs.length) return;
  const elapsed=time-line.start,phase=clamp(elapsed/(line.end-line.start));
  if (effect==='dust') {
    if (cache.field===undefined) cache.field=dustField(row,glyphs);
    if (cache.field) {
      paintDust(cache.field,phase,elapsed);
      const depth=clamp(1-phase*6)+clamp((phase-.83)*6);
      for (const g of glyphs) g.style.opacity=String(.94-.69*depth);
    }
    return;
  }
  for (const [i,glyph] of glyphs.entries()) {
    if (effect==='wave') {
      const a=elapsed*5.15-i*.88;
      const lift=(.5+.5*Math.sin(a))**2;
      glyph.style.transform=`translateY(${(.11-lift*.42).toFixed(3)}em) rotate(${(-4*Math.cos(a)).toFixed(2)}deg) scale(${(1+lift*.115).toFixed(3)})`;
      glyph.style.setProperty('--crest',lift.toFixed(2));
    } else if (effect==='shine') {
      const band=phase*(glyphs.length+2.4)-1.2-i;
      const light=Math.exp(-band*band*.52);
      glyph.style.setProperty('--shine',light.toFixed(3));
      if (!cache.parts) {
        glyph.style.color=`color-mix(in srgb,var(--song-green) ${(light*100).toFixed(1)}%,#eff4ff)`;
      }
    }
  }
}

export function createLyricDisplay() {
  const root=document.getElementById('os-mix-28');
  const q=(sel,at=document)=>at.querySelector(sel);
  const caches=new WeakMap();
  let screen, picker, opener, returnTo, current, lastCover;
  const scrollBehavior=()=>matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
  const control=()=>q('#studio-player [data-player="lyrics"]');
  const setFollow=(surface,follow)=>{
    const button=q('[data-lyrics-follow]',surface.parentElement);
    surface.dataset.follow=String(follow);
    if (button) {
      button.setAttribute('aria-pressed',String(follow));
      button.title=follow?'暂停跟随':'回到当前歌词';
      button.setAttribute('aria-label',button.title);
    }
    delete surface.dataset.lyricStamp;
  };
  function applyStyle(surface) {
    const heading=opener && picker && opener.closest('.verse-controls')?.parentElement===surface.parentElement ? picker : null;
    const cache=caches.get(surface);
    const enabled=!!cache?.byRow.size;
    const active=(!enabled || (prefs.mode==='word' && !cache.hasWords))?'line':prefs.mode;
    if (heading) {
      for (const btn of heading.querySelectorAll('[data-verse-set="mode"]')) {
        btn.disabled=btn.value==='word' ? !cache?.hasWords : btn.value==='pair' && !enabled;
        btn.setAttribute('aria-pressed',String(btn.value===active));
        btn.title=btn.disabled?(enabled?'这首歌暂无逐字时间':'播放并同步后可用'):btn.textContent;
      }
    }
    const {size,face,align}=prefs;
    Object.assign(surface.dataset,{mode:active,size,face,align,effect:prefs.effect});
    delete surface.dataset.lyricStamp;
  }
  function format() {
    for (const b of document.querySelectorAll('[data-verse-set]')) {
      b.setAttribute('aria-pressed',String(b.value===prefs[b.dataset.verseSet]));
    }
    for (const surface of document.querySelectorAll('[data-lyrics-song]')) applyStyle(surface);
    try { localStorage.setItem(preferenceKey,JSON.stringify(prefs)); } catch {}
  }
  function closePicker(focus=false) {
    if (!picker) return;
    picker.remove();
    picker=null;
    opener.setAttribute('aria-expanded','false');
    if (focus) opener.focus({preventScroll:true});
  }
  function positionPicker() {
    if (!picker) return;
    if (!opener.getClientRects().length) return closePicker();
    const a=opener.getBoundingClientRect(),w=picker.offsetWidth,h=picker.offsetHeight;
    picker.style.left=`${Math.max(10,Math.min(innerWidth-w-10,a.right-w+12))}px`;
    picker.style.top=`${Math.max(10, a.bottom+10+h<=innerHeight-10 ? a.bottom+10 : a.top-h-10)}px`;
  }
  function togglePicker(button) {
    const same=picker && button===opener;
    closePicker();
    if (same) return;
    opener=button;
    opener.setAttribute('aria-expanded','true');
    picker=document.createElement('section');
    picker.id='verse-type-menu';
    picker.setAttribute('aria-label','歌词排版');
    picker.innerHTML=`<div><span>显示</span>${choices('mode','歌词显示方式')}</div>
      <div><span>字体</span>${choices('face','歌词字体')}</div>
      <div><span>字号</span>${choices('size','歌词字号')}</div>
      <div><span>对齐</span>${choices('align','歌词对齐')}</div>`;
    root.append(picker);
    const surface=q('[data-lyrics-song]',opener.closest('.verse-controls').parentElement);
    if(surface) applyStyle(surface);
    positionPicker();
    q('[aria-pressed=true]',picker).focus({preventScroll:true});
  }

  function closeScreen(restore=true) {
    if (!screen) return;
    closePicker();
    screen.remove();
    screen=null;
    lastCover=null;
    control()?.setAttribute('aria-pressed','false');
    if (restore) (returnTo?.isConnected?returnTo:control())?.focus({preventScroll:true});
  }
  function syncScreen(playback) {
    if (!screen) return;
    if (!playback?.id || playback.song?.empty) return closeScreen(false);
    const surface=q('[data-lyrics-song]',screen),song=playback.song || {};
    const title=q('[data-player-title]')?.textContent || song.title || '歌曲';
    if (surface.dataset.lyricsSong!==playback.id) {
      surface.dataset.lyricsSong=playback.id;
      surface.replaceChildren();
      setFollow(surface,true);
      caches.delete(surface);
    }
    const heading=q('h1',screen);
    if (heading.textContent!==title) heading.textContent=title;
    const version=q('.sp-versions [aria-pressed="true"]')?.textContent;
    const sub=[version?version+' 版':song.candidate_label,song.style].filter(Boolean).join('  ·  ');
    const subtitle=q('.verse-credit',screen);
    if (subtitle.textContent!==sub) subtitle.textContent=sub;
    const image=q('[data-player-cover]'), cover=(!image?.hidden && image?.src) || '';
    const key=playback.id+cover;
    if (lastCover!==key) {
      lastCover=key;
      const footer=q('#studio-player');
      for (const name of ['--cover-x','--cover-y']) screen.style.setProperty(name,footer.style.getPropertyValue(name));
      for (const img of screen.querySelectorAll('img')) {
        img.hidden=!cover;
        if (cover) img.src=cover;
        else img.removeAttribute('src');
      }
    }
    if (screen.dataset.playing!==String(playback.playing)) screen.dataset.playing=String(playback.playing);
  }
  function openScreen(button) {
    if (!root || !window.osmanthusPlaybackState?.id || window.osmanthusPlaybackState.song?.empty) return;
    if (screen) return closeScreen();
    closePicker();
    returnTo=button;
    screen=document.createElement('section');
    screen.id='verse-screen';
    screen.setAttribute('aria-label','正在播放的歌词');
    screen.innerHTML=`<div class="verse-haze" aria-hidden="true"><img alt="" hidden></div>
      ${lyricControls(true)}
      <div class="verse-record">
        <div class="verse-jacket" aria-hidden="true"><i></i><div><img alt="" hidden></div></div>
        <div class="verse-name"><h1></h1><p class="verse-credit"></p></div>
      </div>
      <div class="verse-roll" data-lyrics-song="" tabindex="0" aria-label="滚动歌词"></div>`;
    root.append(screen);
    control()?.setAttribute('aria-pressed','true');
    syncScreen(window.osmanthusPlaybackState);
    q('[data-verse-close]',screen)?.focus({preventScroll:true});
  }

  document.addEventListener('click',async event=>{
    const b=event.target.closest('button,[data-lyric-index]');
    if (picker && b!==opener && !picker.contains(event.target)) closePicker();
    if (!b) return;
    if (b.matches('[data-player=lyrics],[data-verse-expand]')) return openScreen(b);
    if (b.matches('[data-verse-close]')) return closeScreen();
    if (b.matches('[data-verse-type]')) return togglePicker(b);
    if (b.closest('#studio-player') && b.matches('[data-player=details],[data-player=details-toggle],[data-player=queue],[data-player=edit]')) closeScreen(false);
    if (b.hasAttribute('data-verse-set')) {
      const key=b.dataset.verseSet;
      if (options[key]?.[b.value]) { prefs[key]=b.value; format(); }
      return;
    }
    if (b.hasAttribute('data-lyrics-follow')) {
      const surface=q('[data-lyrics-song]',b.parentElement.parentElement);
      if (surface) setFollow(surface,surface.dataset.follow==='false');
      return;
    }
    const surface=b.closest('[data-lyrics-song]');
    if (!surface || !b.hasAttribute('data-lyric-index')) return;
    const playback=window.osmanthusPlaybackState;
    const cache=caches.get(surface);
    if (!playback?.ready || playback.busy || surface.dataset.lyricsSong!==playback.id ||
        cache?.key!==current?.key || playback.id!==current?.id) return;
    const at=cache?.byRow.get(Number(b.dataset.lyricIndex))?.start;
    if (!Number.isFinite(at)) return;
    try { await window.osmanthusSeekTo(at); setFollow(surface,true); }
    catch (error) { window.osmanthusStudio?.status?.(error.message); }
  });
  const browse=event=>{
    const surface=event.target.closest?.('[data-lyrics-song]');
    if (surface && surface.dataset.follow!=='false' && surface.scrollHeight>surface.clientHeight) setFollow(surface,false);
  };
  for (const type of ['wheel','touchmove']) document.addEventListener(type,browse,{passive:true});
  document.addEventListener('keydown',event=>{
    if (event.defaultPrevented || q('dialog[open]')) return;
    if (['Escape','Tab'].includes(event.key) && q('#studio-player .studio-player-menu:not([hidden])')) return;
    const option=event.target.closest?.('[data-verse-set]');
    if (option && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      const options=[...option.parentElement.querySelectorAll('button:enabled')];
      const index=options.indexOf(option),n=options.length;
      const at=event.key==='Home'?0:event.key==='End'?n-1:(index+(event.key==='ArrowRight'?1:-1)+n)%n;
      event.preventDefault();
      options[at].focus({preventScroll:true});
      options[at].click();
      return;
    }
    if (screen && event.key==='Tab') {
      const controls=[screen,picker,q('#studio-player')].filter(Boolean).flatMap(section=>
        [...section.querySelectorAll('button:enabled,input:enabled,[tabindex="0"]')]
          .filter(item=>item.tabIndex>=0 && item.getClientRects().length));
      const index=controls.indexOf(document.activeElement);
      if (controls.length) {
        event.preventDefault();
        controls[(index+(event.shiftKey?-1:1)+controls.length)%controls.length].focus({preventScroll:true});
      }
      return;
    }
    if (event.key==='Escape') {
      if (picker || screen) event.preventDefault();
      if (picker) closePicker(true);
      else if (screen) closeScreen();
      return;
    }
    if (['ArrowDown','ArrowUp','PageDown','PageUp','Home','End'].includes(event.key)) browse(event);
    const row=event.target.closest?.('[data-lyric-index][role=button]');
    if (row && ['ArrowUp','ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const ordered=[...row.parentElement.querySelectorAll('[data-lyric-index][role=button]')];
      const next=ordered[ordered.indexOf(row)+(event.key==='ArrowUp'?-1:1)];
      if (next) {
        next.focus({preventScroll:true});
        next.scrollIntoView({block:'nearest',behavior:scrollBehavior()});
      }
    }
    if (['Enter',' '].includes(event.key) && event.target.matches('[data-lyric-index][role=button]')) {
      event.preventDefault(); event.target.click();
    }
  });
  window.addEventListener('resize',()=>{
    positionPicker();
    for (const el of document.querySelectorAll('[data-lyrics-song]')) {
      delete el.dataset.lyricStamp;
      clearWords(caches.get(el)?.active);
    }
  });
  window.addEventListener('popstate',()=>closeScreen(false));
  document.addEventListener('scroll',event=>{
    if (picker && !event.target.matches?.('[data-lyrics-song]')) positionPicker();
  },true);

  function render(surface,selected,lines,plain,index) {
    const isCurrent=!!selected.id && surface.dataset.lyricsSong===selected.id;
    const heading=q('.studio-detail-lyric-heading',surface.parentElement);
    const pv=heading && q('[data-verse-pv]',heading);
    const hidePV=isCurrent && !!(selected.instrumental||selected.local_upload);
    if (pv && pv.hidden!==hidePV) pv.hidden=hidePV;
    const expand=heading && q('[data-verse-expand]',heading);
    if (expand && expand.hidden===isCurrent) expand.hidden=!isCurrent;
    let cache=caches.get(surface);
    const key=isCurrent?selected.key:'';
    if (!cache || key!==cache.key || (isCurrent && (cache.lines!==lines || cache.plain!==plain))) {
      const byRow=new Map(),rows=[...surface.querySelectorAll('[data-lyric-index]')];
      clearWords(cache?.active);
      if (isCurrent) {
        lines.forEach((line,i)=>byRow.set(line.index??i,line));
        if (plain.length && (plain.length!==rows.length || plain.some((s,i)=>s!==rows[i].textContent))) {
          rows.length=0;
          for (const [i,text] of plain.entries()) {
            const row=document.createElement('p');
            row.textContent=text;
            row.dataset.lyricIndex=i;
            rows.push(row);
          }
          surface.replaceChildren(...rows);
        } else if (!plain.length && !rows.length && surface.closest('#verse-screen')) {
          surface.textContent=selected.instrumental?'纯音乐':selected.local_upload?'暂无歌词':'';
        }
      }
      rows.forEach((row,i)=>{
        row.classList.remove('is-active','verse-next','verse-focus');
        row.removeAttribute('aria-current');
        if (Number.isFinite(byRow.get(i)?.start)) {
          row.setAttribute('role','button');
          row.tabIndex=-1;
        } else {
          row.removeAttribute('role');
          row.removeAttribute('tabindex');
        }
      });
      const hasWords=[...byRow].some(([i,line])=>line.words?.length && rows[i] && matchedWords(rows[i].textContent,line));
      cache={key,plain,lines,byRow,rows,hasWords};
      caches.set(surface,cache);
      applyStyle(surface);
    }
    const {rows}=cache;
    if (!rows.length || !surface.getClientRects().length) return;
    const at=isCurrent?index:-1;
    const active=rows[at];
    // Scrubbing from one rest to another should also reposition the lyrics.
    if (cache.at!==at || at<0) {
      cache.at=at;
      cache.position=isCurrent?lyricFocus(lines,at,selected.time):{row:0,next:1};
    }
    const {row:focus,next}=cache.position;
    const stamp=key+':'+at+':'+focus;
    if (surface.dataset.lyricStamp!==stamp) {
      const firstPaint=!surface.dataset.lyricStamp;
      surface.dataset.lyricStamp=stamp;
      if (cache.active!==active) clearWords(cache.active);
      cache.active=active;
      surface.classList.toggle('verse-timed',!!cache.byRow.size);
      rows.forEach((row,i)=>{
        const distance=Math.min(3,Math.abs(i-focus));
        if (row.dataset.distance!==String(distance)) row.dataset.distance=String(distance);
        row.classList.toggle('verse-focus',i===focus);
        row.classList.toggle('verse-next',i===next);
        row.classList.toggle('is-active',row===active);
        if (row===active) row.setAttribute('aria-current','true');
        else row.removeAttribute('aria-current');
        if (row.hasAttribute('role')) row.tabIndex=i===focus?0:-1;
      });
      if (cache.byRow.size && surface.dataset.follow!=='false' && rows[focus]) {
        const row=rows[focus];
        const offset=prefs.mode==='pair' ? (rows[next]?.offsetHeight || 0)/2 : 0;
        const top=row.offsetTop-surface.clientHeight/2+row.offsetHeight/2+offset;
        surface.scrollTo({top:Math.max(0,top),behavior:firstPaint?'instant':scrollBehavior()});
      }
    }
    if (active && (!screen || screen.contains(surface))) highlight(active,cache.byRow.get(at),selected.time);
  }
  return {
    begin(selected) {
      current=selected;
      if (screen) syncScreen(window.osmanthusPlaybackState);
      if (picker && !opener.getClientRects().length) closePicker();
    },
    get step() {
      if (screen || q('[data-lyrics-song] .is-active')) {
        if (['dust','wave','shine'].includes(prefs.effect) && !reduceMotion?.matches) return 15;
        if (prefs.mode==='word' || prefs.effect==='focus') return 31;
      }
      return 80;
    },
    render,
  };
}
