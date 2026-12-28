(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (text) =>
    String(text ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const sec = (t) => Math.round(t * 10000) / 10000;
  const clock = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  const time = (t) => clock(t) + '.' + String(Math.floor(t * 100 + 0.00001) % 100).padStart(2, '0');
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const audio = $('mix'),
    initial = new URLSearchParams(location.search);
  let state,
    info,
    activeTab = 'melody',
    heard,
    showDuration,
    stop,
    peaks = [],
    seq = 0,
    locked = false,
    timer;
  let notes = [],
    picked = -1,
    historyNotes = [],
    originalNotes = [],
    order = [],
    draft = false,
    orderDraft = false,
    sourceTrack;
  const root = () => '/api/workshop/' + state.id;
  const audioURL = (kind, id) => '/api/refine/' + state.id + '/' + kind + '/' + id;
  const version = (id) => state.versions.find((v) => v.id === id);
  const title = (id) => (id === 'original' ? '原版' : version(id)?.label || '试听版');
  const from = () => Number($('from').value),
    to = () => Number($('to').value);
  const span = () => sec(to() - from());
  const show = (id, visible) => ($(id).hidden = !visible);
  const changed = () => draft || orderDraft;
  const ask = window.confirmMusicAction;
  const canLeave = () => !changed() || ask({
    title:'放弃当前改动？', message:'还没有生成试听版，离开后将丢失这些改动。',
    accept:'放弃改动', cancel:'继续编辑', danger:true
  });
  window.addEventListener('beforeunload', (e) => {
    if (changed()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  function say(text, error = false) {
    clearTimeout(timer);
    $('status').textContent = text;
    $('status').classList.toggle('error', error);
    show('status', !!text);
    if (text) timer = setTimeout(() => show('status', false), error ? 8000 : 4500);
  }
  async function request(path, data, headers = {}) {
    const config =
      data === undefined
        ? {}
        : {
            method: 'POST',
            body: data instanceof Blob ? data : JSON.stringify(data),
            headers: { 'X-Osmanthus-Edit': '1', ...headers },
          };
    const response = await fetch(path, config);
    const result = await response.json().catch(() => ({ error: '工作台未返回结果，请检查本地服务' }));
    if (!response.ok || result.error) throw Error(result.error || '操作未完成');
    return result;
  }
  function post(action, fields = {}, file) {
    const body = { revision: state.revision, ...fields };
    return request(root() + '/' + action, file ? new Blob([JSON.stringify(body) + '\n', file]) : body);
  }
  async function run(fn, message = '') {
    if (locked) return;
    const origin = document.activeElement;
    locked = true;
    document.querySelector('main').inert = true;
    document.querySelector('header').inert = true;
    try {
      if (message) say(message);
      await fn();
      if ($('status').textContent === message) say('');
    } catch (e) {
      say(e.message || '操作未完成', true);
    } finally {
      locked = false;
      document.querySelector('main').inert = false;
      document.querySelector('header').inert = false;
      if (document.activeElement === document.body && origin?.isConnected) origin.focus({preventScroll:true});
    }
  }
  async function library() {
    const [local, generated] = await Promise.all([
      request('/api/refine'),
      request('/api/generation/jobs').catch(() => ({})),
    ]);
    const ready = (generated.jobs || []).filter((j) => j.download_ready || j.project_ready);
    const option = (x, prefix = '') =>
      `<option value="${prefix}${esc(x.id)}">${esc(x.title)} · ${clock(x.duration || x.duration_seconds || 0)}</option>`;
    $('library').innerHTML =
      '<option value="">选择歌曲</option>' +
      local.songs.map((x) => option(x)).join('') +
      (ready.length
        ? '<optgroup label="我的歌曲">' + ready.map((x) => option(x, 'song:')).join('') + '</optgroup>'
        : '');
    $('library').value = state?.id || '';
    $('recents').innerHTML = local.songs
      .slice(0, 5)
      .map(
        (x) => `<button data-open="${esc(x.id)}">${esc(x.title)} <small>${clock(x.duration)}</small></button>`
      )
      .join('');
    return local.songs;
  }
  async function open(id, first = false) {
    const next = id.startsWith('song:')
      ? await request('/api/refine/open', { origin: id.slice(5) })
      : await request('/api/refine/' + encodeURIComponent(id));
    await init(next, first);
  }
  async function init(next, first = false, range = null) {
    const catalog = await request('/api/workshop/' + next.id);
    if (catalog.revision !== next.revision) throw Error('歌曲已在其他页面更新，请重新打开。');
    state = next;
    info = catalog;
    show('session', true);
    show('welcome', false);
    $('refine').href = '/refine?id=' + state.id;
    $('name').textContent = state.title;
    $('current').textContent = title(state.active);
    document.title = state.title + ' · 桂花编曲';
    history.replaceState(null, '', '/workshop?id=' + state.id);
    const a = range?.[0] ?? (first ? Number(initial.get('start')) : 0);
    const b = range?.[1] ?? (first ? Number(initial.get('end')) : 0);
    $('from').max = $('to').max = state.duration;
    setRange(
      a >= 0 && a < b && b <= state.duration ? a : 0,
      a >= 0 && a < b && b <= state.duration ? b : Math.min(30, state.duration)
    );
    $('part').innerHTML =
      '<option value="">新增声部</option>' +
      info.tracks
        .map(
          (t) =>
            `<option value="${esc(t.id)}">${esc(t.label)} · ${clock(t.start)} – ${clock(t.end)}${t.notes.length ? '' : ' · 音频'}</option>`
        )
        .join('');
    resetScore();
    resetOrder();
    hear(state.active, from());
    drawTakes();
    show('changes', false);
    tab(activeTab);
    await library();
    if (first && initial.has('listen')) {
      const id = initial.get('listen'),
        v = version(id);
      if (id === 'original' || v?.status === 'ready') {
        hear(id, v?.start || 0, false);
        drawTakes();
        await showChanges(id);
        say('已载入' + title(id) + '，点击播放即可试听完整时间轴。');
      }
    }
    if (info.warning) say(info.warning, true);
  }
  function tab(name) {
    stopSolo();
    document.querySelectorAll('#singers audio, #vocal audio').forEach((el) => el.pause());
    activeTab = name;
    document.querySelectorAll('[data-tab]').forEach((b) => {
      b.classList.toggle('selected', b.dataset.tab === name);
      b.setAttribute('aria-pressed', b.dataset.tab === name);
    });
    show('welcome', !state && name !== 'singers');
    show('workspaceGrid', !!state && ['melody','structure'].includes(name));
    for (const id of ['melody', 'structure', 'singers','vocal']) show(id, name === id && (id!=='vocal'||!!state));
    if(name==='vocal' && state){
      audio.pause();
      if(window.mountVocal)Promise.resolve(window.mountVocal({song:state.id,revision:state.revision,
        notes:structuredClone(notes),start:from(),end:to(),lines:structuredClone(state.lines)})).catch(e=>say(e.message,true));
    } else if (name === 'singers') {
      audio.pause();
      if (window.mountSingers)
        Promise.resolve(window.mountSingers(state?.id || '')).catch((e) => say(e.message, true));
    } else if (state) drawRoll();
  }
  document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => tab(b.dataset.tab)));
  $('library').onchange = async () => {
    const id = $('library').value;
    if (!id || !(await canLeave())) {
      $('library').value = state?.id || '';
      return;
    }
    run(() => open(id), '正在打开工程…');
  };
  $('recents').onclick = (e) => {
    const id = e.target.closest('[data-open]')?.dataset.open;
    if (id) run(() => open(id));
  };
  function fileButton(button, input, callback) {
    $(button).onclick = () => $(input).click();
    $(input).onchange = () => {
      const f = $(input).files[0];
      $(input).value = '';
      if (f) run(() => callback(f), '正在读取文件…');
    };
  }
  async function importSong(file, recorded = false) {
    if (!(await canLeave())) return;
    if (!file.size || file.size > 150 * 1048576) throw Error('歌曲最大 150 MB');
    activeTab = 'melody';
    const next = await request('/api/refine/import', file, { 'X-File-Name': encodeURIComponent(file.name) });
    await init(next, false, [0, Math.min(120, next.duration)]);
    if (recorded) await detect();
  }
  fileButton('import', 'songFile', (f) => importSong(f));
  if (window.setupHumRecorder)
    window.setupHumRecorder($('record'), (file) => run(() => importSong(file, true), '正在转写哼唱…'), say);
  else $('record').disabled = true;

  function setRange(a, b) {
    $('from').value = sec(a);
    $('to').value = sec(b);
    drawWave();
    drawRoll();
  }
  function validRange(limit = 180) {
    if (
      !$('from').value ||
      !$('to').value ||
      from() < 0 ||
      to() > state.duration ||
      span() < 0.099 ||
      span() > limit + 0.0001
    )
      throw Error('请选择 0.1 至 ' + limit + ' 秒的有效片段。');
    return { start: from(), end: to() };
  }
  function rangeChanged() {
    if (heard !== state.active) hear(state.active, 0);
    if (!Number.isFinite(span()) || from() < 0 || span() <= 0 || to() > state.duration) {
      say('请检查选区起止时间。', true);
      return;
    }
    if (notes.length) draft = true;
    drawWave();
    drawRoll();
    properties();
  }
  for (const id of ['from', 'to']) $(id).onchange = rangeChanged;
  function hear(id, at = 0, play = false, until = null) {
    stopSolo();
    const key = ++seq;
    heard = id;
    stop = until;
    audio.pause();
    audio.src = audioURL('audio', id);
    showDuration = version(id)?.duration || state.original_duration || state.duration;
    audio.currentTime = clamp(at, 0, showDuration);
    $('monitor').textContent = id === state.active ? '' : '试听 · ' + title(id);
    $('totalTime').textContent = '/ ' + time(showDuration);
    peaks = [];
    drawWave();
    tick();
    request(audioURL('peaks', id))
      .then((x) => {
        if (key === seq) {
          peaks = x.peaks;
          drawWave();
        }
      })
      .catch((e) => say(e.message, true));
    if (play)
      audio.play().catch((e) => {
        if (key === seq) say(e.message, true);
      });
  }
  function tick() {
    if (stop != null && audio.currentTime >= stop) {
      audio.pause();
      stop = null;
    }
    $('elapsed').textContent = time(audio.currentTime);
    $('cursor').style.left = (100 * audio.currentTime) / (showDuration || 1) + '%';
  }
  audio.ontimeupdate = tick;
  audio.onplay = () => {
    $('toggle').querySelector('path').setAttribute('d','M7 5h3v14H7zM15 5h3v14h-3z');
    $('toggle').setAttribute('aria-label', '暂停');
  };
  audio.onpause = () => {
    $('toggle').querySelector('path').setAttribute('d','M7 4v16l13-8Z');
    $('toggle').setAttribute('aria-label', '播放');
  };
  $('toggle').onclick = () => {
    stop = null;
    if (audio.paused) audio.play().catch((e) => say(e.message, true));
    else audio.pause();
  };
  $('listen').onclick = () =>
    run(async () => {
      validRange(1200);
      hear(state.active, from(), true, to());
      drawTakes();
    });
  function canvas(id) {
    const element = $(id),
      w = element.clientWidth,
      h = element.clientHeight,
      dpr = window.devicePixelRatio || 1;
    if (!w || !h) return null;
    element.width = Math.round(w * dpr);
    element.height = Math.round(h * dpr);
    const ctx = element.getContext('2d');
    ctx.scale(dpr, dpr);
    return { ctx, w, h };
  }
  function drawWave() {
    const accent = getComputedStyle($('overview')).getPropertyValue('--rt-spot').trim() || '#d4ff59';
    const c = canvas('overview');
    if (!c || !state || !showDuration) return;
    const { ctx, w, h } = c,
      selected = heard === state.active;
    const a = (from() / showDuration) * w,
      b = (to() / showDuration) * w;
    if (selected) {
      ctx.fillStyle = accent+'1c';
      ctx.fillRect(a, 0, b - a, h);
    }
    const peak = Math.max(0.001, ...peaks);
    for (let x = 0; x < w; x += 3) {
      const y = Math.max(
        0,
        ...peaks.slice(Math.floor((x / w) * peaks.length), Math.ceil(((x + 3) / w) * peaks.length))
      );
      const tall = Math.max(2, Math.pow(y / peak, 0.72) * h * 0.9);
      ctx.fillStyle = !selected || (x >= a && x <= b) ? accent : '#62738f';
      ctx.fillRect(x, (h - tall) / 2, 2, tall);
    }
    if (selected) {
      ctx.fillStyle = accent;
      for (const x of [a, b]) ctx.fillRect(clamp(x, 0, w - 2), 0, 2, h);
    }
    const n = Math.max(1, Math.min(Math.floor(showDuration), w < 540 ? 4 : 8));
    $('times').innerHTML = Array.from(
      { length: n + 1 },
      (_, i) => '<span>' + clock((showDuration * i) / n) + '</span>'
    ).join('');
  }
  let waveStart;
  const waveAt = (e) =>
    clamp((e.clientX - $('overview').getBoundingClientRect().left) / $('overview').clientWidth, 0, 1) *
    showDuration;
  $('overview').onpointerdown = (e) => {
    if (heard !== state.active || sourceTrack) {
      stop = null;
      audio.currentTime = waveAt(e);
      return;
    }
    $('overview').setPointerCapture(e.pointerId);
    waveStart = waveAt(e);
  };
  $('overview').onpointermove = (e) => {
    if (waveStart == null || Math.abs(waveAt(e) - waveStart) < 0.1) return;
    setRange(Math.min(waveAt(e), waveStart), Math.max(waveAt(e), waveStart));
  };
  $('overview').onpointerup = (e) => {
    if (waveStart == null) return;
    if (Math.abs(waveAt(e) - waveStart) < 0.1) {
      stop = null;
      audio.currentTime = waveAt(e);
    } else rangeChanged();
    waveStart = null;
  };
  $('overview').onpointercancel = () => {
    waveStart = null;
  };
  $('overview').onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      audio.currentTime = clamp(audio.currentTime + (e.key === 'ArrowRight' ? 1 : -1), 0, showDuration);
    }
  };
  new ResizeObserver(() => {
    drawWave();
    drawRoll();
  }).observe($('overview'));

  const noteName = (p) =>
    ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][p % 12] + (Math.floor(p / 12) - 1);
  let grid, drag, soloAudio;
  function drawRoll() {
    const c = canvas('roll');
    if (!c || !state) return;
    const { ctx, w, h } = c,
      l = 35,
      t = 19,
      d = Math.max(0.1, span() || 0.1);
    const pitches = notes.map((n) => n.pitch);
    let low = notes.length ? Math.min(...pitches) - 3 : 55,
      high = notes.length ? Math.max(...pitches) + 3 : 72;
    if (high - low < 15) {
      let gap = 15 - high + low;
      high += Math.ceil(gap / 2);
      low -= Math.floor(gap / 2);
    }
    low = clamp(low, 0, 112);
    high = clamp(high, 15, 127);
    const row = (h - t) / (high - low + 1),
      scale = (w - l) / d;
    if (drag && grid) {
      low = grid.low;
      high = grid.high;
    }
    grid = { l, t, low, high, row: drag && grid ? grid.row : row, scale };
    const dy = grid.row;
    ctx.font = '11px -apple-system, sans-serif';
    ctx.textBaseline = 'middle';
    for (let p = low; p <= high; p++) {
      const y = t + (high - p) * dy,
        black = [1, 3, 6, 8, 10].includes(p % 12);
      ctx.fillStyle = black ? '#10131c' : '#191e2b';
      ctx.fillRect(l, y, w - l, dy);
      ctx.fillStyle = black ? '#232327' : '#37373c';
      ctx.fillRect(0, y, l - 1, dy - 0.6);
      if ((p % 12 === 0 && dy > 1) || (dy > 14 && !black)) {
        ctx.fillStyle = '#bebdc4';
        ctx.fillText(noteName(p), 6, y + dy / 2);
      }
    }
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 240].find((x) => x * scale > 55) || 300;
    for (let i = 0; i < d; i += step) {
      const x = l + i * scale;
      ctx.fillStyle = '#36363b';
      ctx.fillRect(x, t, 1, h - t);
      ctx.fillStyle = '#a6a5ae';
      ctx.fillText(String(sec(from() + i)) + 's', x + 3, 10);
    }
    for (const [i, n] of notes.entries()) {
      const x = l + n.start * scale,
        y = t + (high - n.pitch) * dy,
        width = Math.max(3, (n.end - n.start) * scale - 1);
      ctx.fillStyle = i === picked ? '#d4ff59' : n.end > d ? '#ed968b' : '#91b4ff';
      ctx.fillRect(x, y + 1, width, Math.max(2, dy - 1.4));
      if (dy > 12 && width > 25) {
        ctx.fillStyle = '#10131c';
        ctx.fillText(noteName(n.pitch), x + 4, y + dy / 2);
      }
      if (i === picked) {
        ctx.strokeStyle = '#fff6e8';
        ctx.strokeRect(x + 0.5, y + 0.5, width, Math.max(2, dy - 1));
      }
    }
    show('guide', !notes.length);
  }
  function properties() {
    const n = notes[picked];
    for (const [key, value] of Object.entries({
      pitch: n?.pitch,
      onset: n?.start,
      lengthSec: n && sec(n.end - n.start),
      velocity: n?.velocity,
    })) {
      $(key).value = value ?? '';
      $(key).disabled = !n;
    }
    $('deleteNote').disabled = !n;
    $('undo').disabled = !historyNotes.length;
    $('midiOut').disabled = !notes.length;
    $('solo').disabled = !notes.length && !sourceTrack?.file;
    $('solo').textContent = notes.length ? '试听音符' : '试听单轨';
    const initialCount = originalNotes.length;
    const edits =
      notes.filter((n, i) => JSON.stringify(n) !== JSON.stringify(originalNotes[i])).length +
      Math.max(0, initialCount - notes.length);
    $('stats').textContent = notes.length
      ? `${notes.length} 个音符 · ${edits} 处变化${n ? ' · ' + noteName(n.pitch) + ' 起于 ' + time(n.start + from()) : ''}`
      : '音符起点相对选区，标尺显示原曲时间';
    $('guide').textContent =
      sourceTrack && !sourceTrack.notes.length
        ? '这是一条音频轨，导入等长录音即可替换'
        : '双击网格添加音符，也可以识别选区内的哼唱';
    $('create').disabled = !notes.length;
    drawRoll();
  }
  function remember() {
    historyNotes.push({ notes: structuredClone(notes), picked, draft });
    if (historyNotes.length > 32) historyNotes.shift();
    draft = true;
  }
  function loadNotes(list, modified = false) {
    notes = structuredClone(list);
    picked = notes.length ? 0 : -1;
    historyNotes = [];
    draft = modified;
    originalNotes = structuredClone(list);
    properties();
  }
  function modeHelp() {
    const mode = $('mode').value;
    show('style', mode !== 'notes');
    $('sampleOpt').disabled = mode !== 'notes';
    if (mode !== 'notes' && $('instrument').value === 'sample') $('instrument').value = 'piano';
    if ($('instrument').value === 'sample') {
      $('modeHelp').textContent =
        '用当前歌曲绑定的歌手元音演奏，不唱歌词。请选一段平稳的「啊」或「呜」，尽量持续 1 秒以上。';
      return;
    }
    $('modeHelp').textContent = sourceTrack
      ? '将替换所选声部，其他轨道保持原样。'
      : mode === 'notes'
        ? '仅在选区内加入一轨乐器。可以在试听版中单独修改或替换它。'
        : mode === 'backing'
          ? '原录音保留，依据音符生成伴奏。曲风使用固定节奏。'
          : '选区将改为器乐旋律与伴奏。原录音仍可在旧版本中试听。';
  }
  function resetScore(id = '') {
    sourceTrack = info.tracks.find((t) => t.id === id);
    $('part').value = id;
    const audioOnly = !!sourceTrack && !sourceTrack.notes.length;
    for (const k of ['from', 'to', 'mode', 'detect']) $(k).disabled = !!sourceTrack;
    for (const k of ['midiIn', 'plus']) $(k).disabled = audioOnly;
    $('audioIn').textContent = sourceTrack ? '替换单轨' : '导入分轨';
    $('instrument').value = sourceTrack?.instrument || 'piano';
    $('gain').value = Math.round((sourceTrack?.gain ?? 0.6) * 100);
    $('gainText').textContent = $('gain').value + '%';
    $('mode').value = 'notes';
    if (sourceTrack) setRange(sourceTrack.start, sourceTrack.end);
    $('hint').textContent = sourceTrack
      ? '固定在原曲 ' +
        time(from()) +
        ' 至 ' +
        time(to()) +
        '。' +
        (audioOnly ? '请选择等长的 WAV、MP3 或 FLAC。' : '拖动音符调整起点与音高，选中后可改时长和力度。')
      : '哼唱识别适合清晰的单人干声。拖动音符调音高和起点，选中后可修改时长与力度。';
    loadNotes(sourceTrack?.notes || []);
    modeHelp();
  }
  $('part').onchange = async () => {
    if (draft && !(await ask({title:'切换声部？', message:'切换后将丢弃当前音符草稿。', accept:'切换声部', danger:true}))) {
      $('part').value = sourceTrack?.id || '';
      return;
    }
    resetScore($('part').value);
  };
  $('mode').onchange = modeHelp;
  $('instrument').onchange = modeHelp;
  $('gain').oninput = () => {
    $('gainText').textContent = $('gain').value + '%';
  };
  function position(e) {
    const rect = $('roll').getBoundingClientRect();
    return {
      at: (e.clientX - rect.left - grid.l) / grid.scale,
      pitch: clamp(grid.high - Math.floor((e.clientY - rect.top - grid.t) / grid.row), 0, 127),
    };
  }
  function add(at, pitch) {
    if ($('plus').disabled) return;
    if (!Number.isFinite(span()) || span() < 0.1 || span() > 180)
      return say('请先选择 0.1 至 180 秒的片段。', true);
    if (notes.length >= 4096) return say('单次最多编辑 4096 个音符。', true);
    remember();
    at = sec(clamp(at, 0, span() - 0.05));
    notes.push({ start: at, end: sec(Math.min(span(), at + 0.5)), pitch, velocity: 88 });
    picked = notes.length - 1;
    properties();
  }
  $('plus').onclick = () => add(notes[picked]?.end || 0, notes[picked]?.pitch ?? 60);
  $('roll').ondblclick = (e) => {
    const p = position(e);
    add(p.at, p.pitch);
  };
  $('roll').onpointerdown = (e) => {
    if (!grid) return;
    const p = position(e);
    picked = notes.findLastIndex(
      (n) =>
        p.pitch === n.pitch &&
        p.at >= n.start - 0.6 / grid.scale &&
        p.at <= Math.max(n.end, n.start + 4 / grid.scale)
    );
    if (picked >= 0) {
      drag = { p, old: { ...notes[picked] }, moved: false };
      $('roll').setPointerCapture(e.pointerId);
    }
    properties();
  };
  $('roll').onpointermove = (e) => {
    if (!drag) return;
    const p = position(e),
      n = notes[picked],
      old = drag.old;
    if (!drag.moved && Math.abs(p.at - drag.p.at) * grid.scale < 2 && p.pitch === drag.p.pitch) return;
    if (!drag.moved) {
      remember();
      drag.moved = true;
    }
    const delta = clamp(p.at - drag.p.at, -old.start, span() - old.end);
    n.start = sec(old.start + delta);
    n.end = sec(old.end + delta);
    n.pitch = p.pitch;
    properties();
  };
  $('roll').onpointerup = $('roll').onpointercancel = () => {
    drag = null;
    drawRoll();
  };
  function remove() {
    if (picked < 0) return;
    remember();
    notes.splice(picked, 1);
    picked = Math.min(picked, notes.length - 1);
    properties();
  }
  $('deleteNote').onclick = remove;
  $('undo').onclick = () => {
    if (!historyNotes.length) return;
    const old = historyNotes.pop();
    notes = old.notes;
    picked = old.picked;
    draft = old.draft;
    properties();
  };
  $('roll').onkeydown = (e) => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove();
      return;
    }
    const n = notes[picked];
    if (!n || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    remember();
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown')
      n.pitch = clamp(n.pitch + (e.key === 'ArrowUp' ? 1 : -1), 0, 127);
    else {
      const d = clamp(e.key === 'ArrowRight' ? 0.01 : -0.01, -n.start, span() - n.end);
      n.start = sec(n.start + d);
      n.end = sec(n.end + d);
    }
    properties();
  };
  for (const key of ['pitch', 'onset', 'lengthSec', 'velocity'])
    $(key).onchange = () => {
      const n = notes[picked],
        v = Number($(key).value);
      if (!n || !$(key).value || !Number.isFinite(v)) return properties();
      const next = { ...n };
      if (key === 'pitch' || key === 'velocity') next[key] = Math.round(v);
      if (key === 'onset') {
        next.start = sec(v);
        next.end = sec(v + n.end - n.start);
      }
      if (key === 'lengthSec') next.end = sec(n.start + v);
      if (
        next.pitch < 0 ||
        next.pitch > 127 ||
        next.velocity < 1 ||
        next.velocity > 127 ||
        next.start < 0 ||
        next.end > span() ||
        next.end - next.start < 0.004
      )
        say('请检查音高、力度或选区边界。', true);
      else {
        remember();
        notes[picked] = next;
      }
      properties();
    };
  async function detect() {
    if (draft && !(await ask({title:'重新识别旋律？', message:'识别结果将替换当前音符草稿。', accept:'识别并替换', danger:true}))) return;
    const result = await post('detect', validRange(120));
    loadNotes(result.notes, true);
    $('mode').value = 'backing';
    modeHelp();
    say('识别出 ' + notes.length + ' 个音符，请先检查音高和断句。');
  }
  $('detect').onclick = () => run(detect, '正在识别单人旋律…');
  fileButton('midiIn', 'midiFile', async (file) => {
    if (file.size > 524288) throw Error('MIDI 文件最大 512 KB');
    if (draft && !(await ask({title:'导入 MIDI？', message:'导入后将替换当前音符草稿。', accept:'导入并替换', danger:true}))) return;
    const result = await post('midi-import', {}, file);
    const end = Math.max(...result.notes.map((n) => n.end));
    if (end > span() + 0.0001) {
      if (sourceTrack || from() + end > state.duration + 0.0001 || end > 180)
        throw Error('MIDI 超出可编辑范围。请缩短文件或提前选区起点。');
      setRange(from(), Math.min(state.duration, from() + end));
    }
    loadNotes(result.notes, true);
    $('mode').value = 'notes';
    modeHelp();
    say('已按选区起点载入音符。弯音、踏板与原音色不会随音符导入。');
  });
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  }
  $('midiOut').onclick = () =>
    run(async () => {
      const result = await post('midi-export', { ...validRange(), notes, absolute: false });
      download(
        new Blob([Uint8Array.from(atob(result.midi), (c) => c.charCodeAt(0))], { type: 'audio/midi' }),
        state.title + '-' + from() + 's.mid'
      );
      say('已导出相对选区起点的音符，重新导入同一选区即可对齐。');
    });
  let soloURL, approval;
  function stopSolo() {
    soloAudio?.pause();
    if (soloURL) URL.revokeObjectURL(soloURL);
    soloURL = undefined;
    soloAudio = undefined;
    $('solo').textContent = notes.length ? '试听音符' : '试听单轨';
  }
  async function sampling() {
    if ($('instrument').value !== 'sample') return {};
    const current = await request('/api/workshop/singers?song=' + state.id);
    const artist = current.singers.find((x) => x.id === current.selected && !x.revokedAt);
    if (!artist) throw Error('请在歌手库为这首歌绑定已授权的声音。');
    if (
      approval !== state.id + artist.id &&
      !(await ask({
        title:'确认采样授权',
        message:'确认你有权使用「'+artist.name+'」的人声采样演奏这首歌。撤回后不能再采样，已生成的版本会保留。',
        accept:'确认有权使用'
      }))
    )
      throw Error('未使用歌手采样。');
    approval = state.id + artist.id;
    return { singer: artist.id, sample_consent: true };
  }
  $('solo').onclick = () =>
    run(async () => {
      if (soloAudio && !soloAudio.paused) {
        stopSolo();
        return;
      }
      audio.pause();
      stopSolo();
      if (notes.length) {
        const body = {
          revision: state.revision,
          ...validRange(),
          notes,
          instrument: $('instrument').value,
          ...(await sampling()),
        };
        const res = await fetch(root() + '/preview', {
          method: 'POST',
          headers: { 'X-Osmanthus-Edit': '1' },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw Error((await res.json()).error || '暂时无法试听');
        soloURL = URL.createObjectURL(await res.blob());
        soloAudio = new Audio(soloURL);
      } else if (sourceTrack?.file)
        soloAudio = new Audio(root() + '/part/' + state.active + '/' + sourceTrack.id);
      else return;
      soloAudio.onended = stopSolo;
      await soloAudio.play();
      $('solo').textContent = '停止试听';
    });
  audio.addEventListener('play', stopSolo);

  function resetOrder() {
    order = info.sections.map((_, i) => i);
    orderDraft = false;
    drawOrder();
  }
  function drawOrder() {
    let total = 0;
    $('order').innerHTML = order
      .map((ref, i) => {
        const insert = typeof ref === 'object',
          part = insert ? null : info.sections[ref];
        const start = total;
        total += insert ? ref.bridge : part.end - part.start;
        const first = part && state.lines.find((l) => l.start >= part.start && l.start < part.end);
        return `<div class="cue" data-index="${i}">
      <span class="num">${String(i + 1).padStart(2, '0')}</span><strong class="${insert ? 'insert' : ''}">${insert ? '过门' : esc(part.label)}</strong>
      <div class="cut">${time(start)} – ${time(total)}<small>${insert ? '本地器乐 · ' + ref.bridge + ' 秒' : esc(first?.text || '无歌词')}</small></div>
      ${insert ? '' : '<button data-step="play" class="link">听原段</button>'}
      <button data-step="up" aria-label="上移第 ${i + 1} 段" ${i === 0 ? 'disabled' : ''}><svg class="tool-icon" aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"><path d="M12 21V3M5 10l7-7 7 7"/></svg></button>
      <button data-step="down" aria-label="下移第 ${i + 1} 段" ${i === order.length - 1 ? 'disabled' : ''}><svg class="tool-icon" aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"><path d="M12 3v18m-7-7 7 7 7-7"/></svg></button>
      <button data-step="copy">重复</button><button data-step="remove" ${order.length === 1 ? 'disabled' : ''}>移除</button></div>`;
      })
      .join('');
    $('newLength').textContent = '全长 ' + time(total);
    $('sectionHelp').textContent =
      (info.sections.length === 1
        ? '可在「歌词与短片」分段。'
        : '字幕随段落移动。') +
      '分轨保留在原版本。';
    $('reorder').disabled = !orderDraft;
  }
  $('order').onclick = (e) => {
    const action = e.target.closest('[data-step]')?.dataset.step;
    if (!action) return;
    const i = Number(e.target.closest('.cue').dataset.index),
      ref = order[i];
    if (action === 'play') {
      const p = info.sections[ref];
      hear(state.active, p.start, true, p.end);
      drawTakes();
      return;
    }
    if (action === 'remove') order.splice(i, 1);
    if (action === 'copy') order.splice(i + 1, 0, ref);
    if (action === 'up' || action === 'down') {
      const j = i + (action === 'up' ? -1 : 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    orderDraft = true;
    drawOrder();
    const dest = i + (action === 'up' ? -1 : action === 'down' || action === 'copy' ? 1 : 0);
    const row = $('order').children[Math.min(order.length - 1, dest)];
    (row?.querySelector('[data-step="' + action + '"]:enabled') || row?.querySelector('button:enabled'))?.focus();
  };
  $('resetOrder').onclick = resetOrder;
  $('addBridge').onclick = () => {
    const length = Number($('bridge').value);
    if (!(length >= 1 && length <= 30)) return say('过门长度范围为 1 至 30 秒。', true);
    order.push({ bridge: length });
    orderDraft = true;
    drawOrder();
  };
  function drawTakes() {
    const all = [
      ...state.versions.filter((v) => v.status === 'ready').reverse(),
      { id: 'original', label: '原版' },
    ];
    $('takes').innerHTML = all
      .map((v) => {
        const current = state.active === v.id,
          original = v.id === 'original';
        return `<div class="takeRow ${v.id === heard ? 'onAir' : ''}" data-id="${esc(v.id)}">
      <div class="row"><strong>${esc(v.label)}</strong>${current ? '<small class="inUse">当前</small>' : ''}</div>
      <small>${original ? '原始录音 · ' + time(state.original_duration || state.duration) : time(v.start) + ' – ' + time(v.end) + ' · 基于' + esc(title(v.base))}</small>
      <div class="row"><button class="link" data-act="listen">${v.id === heard && !audio.paused ? '重听' : '试听'}</button>
      <a download="${esc(state.title + '-' + v.label)}.wav" href="${audioURL('audio', v.id)}">下载</a>
      ${v.provider === 'workshop' ? '<button class="link" data-act="detail">明细</button>' : ''}
      <span class="space"></span>${current ? '' : `<button data-act="apply">${original ? '恢复原版' : '写回歌曲'}</button>`}</div></div>`;
      })
      .join('');
  }
  async function showChanges(id) {
    const v = version(id);
    if (v?.provider !== 'workshop') {
      show('changes', false);
      return;
    }
    const score = await request(root() + '/score/' + id);
    let html = `<div>${esc(v.label)} · ${time(v.duration)}</div>`;
    if (score.mode === 'sections') {
      html +=
        `<details open><summary>${score.mapping.length} 段 · ${score.lines.length} 行歌词</summary>` +
        score.mapping
          .map(
            (m) =>
              `<div>${time(m.start)}　${esc(m.label)}　${m.source_start == null ? '新增' : '原 ' + time(m.source_start)}</div>`
          )
          .join('') +
        '</details>';
      if (score.lines.length)
        html +=
          '<details><summary>核对歌词时间</summary>' +
          score.lines.map((l) => `<div>${time(l.start)}　${esc(l.text)}</div>`).join('') +
          '</details>';
      html += '<button class="link" id="mapShots">核对关联 MV 镜头</button><div id="shotResult"></div>';
    } else {
      if (score.scale < 0.9999)
        html += `<div>为避免削波，新增声部音量保留 ${Math.round(score.scale * 100)}%。</div>`;
      for (const t of score.tracks.filter((t) => t.version === id)) {
        html += `<div>${esc(t.label)} · ${t.notes.length ? t.notes.length + ' 个音符' : '录音'}　
        <a class="text-link" href="${root()}/part/${id}/${esc(t.id)}" download="${esc(t.label)}.wav">下载单轨</a></div>`;
      }
      if (score.notes?.length)
        html +=
          '<details><summary>查看输入音符</summary>' +
          score.notes
            .slice(0, 80)
            .map(
              (n) =>
                `<div>${time(n.start + v.start)}　${noteName(n.pitch)}　${sec(n.end - n.start)} 秒　力度 ${n.velocity}</div>`
            )
            .join('') +
          '</details>';
    }
    $('diff').innerHTML = html;
    show('changes', true);
    if ($('mapShots'))
      $('mapShots').onclick = () =>
        run(async () => {
          const sessions = await window.RefineMV.load(state);
          if (!sessions.length) {
            $('shotResult').textContent = '这首歌还没有关联的 MV。';
            return;
          }
          let mapped = '';
          for (const session of sessions) {
            const linked = state.handoffs[session.linkId] || 'original';
            if (linked !== v.base || session.planStale) {
              mapped += `<div>${esc(session.title)} 的分镜与编排来源不同，请先在 MV 工作台核对。</div>`;
              continue;
            }
            const shots = session.shots.map(({ id, start, end, name, lyrics }) => ({
              id,
              start,
              end,
              name,
              lyrics: lyrics || [],
            }));
            const result = await post('remap', { version: id, shots });
            mapped +=
              `<details open><summary>${esc(session.title)} · ${result.shots.length} 个片段</summary>` +
              result.shots
                .map(
                  (s) =>
                    `<div>${time(s.start)}　${esc(s.name || s.source_id || '过门待补画面')} ${s.needs_review ? '· 需复核' : ''}</div>`
                )
                .join('') +
              '</details>';
          }
          $('shotResult').innerHTML = mapped + '<small>仅预览映射，原 MV 保持不变。</small>';
        }, '正在读取关联镜头…');
  }
  $('takes').onclick = (e) => {
    const act = e.target.dataset.act;
    if (!act) return;
    const id = e.target.closest('[data-id]').dataset.id,
      v = version(id);
    run(async () => {
      if (act === 'listen') {
        const a = v?.start ?? Math.min(from(), state.original_duration || state.duration);
        const b = v?.end ?? to();
        hear(id, a, true, b);
        drawTakes();
        await showChanges(id);
        return;
      }
      if (act === 'detail') return showChanges(id);
      if (!(await canLeave())) return;
      const next = await request('/api/refine/' + state.id + '/save', {
        revision: state.revision,
        active: id,
      });
      const range = v && v.operation !== 'sections' ? [v.start, v.end] : null;
      await init(next, false, range);
      if (v?.provider === 'workshop' && v.operation !== 'sections') {
        const track = info.tracks.find((t) => t.version === id);
        if (track) resetScore(track.id);
      }
      say('当前使用' + title(id) + '。可在版本试听中随时切回。');
    });
  };
  async function create(mode, file) {
    if (file && file.size > 30 * 1048576) throw Error('分轨音频最大 30 MB');
    const data =
      mode === 'sections'
        ? { order }
        : {
            ...validRange(mode === 'audio' ? 1200 : 180),
            target: sourceTrack?.id || '',
            notes: mode === 'audio' ? [] : notes,
            gain: Number($('gain').value) / 100,
            instrument: $('instrument').value,
            style: $('style').value,
          };
    if (mode !== 'sections' && mode !== 'audio' && !notes.length) throw Error('请先识别、导入或添加音符。');
    if (mode === 'audio') data.instrument = 'piano';
    if (mode === 'notes') Object.assign(data, await sampling());
    const result = await post(
      file ? 'upload' : 'create',
      { ...data, mode, request_id: crypto.randomUUID() },
      file
    );
    state = result.state;
    if (mode === 'sections') orderDraft = false;
    else if (mode !== 'audio') {
      draft = false;
      historyNotes.forEach((old) => {
        old.draft = true;
      });
      originalNotes = structuredClone(notes);
      properties();
    }
    const v = version(result.version);
    hear(v.id, v.start, true, v.end);
    drawTakes();
    await showChanges(v.id);
    say('已生成' + v.label + '，试听后可写回歌曲。');
  }
  $('create').onclick = () => run(() => create($('mode').value), '正在合成试听版…');
  $('reorder').onclick = () => run(() => create('sections'), '正在编排音频与歌词…');
  fileButton('audioIn', 'partFile', (file) => create('audio', file));
  run(async () => {
    const songs = await library();
    const id = initial.get('id') || songs[0]?.id;
    if (id) await open(id, true);
    else tab('melody');
  }).catch((e) => say(e.message, true));
})();
