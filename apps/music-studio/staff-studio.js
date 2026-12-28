// Local score workspace. Only markup literals below are trusted; song and job data stay in text nodes.
(() => {
  'use strict';
  const base = '/api/staff';
  const modes = {
    vocal: ['人声', '主唱旋律'],
    melody: ['旋律', '单声部旋律'],
    piano: ['钢琴', '钢琴复音']
  };
  const stageNames = {
    queued: '正在排队', decoding: '读取音频', separating: '分离人声',
    transcribing: '识别音符与节拍', engraving: '排版制谱', ready: '已完成', error: '未完成'
  };
  const paths = {
    score: 'M2 6h20M2 10h20M2 14h20M2 18h20 M9 15V5l10-2v10 M9 15c0 4-6 5-6 2s6-4 6-2M19 13c0 4-6 5-6 2s6-4 6-2',
    vocal: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6',
    melody: 'M9 17V6l11-3v11M9 10l11-3M9 17a3.5 2.8 0 1 1-7 1 3.5 2.8 0 0 1 7-1M20 14a3.5 2.8 0 1 1-7 1 3.5 2.8 0 0 1 7-1',
    piano: 'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2z M7 13v7m5-7v7m5-7v7M6 4v9h2V4M11 4v9h2V4M16 4v9h2V4',
    upload: 'M12 16V3m-5 5 5-5 5 5M3 15v4q0 2 2 2h14q2 0 2-2v-4',
    file: 'M3 11v2m4-6v10m5-14v18m5-14v10m4-7v4',
    plus: 'M5 12h14M12 5v14', minus: 'M5 12h14', close: 'M6 6l12 12M18 6 6 18',
    prev: 'm15 6-6 6 6 6', next: 'm9 6 6 6-6 6',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',
    play: 'M7 4v16l13-8Z', pause: 'M7 5h3v14H7zM15 5h3v14h-3z',
    adjust: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zm6 10h4v4h-4z',
    download: 'M12 2v14l-5-5m5 5 5-5M3 16v3q0 2 2 2h14q2 0 2-2v-3',
    check: 'm5 12 5 5 9-10'
  };
  const icon = name => `<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" fill="${['play','pause'].includes(name)?'currentColor':'none'}"><path d="${paths[name]}"/></svg>`;
  const tool = (action, name, label) => `<button type="button" class="ss-icon" data-action="${action}" title="${label}" aria-label="${label}">${icon(name)}</button>`;
  const dialog = document.createElement('dialog');
  dialog.id = 'staff-studio';
  dialog.setAttribute('aria-labelledby','staff-heading');
  dialog.innerHTML = `
    <div class="ss-layout">
      <header class="ss-header">
        <h2 id="staff-heading">${icon('score')}五线谱</h2>
        <div class="ss-switch" role="group" aria-label="乐谱工作区">
          <button type="button" data-action="new">新建转谱</button>
          <button type="button" data-action="shelf">我的谱库<span data-count></span></button>
        </div>
        ${tool('close','close','关闭五线谱')}
      </header>
      <form class="ss-create" data-screen="new">
        <div class="ss-sources">
          <h3>选择音频</h3>
          <input type="file" hidden data-staff-file aria-label="导入歌曲" accept=".mp3,.wav,.flac,.m4a,.aac,.ogg,.opus">
          <button type="button" data-action="pick" class="ss-drop">
            ${icon('upload')}
            <strong>上传或拖入歌曲</strong>
            <span>MP3、WAV、FLAC 等，最长 10 分钟</span>
          </button>
          <div class="ss-origin" hidden>
            ${icon('file')}<div><strong></strong><small></small></div>${tool('clear','close','重新选择音频')}
          </div>
          <div class="ss-subhead"><h3>我的作品</h3>
            <label class="ss-search">${icon('search')}<input type="search" placeholder="搜索歌曲" aria-label="搜索歌曲"></label>
          </div>
          <div class="ss-list" data-songs></div>
        </div>
        <div class="ss-options">
          <label class="ss-title">谱名<input type="text" maxlength="100" name="title" placeholder="默认使用歌名" autocomplete="off"></label>
          <fieldset><legend>转写声部</legend>
            <div class="ss-modes">${Object.entries(modes).map(([value,[,label]]) => `<button type="button" data-staff-mode="${value}">${icon(value)}${label}</button>`).join('')}</div>
          </fieldset>
          <div class="ss-fields">
            <label>拍号<select name="meter" aria-label="拍号"><option>4/4</option><option>3/4</option><option>6/8</option></select></label>
            <label>速度 (BPM)<input type="number" name="bpm" min="40" max="220" step="1" inputmode="numeric" placeholder="自动"></label>
          </div>
          <div class="ss-interval"><span>移调</span>
            <div>${tool('down','minus','降低半音')}<output aria-live="polite"></output>${tool('up','plus','升高半音')}</div>
          </div>
          <p class="ss-error" role="alert"></p>
          <button class="ss-accent" id="staff-generate" disabled>${icon('score')}<span>生成五线谱</span></button>
        </div>
      </form>
      <section data-screen="shelf" hidden class="ss-shelf">
        <div class="ss-subhead"><h3>乐谱记录</h3>
          <label class="ss-search">${icon('search')}<input type="search" placeholder="搜索谱名" aria-label="搜索谱名"></label>
        </div>
        <div class="ss-list" data-archive></div>
      </section>
      <section data-screen="status" hidden class="ss-status">
        <div class="ss-bands" aria-hidden="true"><b></b><b></b><b></b><b></b><b></b></div>
        <h3></h3><p role="status"></p>
        <div><button type="button" data-action="shelf">查看谱库</button>
          <button type="button" data-action="recheck" hidden>重新查询</button>
          <button type="button" data-action="revise" hidden>调整参数</button>
        </div>
      </section>
      <section data-screen="reader" hidden class="ss-reader">
        <div class="ss-toolbar">
          <div class="ss-track"><h3></h3><div></div><p role="status"></p></div>
          <div class="ss-exports">
            <button type="button" data-action="revise">${icon('adjust')}调整</button>
            <a data-staff-export="mid" download>MIDI</a>
            <a data-staff-export="musicxml" download>MusicXML</a>
            <a data-staff-export="pdf" class="ss-accent" download>${icon('download')}PDF</a>
          </div>
        </div>
        <div class="ss-tools">
          <div>${tool('prev','prev','上一页')}<output data-page></output>${tool('next','next','下一页')}</div>
          <div><button type="button" data-action="follow">跟谱</button>
            ${tool('shrink','minus','缩小乐谱')}<button type="button" data-action="fit" title="适合宽度"></button>${tool('grow','plus','放大乐谱')}
          </div>
        </div>
        <div class="ss-viewport" tabindex="0" aria-label="五线谱预览">
          <div class="ss-paper"></div><p class="ss-paper-error" role="status"></p>
        </div>
        <div class="ss-playback">
          <div class="ss-playcontrols">
            <button type="button" data-action="play" class="ss-accent"></button>
            <div class="ss-switch" role="group" aria-label="试听音源">
              <button type="button" data-action="source">原曲</button>
              <button type="button" data-action="piano">钢琴</button>
            </div>
          </div>
          <div class="ss-timeline"><time></time><input aria-label="试听进度" type="range" min="0" value="0" step="any"><time></time></div>
          <select aria-label="播放速度" data-speed><option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option></select>
          <p role="status"></p>
        </div>
      </section>
    </div>`;
  document.body.append(dialog);
  const $ = selector => dialog.querySelector(selector);
  const all = selector => [...dialog.querySelectorAll(selector)];
  const by = action => $(`[data-action="${action}"]`);
  const form = $('.ss-create'), fields = form.elements, view = $('.ss-viewport'), paper = $('.ss-paper');
  const fileInput = $('[data-staff-file]'), songSearch = $('.ss-sources [type=search]'), jobSearch = $('.ss-shelf [type=search]');
  const title = fields.namedItem('title');
  const uid = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
  const clock = seconds => `${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`;
  const valid = job => uid(job?.id) && Object.hasOwn(stageNames,job.stage);
  const node = (tag, value) => {
    const el = document.createElement(tag);
    if (value != null) el.textContent = value;
    return el;
  };
  let source, mode, shift, screen, active, busy = false, previous, jobs = [], historyError = '';
  let pollTimer, session = 0, listRequest = 0;
  const inProgress = job => valid(job) && !['error','ready'].includes(job.stage);
  const fileUrl = name => `${base}/jobs/${active.id}/files/${name}`;

  async function request(path, init) {
    let res;
    try { res = await fetch(base + path, {...init, cache:'no-store'}); }
    catch { throw Error(init ? '连接中断，请先到谱库查看提交结果。' : '连接中断，请重新查询。'); }
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw Error(body?.error || '暂时无法读取转谱任务');
    return body;
  }

  function changeScreen(next) {
    clearTimeout(pollTimer);
    session++;
    if (screen === 'reader') stop();
    screen = dialog.dataset.screen = next;
    for (const section of all('[data-screen]')) section.hidden = section.dataset.screen !== next;
    for (const tab of all('.ss-header [data-action]:not([data-action="close"])')) {
      tab.setAttribute('aria-pressed', String(next === tab.dataset.action));
    }
    if (dialog.open && (!dialog.contains(document.activeElement) || document.activeElement.closest('[hidden]'))) {
      const target = next === 'reader' ? view : next === 'shelf' ? jobSearch : next === 'new' ? fields.title : by('close');
      target.focus({preventScroll:true});
    }
  }

  function setMode(value) {
    mode = Object.hasOwn(modes,value) ? value : 'vocal';
    for (const el of all('[data-staff-mode]')) el.setAttribute('aria-pressed',String(el.dataset.staffMode === mode));
  }
  function transpose(value) {
    shift = Math.max(-12, Math.min(12, +value || 0));
    $('.ss-interval output').textContent = !shift ? '原调' : (shift > 0 ? '+' : '−') + Math.abs(shift) + ' 半音';
    by('up').disabled = shift === 12;
    by('down').disabled = shift === -12;
  }
  function sourceView(item) {
    source = item;
    $('.ss-error').textContent = '';
    const area = $('.ss-origin');
    by('pick').hidden = !!item;
    area.hidden = !item;
    $('#staff-generate').disabled = busy || !item;
    title.value = (item?.title || '').slice(0,100);
    if (item) {
      area.querySelector('strong').textContent = item.title;
      area.querySelector('small').textContent = item.file ? '本地音频' : item.source_job_id ? '沿用原曲' : '我的作品';
    }
    renderSongs();
  }

  function entry(name, detail, iconName, click, endIcon) {
    const button = node('button'), words = node('div'), mark = node('span');
    button.type = 'button';
    mark.innerHTML = icon(iconName);
    words.append(node('strong',name),node('small',detail));
    button.append(mark,words);
    button.insertAdjacentHTML('beforeend',icon(endIcon));
    button.onclick = click;
    return button;
  }
  function useSong(song) {
    if (!uid(song.id)) return;
    const label = song.label ? ' · '+song.label : '';
    sourceView({song_id:song.id,title:(song.title || '未命名作品') + label});
    if (song.instrumental) setMode('melody');
  }
  function renderSongs() {
    const list = $('[data-songs]');
    previous = songFingerprint();
    const songs = (window.osmanthusStudio?.library || []).filter(s => uid(s.id) && (s.download_ready || s.upload_name));
    const search = songSearch.value.trim().toLowerCase();
    list.replaceChildren();
    songSearch.disabled = !songs.length && !search;
    for (const song of songs) {
      const name = [song.title,song.label].filter(Boolean).join('　');
      if (!name.toLowerCase().includes(search)) continue;
      const style = String(song.style || '').split(/[，。；、\n]/)[0].trim();
      const detail = [song.duration_seconds>0 && clock(song.duration_seconds),style].filter(Boolean).join('　');
      const selected = source?.song_id === song.id;
      const row = entry(name,detail,'file',() => useSong(song),selected?'check':'next');
      row.setAttribute('aria-pressed', String(selected));
      list.append(row);
    }
    if (!list.childElementCount) list.append(node('p', search ? '没有匹配的歌曲' : '暂无作品，可直接上传歌曲'));
  }

  function create(item, job) {
    changeScreen('new');
    songSearch.value = '';
    fileInput.value = '';
    setMode(job?.mode);
    transpose(job?.transpose);
    fields.bpm.value = job?.bpm || '';
    fields.meter.value = job?.meter || '4/4';
    if (job) sourceView({source_job_id:job.id,title:job.title});
    else if (item && uid(item.id)) useSong(item);
    else sourceView(null);
  }

  function useFile(file) {
    if (busy || !file) return;
    const error = !/\.(mp3|wav|flac|m4a|aac|ogg|opus)$/i.test(file.name) ? '请选择 MP3、WAV、FLAC、M4A、AAC、OGG 或 Opus 文件'
      : !file.size || file.size > 150 * 1024 ** 2 ? '请选择不超过 150 MB 的非空文件' : '';
    if (error) {
      sourceView(null); $('.ss-error').textContent = error;
      return;
    }
    sourceView({file,title:file.name.replace(/\.[^.]+$/,'') || '未命名乐谱'});
  }
  fileInput.onchange = () => { useFile(fileInput.files?.[0]); fileInput.value = ''; };
  form.ondragover = e => { e.preventDefault(); form.classList.add('ss-over'); };
  form.ondragleave = e => { if (!form.contains(e.relatedTarget)) form.classList.remove('ss-over'); };
  form.ondrop = e => {
    e.preventDefault(); form.classList.remove('ss-over');
    const files = e.dataTransfer?.files;
    if (files?.length !== 1) { $('.ss-error').textContent = '一次请选择一首歌'; return; }
    useFile(files[0]);
  };
  songSearch.oninput = renderSongs;
  document.getElementById('os-mix-28')?.addEventListener('osmanthus:catalog', () => {
    if (dialog.open && screen === 'new' && previous !== songFingerprint()) renderSongs();
  });
  function songFingerprint() {
    return JSON.stringify((window.osmanthusStudio?.library || []).map(s =>
      [s.id,s.title,s.download_ready,s.upload_name,s.label,s.duration_seconds,s.style]));
  }

  function details(job) {
    const bpm = job.tempo || job.bpm;
    return [modes[job.mode]?.[1],job.meter,bpm && Math.round(bpm)+' BPM',job.key,
      job.transpose && (job.transpose>0?'+':'')+job.transpose+' 半音',job.note_count && job.note_count+' 音符'].filter(Boolean).join('　');
  }

  function renderArchive() {
    const list = $('[data-archive]'), term = jobSearch.value.trim().toLowerCase();
    list.replaceChildren();
    for (const job of jobs) {
      if (term && !job.title?.toLowerCase().includes(term)) continue;
      const when = new Date(job.created_at*1000).toLocaleDateString('zh-CN');
      const row = entry(job.title, details(job),Object.hasOwn(modes,job.mode)?job.mode:'score',() => showJob(job),'next');
      row.dataset.stage = job.stage;
      row.lastElementChild.before(node('time',job.stage === 'ready' ? when : stageNames[job.stage]));
      list.append(row);
    }
    if (historyError) {
      list.prepend(node('p',historyError));
      const retry = node('button','刷新谱库');
      retry.type = 'button'; retry.onclick = loadArchive;
      list.prepend(retry);
    } else if (!list.childElementCount) {
      list.append(node('p',term ? '没有匹配的乐谱' : '完成的五线谱会保存在这里'));
    }
  }
  jobSearch.oninput = renderArchive;

  async function loadArchive() {
    const version = ++listRequest;
    try {
      const data = await request('/jobs');
      if (version !== listRequest || !dialog.open) return;
      jobs = data.jobs.filter(valid);
      $('[data-count]').textContent = jobs.length ? ' '+jobs.length : '';
      historyError = '';
    } catch (e) {
      if (version !== listRequest || !dialog.open) return;
      historyError = e.message;
    }
    if (screen === 'shelf') {
      renderArchive();
      if (jobs.some(inProgress) && !historyError) pollTimer = setTimeout(loadArchive,2400);
    }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (!source || busy) return;
    const opts = {mode,bpm:+fields.bpm.value,meter:fields.meter.value,transpose:shift,title:title.value.trim()};
    const button = $('#staff-generate');
    busy = form.inert = button.disabled = true;
    for (const el of all('.ss-header .ss-switch button')) el.disabled = true;
    button.querySelector('span').textContent = source.file ? '正在导入…' : '正在创建…';
    $('.ss-error').textContent = '';
    try {
      const {file,...link} = source;
      const response = file
        ? await request('/upload?' + new URLSearchParams(opts), {method:'POST', body:file,
            headers:{'X-Staff-Name':encodeURIComponent(file.name),'Content-Type':'application/octet-stream'}})
        : await request('/jobs', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...link,...opts})});
      if (!valid(response.job)) throw Error('未能确认转谱进度，请先检查谱库。');
      source = null;
      active = response.job;
      if (dialog.open && screen === 'new') {
        showJob(active);
        void loadArchive();
      }
    } catch (e) {
      if (dialog.open && screen === 'new') $('.ss-error').textContent = e.message;
    } finally {
      busy = form.inert = false;
      button.disabled = !source;
      for (const el of all('.ss-header .ss-switch button')) el.disabled = false;
      button.querySelector('span').textContent = '生成五线谱';
    }
  };

  function showJob(job) {
    active = job;
    if (job.stage === 'ready' && job.pages?.length) return readScore();
    changeScreen('status');
    $('.ss-status h3').textContent = job.title;
    const running = inProgress(job);
    $('.ss-bands').classList.toggle('ss-waiting',running);
    $('.ss-status p').textContent = running ? stageNames[job.stage] : job.error || '暂无可显示的乐谱';
    $('.ss-status [data-action="revise"]').hidden = running;
    by('recheck').hidden = true;
    if (running) pollTimer = setTimeout(queryJob,1500);
  }

  async function queryJob() {
    if (!active || screen !== 'status') return;
    const version = session;
    by('recheck').hidden = true;
    try {
      const {job} = await request('/jobs/'+active.id);
      if (session !== version || !dialog.open) return;
      if (!valid(job) || job.id !== active.id) throw Error('任务信息有变动，请刷新谱库。');
      showJob(job);
    } catch (e) {
      if (session !== version || !dialog.open) return;
      $('.ss-bands').classList.remove('ss-waiting');
      $('.ss-status p').textContent = e.message;
      by('recheck').hidden = false;
    }
  }

  const audio = new Audio();
  const seek = $('.ss-timeline input'), speed = $('[data-speed]'), message = $('.ss-playback p');
  let pageIndex, zoom, sound, highlighted, following, audioRequest = 0;
  const position = () => Number(seek.value);
  function stop() {
    audioRequest++;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  function playState() {
    const button = by('play');
    button.innerHTML = icon(audio.paused ? 'play' : 'pause');
    button.setAttribute('aria-label',audio.paused ? '播放' : '暂停');
  }
  function setZoom(factor) {
    zoom = Math.round(Math.max(.6,Math.min(2.4,factor))*10)/10;
    paper.style.width = (zoom*100)+'%';
    by('fit').textContent = Math.round(zoom*100)+'%';
    by('grow').disabled = zoom>=2.4;
    by('shrink').disabled = zoom<=.6;
  }
  function showPage(index) {
    const page = active.pages[index];
    if (!page) return;
    pageIndex = index;
    highlighted = null;
    $('[data-page]').textContent = (index+1)+' / '+active.pages.length;
    by('prev').disabled = !index;
    by('next').disabled = index === active.pages.length-1;
    view.scrollTo(0,0);
    $('.ss-paper-error').textContent = '';
    paper.replaceChildren();
    const pageImage = node('img');
    pageImage.alt = active.title + ' · 第 ' + (index + 1) + ' 页';
    pageImage.draggable = false;
    pageImage.onload = () => {
      if (!pageImage.isConnected) return;
      if (following && highlighted) revealBar();
    };
    pageImage.onerror = () => {
      if (!pageImage.isConnected) return;
      paper.replaceChildren();
      $('.ss-paper-error').textContent = '预览载入失败，可下载 PDF 查看';
    };
    if (!/^page-\d+\.png$/.test(page.file)) {
      $('.ss-paper-error').textContent = '预览不可用，请下载 PDF 查看';
      return;
    }
    pageImage.src = fileUrl(page.file);
    paper.append(pageImage);
    for (const measure of page.measures || []) {
      const {x,y,w,h,start,end,number} = measure;
      if (![x,y,w,h,start,end].every(Number.isFinite) || w<=0 || h<=0 || start<0 || start>=end) continue;
      const bar = node('button');
      bar.type = 'button';
      bar.title = '第 '+number+' 小节 · '+clock(start);
      bar.setAttribute('aria-label',bar.title);
      const pct = n => Math.min(100, Math.max(0,n*100))+'%';
      Object.assign(bar.style,{left:pct(x),top:pct(y),width:pct(w),height:pct(h)});
      bar.dataset.start = start;
      bar.dataset.end = end;
      bar.onclick = () => {
        move(start);
        if (audio.paused) void play();
      };
      paper.append(bar);
    }
  }
  function revealBar() {
    if (!highlighted?.isConnected) return;
    const vp = view.getBoundingClientRect(), bar = highlighted.getBoundingClientRect();
    if (bar.top < vp.top+8 || bar.bottom > vp.bottom-8) view.scrollTop += bar.top - vp.top - vp.height*.18;
    if (bar.left < vp.left || bar.right > vp.right) view.scrollLeft += bar.left - vp.left - vp.width*.1;
  }
  function track(at) {
    if (following) {
      const next = active.pages.findIndex(page => at>=page.start && at<page.end);
      if (next>=0 && next!==pageIndex) showPage(next);
    }
    const bar = [...paper.querySelectorAll('button')].find(el=>at>=+el.dataset.start && at<+el.dataset.end);
    if (bar === highlighted) return;
    highlighted?.removeAttribute('aria-current');
    highlighted = bar;
    bar?.setAttribute('aria-current','true');
    if (following) revealBar();
  }
  function update(at) {
    if (screen !== 'reader' || !dialog.open) return;
    const t = Math.max(0,Math.min(at,+seek.max));
    seek.value = t;
    seek.style.setProperty('--progress',t / +seek.max * 100 + '%');
    seek.setAttribute('aria-valuetext',clock(t)+'，共 '+clock(+seek.max));
    $('.ss-timeline time').textContent = clock(t);
    track(t);
  }
  function move(at) {
    update(at);
    if (audio.readyState) audio.currentTime = position();
  }
  function listen(type) {
    const resume = !audio.paused;
    audioRequest++;
    audio.pause();
    sound = type;
    for (const id of ['source','piano']) by(id).setAttribute('aria-pressed',String(id === type));
    message.textContent = '';
    audio.src = fileUrl(type+'.mp3');
    audio.preload = 'metadata';
    audio.playbackRate = +speed.value;
    if (resume) void play();
  }
  function pauseStudio() {
    window.osmanthusStudio?.pausePlayback?.();
    window.pauseVocalPreview?.();
    window.pauseScorePreview?.();
    window.pauseVoiceLibraryPreview?.();
    window.pauseCandidatePreview?.();
  }
  async function play() {
    if (audio.ended || position()>=+seek.max-.01) move(0);
    const token = ++audioRequest;
    pauseStudio();
    message.textContent = '';
    try { await audio.play(); }
    catch { if (token === audioRequest) message.textContent = '试听未启动，请再试一次'; }
  }
  audio.onloadedmetadata = () => {
    if (screen !== 'reader' || !dialog.open) return;
    audio.currentTime = Math.min(position(), audio.duration);
    audio.playbackRate = +speed.value;
  };
  audio.onplay = audio.onpause = playState;
  audio.ontimeupdate = () => { if (audio.readyState && !audio.paused) update(audio.currentTime); };
  audio.onended = () => update(+seek.max);
  audio.onerror = () => {
    if (audio.hasAttribute('src') && screen === 'reader') message.textContent = '音频暂时不可用，仍可导出乐谱';
  };
  seek.oninput = () => move(position());
  speed.onchange = () => { audio.playbackRate = +speed.value; };
  function readScore() {
    changeScreen('reader');
    $('.ss-track h3').textContent = active.title;
    const meta = $('.ss-track div');
    meta.textContent = details(active);
    meta.title = active.method || '';
    $('.ss-track p').textContent = active.notice || '';
    for (const link of all('[data-staff-export]')) {
      const ext = link.dataset.staffExport;
      link.href = fileUrl('score.'+ext);
      link.download = active.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.'+ext;
      link.title = '下载 '+link.textContent;
    }
    following = true;
    by('follow').setAttribute('aria-pressed','true');
    seek.max = active.duration;
    seek.value = 0;
    $('.ss-timeline time:last-child').textContent = clock(active.duration);
    setZoom(1);
    showPage(0);
    update(0);
    playState();
    listen('piano');
  }

  function shelf() {
    changeScreen('shelf');
    jobSearch.value = '';
    renderArchive();
    void loadArchive();
  }
  function open(song) {
    if (dialog.open) return;
    pauseStudio();
    if (!busy) {
      if (!song && inProgress(active)) showJob(active);
      else create(song);
    } else changeScreen('new');
    dialog.showModal();
    const version = session;
    loadArchive().then(() => {
      if (dialog.open && version === session && screen === 'new' && !busy && !source && !song && !historyError) {
        const running = jobs.find(inProgress);
        if (running && !title.value && !songSearch.value) showJob(running);
      }
    });
  }
  function browse(offset) {
    const index = pageIndex + offset;
    const page = active.pages[index];
    if (!page) return;
    showPage(index);
    move(page.start);
  }
  function follow() {
    following = !following;
    by('follow').setAttribute('aria-pressed',String(following));
    if (following) { track(position()); revealBar(); }
  }
  const toggle = () => { if (audio.paused) void play(); else audio.pause(); };
  const actions = {
    close: () => dialog.close(),
    new: () => { if (screen !== 'new') create(); },
    shelf, recheck: queryJob,
    pick: () => fileInput.click(), clear: () => sourceView(null),
    up: () => transpose(shift+1), down: () => transpose(shift-1),
    revise: () => create(null, active),
    play: toggle, follow,
    source: () => { if (sound!=='source') listen('source'); },
    piano: () => { if (sound!=='piano') listen('piano'); },
    prev: () => browse(-1), next: () => browse(1),
    grow: () => setZoom(zoom+.2), shrink: () => setZoom(zoom-.2), fit: () => setZoom(1)
  };
  dialog.onclick = event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.staffMode) setMode(button.dataset.staffMode);
    const action = button.dataset.action;
    if (Object.hasOwn(actions,action)) actions[action]();
  };
  dialog.onkeydown = event => {
    event.stopPropagation();
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const group = event.target.closest('.ss-switch,.ss-modes');
    if (group && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      const buttons = [...group.querySelectorAll('button:enabled:not([hidden])')];
      const index = buttons.indexOf(event.target);
      if (index < 0) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
        (index + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
      if (next !== index) {
        buttons[next].focus();
        buttons[next].click();
      }
      return;
    }
    if (screen !== 'reader' || event.target.closest('button,input,a,select')) return;
    if (event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) toggle();
    }
    if (event.target !== view) return;
    const action = ({PageUp:'prev',PageDown:'next','+':'grow','-':'shrink','0':'fit'})[event.key];
    if (typeof action === 'string' && !by(action).disabled) {
      event.preventDefault();
      actions[action]();
    }
  };
  dialog.oncancel = () => audio.pause();
  dialog.onclose = () => {
    session++;
    clearTimeout(pollTimer);
    if (screen === 'reader') stop();
    if (!busy) source = null;
    screen = null;
  };
  window.addEventListener('pagehide',()=>audio.pause());
  window.OsmanthusStaff = {open};
  // Bookmarks open a local score without submitting a transcription.
  function openBookmark() {
    if (dialog.open) return;
    if (location.hash === '#staff') return open();
    const id = location.hash.slice('#staff/'.length);
    if (!location.hash.startsWith('#staff/') || !(id === 'library' || uid(id))) return;
    pauseStudio();
    changeScreen('shelf');
    jobSearch.value = '';
    renderArchive();
    dialog.showModal();
    const version = session;
    loadArchive().then(() => {
      if (!dialog.open || session !== version || historyError || !uid(id)) return;
      const job = jobs.find(row=>row.id === id);
      if (job) showJob(job);
    });
  }
  window.addEventListener('hashchange',openBookmark);
  window.addEventListener('DOMContentLoaded',openBookmark,{once:true});
  dialog.addEventListener('close',()=>{
    if (location.hash === '#staff' || location.hash.startsWith('#staff/')) {
      history.replaceState(history.state,'',location.pathname+location.search);
    }
  });
})();
