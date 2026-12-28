// Progressive enhancement for the music shell. Audio stays in the existing sample elements.
(() => {
  'use strict';
  const root = document.getElementById('os-mix-28');
  if (!root) return;
  const one = (sel, host = root) => host.querySelector(sel);
  const all = (sel, host = root) => [...host.querySelectorAll(sel)];
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return node;
  };
  const button = (cls, label, run) => {
    const b = el('button', cls);
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', run);
    return b;
  };
  const icons = {
    info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.4',
    bars:'M3 6h18M3 12h18M3 18h18',
    play:'M6 4q0-2 2-1l13 8q1.5 1 0 2L8 21q-2 1-2-1Z',
    pause:'M6 4h4v16H6zM14 4h4v16h-4z',
    heart:'M20.8 5.6a5.7 5.7 0 0 0-8.1 0l-.7.7-.7-.7a5.7 5.7 0 0 0-8.1 8L12 22l8.8-8.4a5.7 5.7 0 0 0 0-8Z',
    shuffle:'M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2.1 0 3.4-1.7 4.5-3.1M14 9c1-1.4 2.5-3 4-3h3m-3-3 3 3-3 3',
    arrow:'M5 12h14m-6-6 6 6-6 6',
    prev:'M6 5v14M18 5 8 12l10 7Z', next:'M18 5v14M6 5l10 7-10 7Z',
    close:'M6 6l12 12M6 18 18 6', check:'M5 12l5 5L19 7',
    sound:'M3 9h4l5-4v14l-5-4H3zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14'
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path = document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('class','os-mark os-'+name);
    svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',icons[name]);
    svg.append(path);
    return svg;
  }
  const read = key => { try { return localStorage.getItem('osmanthus:'+key+':v1'); } catch { return null; } };
  const remember = (key,value) => { try { localStorage.setItem('osmanthus:'+key+':v1',value); } catch { /* Tab only. */ } };
  const sidebar = one('.studio-sidebar');
  const nav = one('.studio-sidebar-nav');
  const brand = one('.rs-brand');
  const identity = el('span','os-logo');
  identity.setAttribute('aria-hidden','true');
  identity.innerHTML = '<svg width="36" height="36" viewBox="0 0 40 40" fill="currentColor" class="mark" aria-hidden="true"><g transform="translate(5,0) skewX(-14)"><rect x="1" y="15" width="6.5" height="15" rx="3.25"/><rect x="10.8" y="6" width="6.5" height="31" rx="3.25"/><rect x="20.6" y="3" width="6.5" height="27" rx="3.25"/><rect x="30.4" y="9" width="6.5" height="14" rx="3.25"/></g></svg>';
  brand.prepend(identity);
  function nameNav() {
    for (const b of all('button', nav)) {
      if (!b.hasAttribute('aria-label')) b.setAttribute('aria-label',b.textContent.trim());
      if (!b.title) b.title=b.getAttribute('aria-label');
    }
  }
  nameNav();
  new MutationObserver(nameNav).observe(nav,{childList:true});
  // Use the same navigation buttons when displaying their names on narrow screens.
  const narrow = window.matchMedia('(max-width:880px)');
  const menu = button('os-menu', '展开导航', () => setMenu(!sidebar.classList.contains('os-wide')));
  nav.id = nav.id || 'os-studio-navigation';
  menu.setAttribute('aria-controls',nav.id);
  one('.studio-sidebar-top').append(menu);
  function setMenu(open) {
    sidebar.classList.toggle('os-wide',open);
    menu.setAttribute('aria-expanded',String(open));
    menu.title=open?'收起导航':'展开导航';
    menu.setAttribute('aria-label',menu.title);
    menu.replaceChildren(icon(open?'close':'bars'));
  }
  setMenu(false);
  const outside = event => {
    if (sidebar.classList.contains('os-wide') && !sidebar.contains(event.target)) setMenu(false);
  };
  document.addEventListener('pointerdown',outside);
  document.addEventListener('focusin',outside);
  sidebar.addEventListener('keydown',event=>{
    if (event.key==='Escape' && sidebar.classList.contains('os-wide')) {setMenu(false);menu.focus();}
  });
  sidebar.addEventListener('click',event=>{
    if (sidebar.classList.contains('os-wide') && !event.composedPath().includes(menu)) setMenu(false);
  });
  narrow.addEventListener('change',()=>setMenu(false));
  const hero = one('.rs-hero');
  const sleeve = el('div','os-sleeve');
  const copy = one('.sd-hero-copy');
  const prompt = one('.rs-promptbox');
  const input = one('#rs-suno-idea');
  const heading = one('h1',copy);
  heading.textContent = '把灵感唱出来';
  const riff = el('span','os-riff');
  riff.setAttribute('aria-hidden','true');
  riff.innerHTML='<svg viewBox="0 0 60 50" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="4.5"><path d="m7 25 8-17M19 32 38 12M24 41 46 34"/></svg>';
  heading.append(riff);
  hero.prepend(sleeve);
  sleeve.append(copy,prompt);
  const generate = one('.studio-home-generate');
  const generateText=el('span','',generate.getAttribute('aria-label'));
  generate.append(generateText);
  new MutationObserver(()=>{generateText.textContent=generate.getAttribute('aria-label');})
    .observe(generate,{attributes:true,attributeFilter:['aria-label']});

  // One click appends an inspiration to the actual saved form. Never send a generation request here.
  const ideas = el('div','os-ideas');
  const seeds = [
    ['夏日晚风','夏日晚风吹过街角，轻松的吉他扫弦'],
    ['深夜漫游','深夜的城市漫游，松弛的电钢琴与低音'],
    ['热血开场','开场就有冲击力的鼓点和电吉他'],
    ['海边日落','海边日落时分，温柔舒展的旋律'],
    ['雨天窗边','雨落在窗台，空气里有轻柔的钢琴声'],
    ['公路旅行','开往远方的公路，明快的复古合成器']
  ];
  const note = el('span','os-announcement');
  note.setAttribute('role','status');
  hero.append(note);
  let page=0;
  const chips=[];
  for(let i=0;i<3;i++){
    const b = button('os-idea','',()=>{
      const [label,seed]=seeds[page+i];
      if (input.disabled || input.readOnly) return;
      const sep = !input.value || /[。，、\s！？，,.]$/.test(input.value)?'':'，';
      const addition=sep+seed;
      if (input.value.includes(seed)) {input.focus();return;}
      if (input.value.length+addition.length>input.maxLength) {
        const warning=one('[data-rs-home-note]');
        warning.dataset.error='true';
        warning.textContent='超出字数上限';
        return;
      }
      input.setRangeText(addition,input.value.length,input.value.length,'end');
      input.dispatchEvent(new Event('input',{bubbles:true}));
      note.textContent='已加入'+label;
      input.focus();
    });
    chips.push(b);
    ideas.append(b);
  }
  function refreshSeeds() {
    chips.forEach((b,i)=>{
      const [label,seed]=seeds[page+i];
      b.textContent=label;b.setAttribute('aria-label','加入'+label);b.title=seed;
    });
  }
  refreshSeeds();
  const change = button('os-change','换一组灵感',()=>{page=page?0:3;refreshSeeds();});
  change.append(icon('shuffle'));
  ideas.append(change);
  sleeve.append(ideas);
  for (const b of all('.rs-hero .gh-role')) {
    const arrow=one('.gh-next',b);
    if (arrow) arrow.replaceWith(icon('arrow'));
  }

  const favorites = (() => {
    try { const saved=JSON.parse(read('shelf'));return new Set(Array.isArray(saved)?saved:[]); }
    catch { return new Set(); }
  })();
  const clock = t=> Number.isFinite(t)?Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0'):'0:00';
  function shelf(section) {
    const grid=one('.style-library-grid',section);
    const filters=one('.style-library-filters',section);
    const header=one('.style-library-heading',section);
    const empty=el('p','os-empty','还没有收藏的曲风');
    empty.hidden=true;
    grid.after(empty);
    one('h2',header).textContent='灵感曲库';
    const actions=el('div','os-shelf-actions');
    header.append(actions);
    const status=el('p','os-preview-status');
    status.setAttribute('role','status');
    one('h2',header).after(status);
    let onlyFavorites=false, current=null, requested=null, initiator=null;
    const list=()=>all('.style-library-card:not([hidden]) audio',grid);
    const random=button('os-random','随机试听',()=>{
      const tracks=list();
      const others=tracks.filter(a=>a!==current);
      const choices=others.length?others:tracks;
      if (choices.length) {
        const pick = choices[Math.floor(Math.random()*choices.length)];
        if (pick===current && !pick.paused) pick.currentTime=0; else play(pick);
      }
    });
    random.append(icon('shuffle'),el('span','','随机试听'));
    actions.append(filters,random);
    const liked=button('style-library-filter os-liked','收藏的风格',()=>{
      if (onlyFavorites) return;
      one('[data-style-filter]',filters).click();
      onlyFavorites=true;
      for(const b of all('[data-style-filter]',filters)) b.setAttribute('aria-pressed','false');
      filter();
    });
    liked.append(icon('heart'),el('span','','收藏'));
    filters.append(liked);
    filters.addEventListener('click',e=>{if(e.target.closest('[data-style-filter]')) onlyFavorites=false;});
    function filter(){
      for (const card of all('.style-library-card',grid)) {
        card.hidden=onlyFavorites&&!favorites.has(one('[data-style-use]',card).dataset.styleUse);
      }
      liked.setAttribute('aria-pressed',String(onlyFavorites));
      empty.hidden=!!one('.style-library-card:not([hidden])',grid);
      random.disabled=!list().length;
    }

    // Keep song selection independent. The sample transport disappears when the original player takes over.
    const deck=el('section','os-deck');
    deck.setAttribute('aria-label','风格试听');
    deck.hidden=true;
    root.append(deck);
    const cover=el('img','os-cover');
    cover.alt='';
    const title=el('strong','');
    const meta=el('div','os-listening');
    meta.append(title);
    const group=el('div','os-audition');
    const playButton=button('os-audition-play','暂停试听',()=>{if(current) play(current);});
    const move=step=>{
      const tracks=list();
      if (!tracks.length) return;
      const next=tracks[(tracks.indexOf(current)+step+tracks.length)%tracks.length];
      if (next!==current) play(next);
      else {current.currentTime=0;if(current.paused)play(current);}
    };
    const prev=button('','上一段样曲',()=>move(-1));
    const next=button('','下一段样曲',()=>move(1));
    prev.append(icon('prev'));next.append(icon('next'));
    group.append(prev,playButton,next);
    const scrub=el('input','os-scrub');
    scrub.type='range';scrub.min='0';scrub.step='0.05';
    scrub.setAttribute('aria-label','样曲进度');
    scrub.oninput=()=>{ if(current && Number.isFinite(current.duration)) current.currentTime=Number(scrub.value); };
    const seek=el('div','sampleSeek');
    const waveform=el('canvas','samplePeaks');
    waveform.width=1152;waveform.height=88;waveform.hidden=true;
    waveform.setAttribute('aria-hidden','true');
    seek.append(waveform,scrub);
    const cache=new Map();
    // Decode only the selected, bundled excerpt. Never read uploaded reference files here.
    async function loadPeaks(audio){
      const src=audio.src;
      waveform.hidden=true;
      if(!window.OfflineAudioContext||!src.startsWith(location.origin+'/style-previews/'))return;
      try {
        let values=cache.get(src);
        if(!values){
          const response=await fetch(src);
          if(!response.ok||current!==audio)return;
          const decoder=new OfflineAudioContext(1,1,12000);
          const buffer=await decoder.decodeAudioData(await response.arrayBuffer());
          values=new Float32Array(192);
          for(let channel=0;channel<buffer.numberOfChannels;channel++){
            const samples=buffer.getChannelData(channel);
            for(let j=0;j<samples.length;j++){
              const bucket=Math.floor(j*values.length/samples.length);
              values[bucket]=Math.max(values[bucket],Math.abs(samples[j]));
            }
          }
          cache.set(src,values);
        }
        if(current!==audio)return;
        const ctx=waveform.getContext('2d'),peak=Math.max(.001,...values);
        ctx.clearRect(0,0,waveform.width,waveform.height);
        ctx.fillStyle=getComputedStyle(root).getPropertyValue('--os-accent').trim();
        values.forEach((v,i)=>{const h=Math.max(2,v/peak*42);ctx.fillRect(6*i,44-h,4,h*2);});
        waveform.hidden=false;
      }catch{/* If decoding fails, keep the accessible range control. */}
    }
    const time=el('span','os-clock');
    const volume=el('input','os-level');
    volume.type='range';volume.min='0';volume.max='1';volume.step='0.01';volume.value='0.65';
    volume.setAttribute('aria-label','样曲音量');
    const level=el('div','os-volume');
    level.title='样曲音量';
    let rememberedVolume=.65;
    const mute=button('os-silence','静音',()=>{
      if(Number(volume.value)>0){rememberedVolume=Number(volume.value);volume.value=0;}
      else volume.value=rememberedVolume;
      volume.oninput();
    });
    mute.append(icon('sound'));
    level.append(mute,volume);
    volume.oninput=()=>{
      volume.style.setProperty("--level",Number(volume.value)*100+"%");
      if(current)current.volume=Number(volume.value);
      const silent=Number(volume.value)===0;
      mute.setAttribute('aria-pressed',String(silent));
      mute.setAttribute('aria-label',mute.title=silent?'恢复样曲音量':'静音');
    };
    const use=button('os-deck-use','选用当前风格',()=>current?.closest('article').querySelector('[data-style-use]').click());
    use.textContent='选用风格';
    const exit=button('os-stop-sample','退出试听',()=>end(true));
    exit.append(icon('close'));
    deck.append(cover,meta,group,seek,time,level,use,exit);
    const flip=(b,playing,label)=>{
      b.replaceChildren(icon(playing?'pause':'play'));
      b.title=(playing?'暂停':'试听')+label;
      b.setAttribute('aria-label',b.title);
    };
    function end(restore=false){
      const old=current;
      if(requested&&requested!==old)requested.pause();
      current=requested=null;
      delete deck.dataset.sample;
      if(old) {
        old.pause();
        if(restore&&old.isConnected){
          const landing=one('#aec .sleeve[data-pos="0"]');
          const focus=initiator?.isConnected&&!initiator.closest('[inert],[hidden]')?initiator:landing||one('.os-listen',old.closest('article'));
          focus?.focus({preventScroll:true});
        }
      }
      initiator=null;
      deck.hidden=true;
      root.classList.remove('is-sampling');
    }
    function update(audio) {
      if(current!==audio)return;
      scrub.disabled=!Number.isFinite(audio.duration);
      scrub.max=String(audio.duration||0);
      scrub.value=String(audio.currentTime||0);
      seek.style.setProperty('--sample-position',(audio.duration?audio.currentTime/audio.duration*100:0)+'%');
      time.textContent=clock(audio.currentTime)+' / '+clock(audio.duration);
      scrub.setAttribute('aria-valuetext',time.textContent);
    }
    function play(audio) {
      if (!audio.paused) {audio.pause();return;}
      if(!deck.contains(document.activeElement))initiator=document.activeElement;
      if(requested&&requested!==audio)requested.pause();
      requested=audio;
      status.textContent='';
      audio.volume=Number(volume.value);
      audio.play().catch(e=>{
        if(requested===audio)requested=null;
        if(e.name==='AbortError'||!audio.isConnected)return;
        if(current===audio)end();
        status.textContent='样曲暂时无法播放';
        section.dispatchEvent(new CustomEvent('osmanthus:preview-error',{bubbles:true,detail:status.textContent}));
      });
    }
    // Route the landing shelf and the library through a single audio transport.
    section.previewStyle = id => {
      const source=()=>all('[data-style-use]',grid).find(node=>node.dataset.styleUse===id)?.closest('article');
      let card=source();
      if(!card||card.hidden) {
        one('[data-style-filter="全部"]',section)?.click();
        card=source();
      }
      const audio=card&&one('audio',card);
      if(!audio)return false;
      play(audio);
      return true;
    };
    section.stopPreview=()=>end(false);
    const show=(audio,card,label)=>{
      if (audio.paused||!audio.isConnected||card.hidden||!root.classList.contains('is-home')) {audio.pause();return;}
      current=audio;
      loadPeaks(audio);
      deck.dataset.sample=one('[data-style-use]',card).dataset.styleUse;
      cover.src=one('img',card).src;
      title.textContent=label;
      flip(playButton,true,label);
      deck.hidden=false;
      root.classList.add('is-sampling');
      update(audio);
    };
    root.addEventListener('osmanthus:manual-playback',()=>{
      // The host pauses its transport before a sample starts and emits the same event.
      // Re-check after the host has paused any actual sample, not before.
      queueMicrotask(()=>{if(current?.paused&&(!requested||requested.paused))end();});
    });
    root.addEventListener('osmanthus:playback',e=>{if(e.detail?.playing)end();});
    new MutationObserver(()=>{if(current&&!root.classList.contains('is-home'))end();})
      .observe(root,{attributes:true,attributeFilter:['class']});
    document.addEventListener('keydown',e=>{
      if ((!current&&!requested)||document.querySelector('dialog[open]')||e.defaultPrevented)return;
      if(e.key==='Escape'){end(true);return;}
      if(!current)return;
      if(e.code==='Space'&&!e.repeat&&!e.isComposing&&!e.metaKey&&!e.altKey&&!e.ctrlKey&&
          !e.target.closest('button,a,select,input,textarea,video,audio,[contenteditable],[role=textbox]')){
        e.preventDefault();play(current);
      }
    },true);
    const dismissCredit=(e)=>{
      for(const open of grid.querySelectorAll('.style-library-credit[open]')){
        if(e.type==='keydown'){
          if(e.key!=='Escape'||!open.contains(document.activeElement))continue;
          e.preventDefault();e.stopPropagation();one('summary',open).focus({preventScroll:true});
        }else if(open.contains(e.target))continue;
        open.open=false;
      }
    };
    document.addEventListener('pointerdown',dismissCredit,true);
    grid.addEventListener('keydown',dismissCredit,true);
    function decorate() {
      end();
      for (const card of all('.style-library-card',grid)) {
        const art=one('.style-library-art',card);
        const label=one('h3',card).textContent;
        const id=one('[data-style-use]',card).dataset.styleUse;
        const audio=one('audio',card);
        const heart=button('os-save','收藏'+label,()=>{
          if (favorites.has(id)) favorites.delete(id); else favorites.add(id);
          remember('shelf',JSON.stringify([...favorites]));
          heart.setAttribute('aria-pressed',String(favorites.has(id)));
          if(onlyFavorites) {
            if(current===audio)end();
            filter();
            if(card.hidden)liked.focus();
          }
        });
        heart.append(icon('heart'));
        heart.setAttribute('aria-pressed',String(favorites.has(id)));
        art.removeAttribute('aria-hidden');
        art.append(heart);
        if (!audio)continue;
        audio.hidden=true;
        const listen=button('os-listen','试听'+label,()=>play(audio));
        flip(listen,false,label);
        art.prepend(listen);
        const credit=one('.style-library-credit',card);
        const info=one('.style-library-preview-note',card);
        if (credit) {
          const description=one('.style-library-description',card);
          if(description)one('summary',credit).after(description);
          if(info)credit.append(info);
          const summary=one('summary',credit);
          summary.title=label+'样曲信息';
          summary.setAttribute('aria-label',summary.title);
          summary.replaceChildren(icon('info'));
          const panel=el('div','creditSheet');
          const heading=el('strong');
          heading.textContent=label;
          panel.append(heading,...Array.from(credit.children).filter(child=>child!==summary));
          credit.append(panel);
          credit.ontoggle=()=>{
            if(!credit.open)return;
            for(const other of grid.querySelectorAll('.style-library-credit[open]'))if(other!==credit)other.open=false;
            panel.style.removeProperty('left');
            const rect=panel.getBoundingClientRect();
            if(rect.right>innerWidth-12)panel.style.left=(innerWidth-12-rect.right)+'px';
          };
        }
        one('[data-style-use] span',card).textContent='选用';
        for (const event of ['loadedmetadata','timeupdate']) audio.addEventListener(event,()=>update(audio));
        audio.addEventListener('play',()=>{
          show(audio,card,label);
          card.classList.toggle('os-active',!audio.paused);
          flip(listen,!audio.paused,label);
        });
        audio.addEventListener('pause',()=>{
          card.classList.remove('os-active');
          flip(listen,false,label);
          if(current===audio&&audio.paused)flip(playButton,false,label);
        });
        audio.addEventListener('ended',()=>{if(current===audio)end();});
      }
      filter();
    }
    section.addEventListener('osmanthus:styles',decorate);
    decorate();
  }
  const mount=section=>{if(!section.dataset.press){section.dataset.press='true';shelf(section);}};
  root.addEventListener('osmanthus:styles',e=>mount(e.target));
  const existing=one('[data-style-library]');
  if(existing) mount(existing);
})();
