'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const movie = $('movie'),
    mix = $('mix'),
    listen = $('listen'),
    rail = $('rail');
  const kinds = { door: '关门', swoosh: '掠过', impact: '落点', chime: '铃音', step: '脚步' };
  const sources = { cut: '切镜', motion: '动作', audio: '原声', manual: '手动' };
  const slots = {
    music: ['musicFile', '配乐'],
    drums: ['drumFile', '鼓轨'],
    vocals: ['vocalFile', '人声轨'],
  };
  const modes = { off: '关闭', mix: '整曲', stems: '分轨' };
  const savedGain = {};
  const bpmLabel = (v) => Number(v.toFixed(1));
  const stem = (key) => {
    const item = project.tracks[key];
    return item?.linked && draft.style !== 'import' ? null : item;
  };
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const pct = (v) => Math.round(v * 100) + '%';
  const time = (v) => {
    const centis = Math.round(v * 100);
    return `${Math.floor(centis / 6000)}:${((centis % 6000) / 100).toFixed(2).padStart(5, '0')}`;
  };
  const base = () => '/api/soundtracks/' + project.id;
  const option = (label, key) => new Option(label, key);
  const shown = (id, value) => ($(id).hidden = !value);
  const pressed = (button, val) => button.setAttribute('aria-pressed', String(val));
  const byId = (id) => draft.events.find((e) => e.id === id);
  const descr = (k) => kinds[k] || project.samples[k]?.label || '音效';
  let project,
    draft,
    active = '',
    timer,
    saving,
    noticeTimer,
    raf,
    drag,
    role,
    linkedSong;
  let busy = false,
    dirty = false,
    bypass = false,
    loop = false,
    playToken = 0;
  let lineEnd = null,
    audioStarted = false;
  // A running P2 server may serve updated static files before it has restarted.
  // Keep playback and local mixing usable until the new endpoints are available.
  const captionsAvailable = !!(window.createCaptionEditor && window.ScoreCaptions);
  if (!captionsAvailable) {
    document.querySelector('[data-tab="captions"]').hidden = true;
  }
  const captionEditor = !captionsAvailable
    ? {
        guard: () => true,
        pending: () => false,
        load() {},
        paint() {},
        capabilities() {},
        propose: () => notice('请用新版启动器重新打开桂花，再载入字幕', true),
        importFile: () => notice('请用新版启动器重新打开桂花，再导入字幕', true),
      }
    : window.createCaptionEditor({
        get: () => ({ project, draft, busy, bypass, cloudCaps, dirty, saving }),
        movie,
        notice,
        time,
        button,
        tab,
        stop,
        seek,
        post,
        request,
        base,
        edit,
        paint,
        listen: (start, end) => {
          stop();
          seek(start);
          lineEnd = end;
          void play();
        },
        download: (text, ext) => downloadText(text, ext, '校对字幕'),
      });
  function notice(message, error = false) {
    clearTimeout(noticeTimer);
    $('notice').textContent = message;
    $('notice').classList.toggle('err', error);
    shown('notice', !!message);
    if (message) noticeTimer = setTimeout(() => shown('notice', false), error ? 8500 : 3100);
  }
  async function request(url, options = {}) {
    const r = await fetch(url, { cache: 'no-store', ...options });
    const result = await r.json().catch(() => null);
    if (r.status === 409 && result?.error?.includes('工程已更新') && !$('conflict').open) {
      stop();
      shown('conflictError', false);
      $('conflict').showModal();
    }
    if (!r.ok || !result)
      throw Error(result?.error || result?.message || '本机服务未响应，请检查桂花是否正在运行');
    return result;
  }
  function post(url, data) {
    return request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Osmanthus-Edit': '1' },
      body: JSON.stringify(data),
    });
  }
  function syncStatus() {
    $('saved').textContent = busy ? '正在处理…' : dirty || saving ? '保存中…' : '已存到本机';
    $('undo').disabled = (!project?.can_undo && !dirty && !saving) || busy;
  }
  function edit(fn, visualOnly = false) {
    if (busy) return;
    fn();
    changed(visualOnly);
  }
  function changed(visualOnly) {
    if (!visualOnly) stop();
    dirty = true;
    syncStatus();
    clearTimeout(timer);
    timer = setTimeout(() => flush().catch(failure), 180);
  }
  function failure(err) {
    $('saved').textContent = dirty ? '未保存' : '操作未完成';
    notice(err.message || '处理失败，请重试', true);
  }
  async function resolveConflict(copy) {
    if (busy || saving) return;
    clearTimeout(timer);
    $('saveCopy').disabled = $('reloadLatest').disabled = true;
    try {
      const tracks = Object.fromEntries(Object.entries(project.tracks).map(([k, v]) => [k, v.id]));
      const s = copy ? await post(base() + '/fork', { config: draft, tracks }) : await request(base());
      dirty = false;
      loadState(s, true);
      $('conflict').close();
      await library();
      notice(copy ? '本页已另存为副本' : '已载入最新版本');
    } catch (err) {
      $('conflictError').textContent = err.message;
      shown('conflictError', true);
    } finally {
      $('saveCopy').disabled = $('reloadLatest').disabled = false;
    }
  }
  $('saveCopy').onclick = () => resolveConflict(true);
  $('reloadLatest').onclick = () => resolveConflict(false);
  async function flush() {
    clearTimeout(timer);
    if (saving) return saving;
    if (!dirty) return;
    saving = (async () => {
      while (dirty) {
        const config = clone(draft);
        dirty = false;
        try {
          project = await post(base() + '/preview', { revision: project.revision, config });
        } catch (err) {
          dirty = true;
          throw err;
        }
        if (!dirty) {
          updateAudio();
          paint();
          draw();
          info();
        }
      }
    })().finally(() => {
      saving = null;
      syncStatus();
    });
    return saving;
  }
  async function locked(fn, message = '') {
    if (busy) return;
    if (!captionEditor.guard()) {
      $('library').value = project?.id || '';
      return;
    }
    busy = true;
    stop();
    syncStatus();
    if (message) notice(message);
    $('editor').inert = true;
    $('import').disabled = $('pickFirst').disabled = $('library').disabled = true;
    try {
      await flush();
      await fn();
    } catch (err) {
      failure(err);
      if (!project) shown('empty', true);
      $('library').value = project?.id || '';
    } finally {
      busy = false;
      $('editor').inert = false;
      $('import').disabled = $('pickFirst').disabled = $('library').disabled = false;
      syncStatus();
      if (dirty) $('saved').textContent = '未保存';
    }
  }
  window.addEventListener('beforeunload', (ev) => {
    if (dirty || saving || busy || captionEditor.pending()) {
      ev.preventDefault();
      ev.returnValue = '';
    }
  });
  function button(label, fn, cls = 'quiet') {
    const b = document.createElement('button');
    b.className = cls;
    b.textContent = label;
    b.onclick = fn;
    return b;
  }
  function fit() {
    if (!project) return;
    const { width, height } = project.meta;
    const f = Math.min($('viewer').clientWidth / width, $('viewer').clientHeight / height);
    $('crop').style.width = width * f + 'px';
    $('crop').style.height = height * f + 'px';
  }
  function paint() {
    if (!project) return;
    const t = Math.min(movie.currentTime, project.duration),
      n = Math.min(Math.floor(t * project.activity.fps), project.controls.zoom.length - 1);
    $('clock').value = time(t);
    $('seek').value = t;
    $('needle').style.left = (t / project.duration) * 100 + '%';
    captionEditor.paint(t);
    movie.style.transform = `scale(${bypass ? 1 : project.controls.zoom[n]})`;
    movie.style.filter = `brightness(${bypass ? 1 : project.controls.brightness[n]})`;
  }
  function updateAudio() {
    const path = base() + (bypass ? '/original' : '/mix/' + project.preview);
    if (mix.getAttribute('src') !== path) {
      mix.src = path;
      mix.currentTime = movie.currentTime;
    }
  }
  function stop() {
    lineEnd = null;
    audioStarted = false;
    playToken++;
    cancelAnimationFrame(raf);
    movie.pause();
    movie.playbackRate = 1;
    mix.pause();
    listen.pause();
    $('play').querySelector('path').setAttribute('d','M7 4v16l13-8Z');
    $('play').setAttribute('aria-label', '播放');
  }
  function seek(t) {
    const pos = Math.max(0, Math.min(project.duration, Number(t)));
    movie.currentTime = pos;
    mix.currentTime = pos;
    paint();
  }
  function tick() {
    if (lineEnd !== null && movie.currentTime >= lineEnd) {
      const end = lineEnd;
      stop();
      seek(end);
      return;
    }
    paint();
    if (movie.paused) return;
    // Keep the audio clock uninterrupted. Ease small video drift out over
    // several frames and seek only after a substantial playback stall.
    if (!movie.seeking && !mix.seeking && !mix.paused && mix.readyState >= 2) {
      const drift = mix.currentTime - movie.currentTime;
      if (Math.abs(drift) > 0.18) movie.currentTime = mix.currentTime;
      const rate = Math.abs(drift) < 0.009 ? 1 : Math.max(0.85, Math.min(1.15, 1 + drift * 6));
      if (Math.abs(movie.playbackRate - rate) > 0.004) movie.playbackRate = rate;
    } else if (mix.ended) movie.playbackRate = 1;
    raf = requestAnimationFrame(tick);
  }
  async function play() {
    if (busy || !project) return;
    if (!movie.paused) {
      stop();
      return;
    }
    const token = ++playToken;
    try {
      await flush();
      if (token !== playToken) return;
      listen.pause();
      updateAudio();
      if (movie.ended || movie.currentTime >= project.duration - 0.008) seek(0);
      mix.currentTime = movie.currentTime;
      // Seeking fires a transient waiting event. Only pause a running soundtrack,
      // never a pending play() promise, or the first audition aborts in Chromium.
      await movie.play();
      if (token !== playToken) return;
      mix.currentTime = movie.currentTime;
      await mix.play();
      if (token !== playToken) return;
      audioStarted = true;
      $('play').querySelector('path').setAttribute('d','M7 5h3v14H7zM15 5h3v14h-3z');
      $('play').setAttribute('aria-label', '暂停');
      tick();
    } catch (err) {
      if (token === playToken) {
        stop();
        failure(err);
      }
    }
  }
  function audition(key) {
    const path = base() + '/asset/' + key;
    const alreadyPlaying = listen.getAttribute('src') === path && !listen.paused;
    stop();
    if (alreadyPlaying) return;
    listen.src = path;
    listen.play().catch(failure);
  }
  movie.onloadedmetadata = () => {
    fit();
    paint();
  };
  movie.onended = () => {
    const single = lineEnd !== null;
    stop();
    paint();
    if (loop && !busy && !single) {
      seek(0);
      play();
    }
  };
  movie.onwaiting = () => {
    if (audioStarted) mix.pause();
  };
  movie.onplaying = () => {
    if (audioStarted && mix.paused && !movie.paused) {
      mix.currentTime = movie.currentTime;
      mix.play().catch(failure);
    }
  };
  movie.onseeked = paint;
  $('viewer').onclick = $('play').onclick = play;
  $('seek').oninput = (e) => seek(e.target.value);
  $('loop').onclick = () => pressed($('loop'), (loop = !loop));
  $('bypass').onclick = (ev) => {
    ev.stopPropagation();
    const resume = !movie.paused;
    stop();
    pressed($('bypass'), (bypass = !bypass));
    $('bypass').textContent = bypass ? '返回混音' : '对比原片';
    updateAudio();
    paint();
    if (resume) play();
  };
  document.addEventListener('keydown', (e) => {
    if (
      e.code === 'Space' && !e.defaultPrevented && !document.querySelector('dialog[open]') &&
      project &&
      !busy &&
      !e.target.closest('input,button,a,select,summary,textarea')
    ) {
      e.preventDefault();
      if (!e.repeat) play();
    }
  });
  const accents = () => draft.style === 'import' ? project.tracks.music?.accents || [] : [];
  function draw() {
    if (!project) return;
    const canvas = $('wave'),
      w = rail.clientWidth,
      h = rail.clientHeight;
    if (!w) return;
    const scale = window.devicePixelRatio || 1;
    canvas.width = w * scale;
    canvas.height = h * scale;
    const g = canvas.getContext('2d');
    g.scale(scale, scale);
    const x = (t) => Math.round((t * w) / project.duration);
    g.font = '11px system-ui';
    g.fillStyle = '#aaa9b1';
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30].find((v) => (v * w) / project.duration > 55) || 30;
    for (let i = 0; i < project.duration; i += step) g.fillText(Number(i.toFixed(2)) + 's', x(i) + 4, 15);
    for (const t of project.beats) {
      g.fillStyle = '#ffffff12';
      g.fillRect(x(t), 22, 1, h - 22);
    }
    for (const t of project.analysis.cuts) {
      g.fillStyle = '#b2b1c1';
      g.fillRect(x(t), 18, 1, 6);
    }
    ['original', 'music', 'effects'].forEach((k, i) => {
      const y = 42 + i * 40,
        a = project.peaks[k];
      g.fillStyle = '#ffffff0e';
      g.fillRect(0, y - 20, w, 1);
      g.fillRect(0, y, w, 1);
      g.fillStyle = ['#9a9db1', '#8ec7b8', '#d4ff59'][i];
      const max = Math.max(0.25, ...a);
      a.forEach((v, j) => {
        const amp = Math.min(16, (16 * v) / max);
        if (amp > 0) g.fillRect((j * w) / a.length, y - amp, Math.max(1, (w / a.length) * 0.8), amp * 2);
      });
    });
    g.fillStyle = '#b8fee7';
    for (const t of accents()) g.fillRect(x(t), 63, 2, 38);
  }
  new ResizeObserver(() => {
    fit();
    draw();
  }).observe($('viewer'));
  new ResizeObserver(draw).observe(rail);

  function populateKinds(node, value) {
    node.replaceChildren(
      ...Object.entries(kinds).map(([k, label]) => option(label, k)),
      ...Object.entries(project.samples).map(([k, v]) => option(v.label, k))
    );
    node.value = value || 'door';
  }
  function focus(id) {
    active = id;
    for (const el of $('events').children) el.classList.toggle('focus', el.dataset.id === id);
    for (const el of $('points').children) pressed(el, el.dataset.id === id);
  }
  function at(t, snap = false) {
    if (snap && $('snap').checked) {
      const targets = [...project.beats, ...accents()];
      if (targets.length) t = targets.reduce((v, b) => (Math.abs(b - t) < Math.abs(v - t) ? b : v));
    }
    return Math.max(0, Math.min(Math.floor((project.duration - 0.001) * 1000) / 1000, Number(t.toFixed(3))));
  }
  function move(id, t) {
    const e = byId(id);
    if (e.time !== t) edit(() => (e.time = t));
    focus(id);
    seek(t);
    renderPoints();
    $('events').querySelector(`[data-id="${id}"] input[type=number]`).value = t.toFixed(3);
  }
  function renderPoints() {
    $('points').replaceChildren(
      ...draft.events.map((e) => {
        const b = button(
          '',
          () => {
            focus(e.id);
            seek(e.time);
            $('events').querySelector(`[data-id="${e.id}"]`)?.scrollIntoView({ block: 'nearest' });
          },
          e.mute ? 'muted' : ''
        );
        b.dataset.id = e.id;
        b.title = descr(e.kind) + ' · ' + e.time.toFixed(3) + ' 秒';
        b.setAttribute('aria-label', b.title + '，方向键移动');
        pressed(b, e.id === active);
        b.style.left = (e.time / project.duration) * 100 + '%';
        b.onkeydown = (ev) => {
          if (!['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
          ev.preventDefault();
          const n = (ev.shiftKey ? 0.5 : 0.01) * (ev.key === 'ArrowRight' ? 1 : -1);
          move(e.id, at(e.time + n));
          $('points').querySelector(`[data-id="${e.id}"]`).focus({ preventScroll: true });
        };
        return b;
      })
    );
  }
  function cursor(ev) {
    const rect = rail.getBoundingClientRect();
    return at(((ev.clientX - rect.left) * project.duration) / rect.width, !!drag?.id);
  }
  rail.onpointerdown = (ev) => {
    if (busy || ev.button !== 0) return;
    const point = ev.target.closest('[data-id]');
    stop();
    drag = { id: point?.dataset.id, point, start: ev.clientX };
    rail.setPointerCapture(ev.pointerId);
    if (point) focus(drag.id);
    else seek(cursor(ev));
  };
  rail.onpointermove = (ev) => {
    if (!drag) return;
    const t = cursor(ev);
    if (drag.id) {
      if (Math.abs(ev.clientX - drag.start) < 2 && !drag.moved) return;
      drag.moved = true;
      drag.point.style.left = (t / project.duration) * 100 + '%';
      $('events').querySelector(`[data-id="${drag.id}"] input[type=number]`).value = t.toFixed(3);
    }
    seek(t);
  };
  rail.onpointerup = (ev) => {
    if (!drag) return;
    if (drag.id) {
      const id = drag.id;
      if (drag.moved) move(id, cursor(ev));
      else seek(byId(id).time);
      $('events').querySelector(`[data-id="${id}"]`).scrollIntoView({ block: 'nearest' });
    }
    drag = null;
  };
  rail.onpointercancel = () => {
    drag = null;
    renderEvents();
  };
  function renderEvents() {
    renderPoints();
    const list = $('events');
    list.replaceChildren(
      ...[...draft.events]
        .sort((a, b) => a.time - b.time)
        .map((e, index) => {
          const row = document.createElement('div');
          row.dataset.id = e.id;
          row.className = 'event';
          row.onfocusin = () => focus(e.id);
          const indexButton = button(
            String(index + 1).padStart(2, '0'),
            () => {
              focus(e.id);
              seek(e.time);
            },
            'quiet n'
          );
          indexButton.title = '定位到这条音效';
          const name = document.createElement('select');
          populateKinds(name, e.kind);
          name.setAttribute('aria-label', '音效类型 ' + (index + 1));
          name.onchange = () => {
            edit(() => (e.kind = name.value));
            renderPoints();
          };
          const source = document.createElement('small');
          source.textContent = sources[e.source];
          const pos = document.createElement('input');
          pos.type = 'number';
          pos.min = 0;
          pos.max = at(project.duration);
          pos.step = 0.001;
          pos.value = e.time.toFixed(3);
          pos.setAttribute('aria-label', '音效起点，单位秒，第 ' + (index+1) + ' 条');
          pos.onchange = () =>
            move(e.id, Number.isFinite(pos.valueAsNumber) ? at(pos.valueAsNumber) : e.time);
          const label = document.createElement('label');
          label.append(pos, ' 秒');
          const range = document.createElement('input');
          range.type = 'range';
          range.step = 0.01;
          range.min = 0;
          range.max = 1.5;
          range.value = e.gain;
          range.setAttribute('aria-label', '单条音效音量，第 ' + (index+1) + ' 条');
          const out = document.createElement('output');
          out.value = pct(e.gain);
          range.oninput = () => (out.value = pct(range.value));
          range.onchange = () => edit(() => (e.gain = +range.value));
          const mute = button(e.mute ? '取消静音' : '静音', () => {
            edit(() => (e.mute = !e.mute));
            mute.textContent = e.mute ? '取消静音' : '静音';
            mute.setAttribute('aria-label', mute.textContent + '第 ' + (index+1) + ' 条音效');
            pressed(mute, e.mute);
            renderPoints();
          });
          pressed(mute, e.mute);
          row.append(
            indexButton,
            name,
            label,
            source,
            range,
            out,
            button('试听', () => audition(e.kind)),
            mute,
            button('删除', () => {
              edit(() => (draft.events = draft.events.filter((f) => f.id !== e.id)));
              renderEvents();
              info();
            })
          );
          for(const control of row.querySelectorAll('button:not(.n)')){
            control.setAttribute('aria-label',control.textContent+'第 '+(index+1)+' 条音效');
          }
          return row;
        })
    );
    focus(active);
  }
  $('add').onclick = () => addEventAt(movie.currentTime, $('kind').value, true);
  function addEventAt(position, kind, snap) {
    if (draft.events.length >= 64) return notice('每段最多添加 64 条音效', true);
    active = crypto.randomUUID();
    edit(() =>
      draft.events.push({
        id: active,
        time: at(position, snap),
        kind,
        source: 'manual',
        mute: false,
        gain: 0.75,
      })
    );
    renderEvents();
    info();
    $('events').querySelector('.focus').scrollIntoView({ block: 'nearest' });
  }
  $('restore').onclick = () => {
    edit(() => (draft.events = clone(project.initial.events)));
    active = '';
    renderEvents();
    info();
  };
  $('sample').onclick = () => audition($('kind').value);
  $('undo').onclick = () => applyTrack('undo', {});
  function controls(container, labels, max) {
    $(container).replaceChildren(
      ...Object.entries(labels).map(([k, label]) => {
        const row = document.createElement('div');
        row.className = 'control';
        const tag = document.createElement('label');
        tag.htmlFor = k;
        tag.textContent = label;
        const input = document.createElement('input');
        input.id = k;
        input.type = 'range';
        input.min = 0;
        input.max = max;
        input.step = 0.01;
        input.value = draft[k];
        const out = document.createElement('output');
        out.value = pct(draft[k]);
        out.htmlFor = k;
        const mute = button('', () => {
          if (draft[k]) savedGain[k] = draft[k];
          update(draft[k] ? 0 : savedGain[k] || project.initial[k] || 1);
        });
        function refresh() {
          mute.textContent = draft[k] ? (max === 1 ? '关闭' : '静音') : '恢复';
          mute.setAttribute('aria-label', mute.textContent + tag.textContent);
          pressed(mute, !draft[k]);
          input.value = draft[k];
          out.value = pct(draft[k]);
        }
        function update(v) {
          edit(() => (draft[k] = v), max === 1);
          refresh();
          info();
        }
        input.oninput = () => (out.value = pct(input.value));
        input.onchange = () => update(+input.value);
        refresh();
        row.append(tag, input, out, mute);
        return row;
      })
    );
  }
  function info() {
    const a = project.analysis,
      c = draft;
    const from = { audio: '按原声节奏估算', visual: '按画面节奏估算', fallback: '节奏不明确，使用默认速度' };
    $('summary').textContent = `${a.cuts.length} 处切镜 · ${c.events.length} 条音效 · ${bpmLabel(c.bpm)} BPM` +
      (accents().length ? ` · ${accents().length} 处配乐卡点` : '');
    const useSource = project.meta.has_audio && c.reference !== false;
    const ref = project.reference_info;
    const tempo = useSource ? a : ref?.visual || a;
    shown('referenceRow', project.meta.has_audio && !!ref);
    $('reference').checked = useSource;
    const label = useSource && ref?.timbre ? ref.timbre.label + '。' : '';
    const estimate = c.style === 'import' && project.tracks.music?.bpm;
    $('tempoNote').textContent =
      (estimate && c.bpm === estimate
        ? '智能卡点估算配乐速度'
        : c.bpm === tempo.bpm ? from[tempo.beat_source] : '当前节拍网格') +
      ' ' + bpmLabel(c.bpm) + ' BPM。' +
      (c.style === 'import' ? '导入的音乐保持原速。' : label);
    const stems = stem('drums') || stem('vocals');
    for (const b of document.querySelectorAll('[data-mode]')) {
      pressed(b, b.dataset.mode === c.mode);
      b.disabled = b.dataset.mode === 'stems' && !stems;
    }
    $('motionNote').textContent =
      c.mode === 'stems'
        ? [
            stem('drums')
              ? `底鼓控制缩放，检测到 ${project.activity.kick_times.length} 次低频起音`
              : '未载入鼓轨，缩放关闭',
            stem('vocals') ? '人声控制亮度' : '未载入人声轨，亮度关闭',
          ].join('。') + '。'
        : c.mode === 'mix'
          ? '缩放与亮度随' + (c.style === 'none' || !c.music ? '原声' : '整曲音量') + '一同变化。'
          : stems
            ? '画面保持原样。选择整曲或分轨可对比响应方式。'
            : '导入鼓轨或人声轨即可分开控制缩放和亮度。';
    for (const key of ['zoom', 'light']) {
      const inactive =
        c.mode === 'off' ||
        (key === 'zoom' && c.reduced) ||
        (c.mode === 'stems' && !stem(key === 'zoom' ? 'drums' : 'vocals'));
      $(key).disabled = inactive;
      $(key).parentElement.querySelector('button').disabled = inactive;
      $(key).parentElement.firstChild.textContent =
        c.mode === 'mix'
          ? key === 'zoom'
            ? '整曲缩放'
            : '整曲亮度'
          : key === 'zoom'
            ? '底鼓缩放'
            : '人声亮度';
    }
  }
  const cloudRoute = '/mv/api/score-assist';
  let cloudCaps = {},
    cloudPending = false,
    assistGeneration = 0;
  const providerTitle = () => ($('cueProvider').value === 'ark' ? '火山方舟' : '阿里云百炼');
  function assistControls() {
    const caps = cloudCaps;
    captionEditor.capabilities(caps);
    $('readAction').disabled = cloudPending || !caps[$('cueProvider').value];
    $('transcribe').disabled = cloudPending || !caps.asr || !project.meta.has_audio;
    $('cueProvider').disabled = cloudPending;
    $('speechHint').textContent = project.meta.has_audio
      ? '仅发送视频原声，返回带时间戳的字幕。'
      : '原视频没有音轨，无需转写。';
    $('assistCost').textContent =
      project.render_only ? '成片在本机编辑。使用云端辅助需另行导入视频素材。'
      : !caps.ali && !caps.ark
        ? '本机未启用云端辅助。已有的分析结果仍可查看。'
        : '新分析可能按量计费，提交前会再次确认。优先读取本机记录。';
  }
  function cloudParams(task) {
    return {
      materialId: project.source_material || project.id,
      task,
      provider: task === 'asr' ? 'ali' : $('cueProvider').value,
      time: task === 'cue' ? Math.min(project.duration, Math.round(movie.currentTime * 1000) / 1000) : 0,
    };
  }
  function subtitleStamp(sec, srt) {
    const n = Math.round(sec * (srt ? 1000 : 100)),
      base = srt ? 1000 : 100,
      t = Math.floor(n / base);
    const mm = String(Math.floor(t / 60)).padStart(2, '0'),
      ss = String(t % 60).padStart(2, '0');
    return (
      (srt ? '00:' : '[') +
      mm +
      ':' +
      ss +
      (srt ? ',' : '.') +
      String(n % base).padStart(srt ? 3 : 2, '0') +
      (srt ? '' : ']')
    );
  }
  function downloadText(text, ext, suffix = '原声') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = project.title + '-' + suffix + '.' + ext;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  function showSpeech({ result, cached }) {
    const box = $('speechResult'),
      lines = document.createElement('div'),
      files = document.createElement('div');
    box.hidden = false;
    box.replaceChildren();
    const note = document.createElement('small');
    note.textContent =
      (cached ? '本机记录 · ' : '') +
      (result.text ? result.segments.length + ' 段有时间戳，请听校' : '未识别到清晰语音');
    box.append(note);
    if (!result.text) return;
    lines.id = 'speechLines';
    files.className = 'row';
    const segments = result.segments;
    for (const seg of segments) {
      const row = document.createElement('div');
      row.className = 'cutText';
      const content = document.createElement('span');
      content.textContent = seg.text;
      row.append(
        button(time(seg.start), () => {
          stop();
          seek(seg.start);
          play();
        }),
        content
      );
      lines.append(row);
    }
    if (!segments.length) {
      const p = document.createElement('p');
      p.textContent = result.text;
      lines.append(p);
    }
    const visible = segments
      .map((s) => s.text)
      .join('')
      .replace(/\s/g, '');
    if (visible !== result.text.replace(/\s/g, '')) note.textContent = '时间戳不全，完整文字请下载 TXT。';
    if (segments.length) {
      files.append(
        button(
          '载入字幕校对',
          () => captionEditor.propose(segments, '百炼转写', visible !== result.text.replace(/\s/g, '')),
          'file'
        ),
        button('下载 SRT', () =>
          downloadText(
            segments
              .map((s, i) =>
                [i + 1, subtitleStamp(s.start, true) + ' --> ' + subtitleStamp(s.end, true), s.text].join(
                  '\r\n'
                )
              )
              .join('\r\n\r\n') + '\r\n',
            'srt'
          )
        ),
        button('下载 LRC', () =>
          downloadText(segments.map((s) => subtitleStamp(s.start, false) + s.text).join('\n'), 'lrc')
        )
      );
    }
    files.append(button('下载 TXT', () => downloadText(result.text, 'txt')));
    box.append(lines, files);
  }
  function showCue({ result, cached, provider }) {
    const box = $('actionResult'),
      note = document.createElement('small'),
      text = document.createElement('p');
    box.hidden = false;
    box.replaceChildren();
    note.textContent =
      (cached ? '本机记录 · ' : '') +
      (provider === 'ali' ? '百炼' : '方舟') +
      ' · ' +
      (result.kind ? time(result.time) + ' · ' + descr(result.kind) : '未找到明确动作');
    text.textContent = result.description;
    box.append(note, text);
    if (!result.kind) return;
    const actions = document.createElement('div');
    actions.className = 'row';
    actions.append(
      button('定位', () => {
        stop();
        seek(result.time);
      }),
      button('试听', () => audition(result.kind)),
      button(
        '加入时间线',
        () => {
          const old = draft.events.find(
            (e) => e.kind === result.kind && Math.abs(e.time - result.time) < 0.04
          );
          if (old) {
            focus(old.id);
            stop();
            seek(old.time);
            return notice('该位置已有相同音效，已定位到原来的标记');
          }
          addEventAt(result.time, result.kind, false);
        },
        'file'
      )
    );
    box.append(actions);
  }
  async function resetAssist() {
    const generation = ++assistGeneration;
    cloudPending = false;
    $('assistStatus').textContent = '';
    shown('actionResult', false);
    shown('speechResult', false);
    cloudCaps = {};
    assistControls();
    const caps = await request(cloudRoute).catch(() => ({}));
    if (generation !== assistGeneration) return;
    cloudCaps = project.render_only ? {} : caps;
    if (!caps.ali && caps.ark) $('cueProvider').value = 'ark';
    assistControls();
  }
  async function savedAssist(task, params, generation) {
    const res = await request(cloudRoute + '/saved?' + new URLSearchParams(params));
    if (generation !== assistGeneration) return true;
    if (!res.cached) return false;
    (task === 'cue' ? showCue : showSpeech)(res);
    return true;
  }
  $('submitCloud').addEventListener('keydown', e => {
    if (e.repeat && ['Enter',' '].includes(e.key)) e.preventDefault();
  });
  function confirmCloud(task, statement) {
    const dialog = $('submitCloud');
    dialog.returnValue = 'cancel';
    $('cloudTitle').textContent = task === 'cue' ? '识别画面动作' : '转写原声字幕';
    $('payloadInfo').textContent = statement;
    $('confirmCloud').textContent = task === 'cue' ? '发送静帧并分析' : '发送原声并转写';
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'approve'), { once: true });
      dialog.showModal();
    });
  }
  async function runAssist(task, readOnly = false) {
    if (!project || busy || cloudPending) return;
    if (!readOnly) stop();
    const generation = assistGeneration;
    const params = cloudParams(task);
    cloudPending = true;
    assistControls();
    $('assistStatus').textContent = '';
    try {
      if ((await savedAssist(task, params, generation)) || readOnly) return;
      const statement =
        task === 'cue'
          ? '将 ' +
            time(params.time) +
            ' 附近约 2 秒内的最多 6 张静帧发送给' +
            providerTitle() +
            '识别动作。不会发送声音。'
          : '将这段视频的原声（约 ' +
            project.duration.toFixed(1) +
            ' 秒）发送给阿里云百炼转写。不会发送画面、配乐或导入的分轨。';
      if (!(await confirmCloud(task, statement)) || generation !== assistGeneration) return;
      $('assistStatus').textContent = task === 'cue' ? '正在识别动作…' : '正在转写原声…';
      const res = await post(cloudRoute, { ...params, approved: true });
      if (generation !== assistGeneration) return;
      (task === 'cue' ? showCue : showSpeech)(res);
      $('assistStatus').textContent = '';
    } catch (err) {
      if (generation === assistGeneration && !readOnly) $('assistStatus').textContent = err.message;
    } finally {
      if (generation === assistGeneration) {
        cloudPending = false;
        assistControls();
      }
    }
  }
  $('cueProvider').onchange = () => {
    shown('actionResult', false);
    assistControls();
    runAssist('cue', true);
  };
  $('readAction').onclick = () => runAssist('cue');
  $('transcribe').onclick = () => runAssist('asr');
  function tab(name) {
    for (const b of document.querySelectorAll('[data-tab]')) {
      const open = b.dataset.tab === name;
      b.classList.toggle('chosen', open);
      pressed(b, open);
      shown(b.dataset.tab, open);
    }
  }
  for (const b of document.querySelectorAll('[data-tab]'))
    b.onclick = () => {
      if (b.dataset.tab !== 'captions' && !captionEditor.guard()) return;
      tab(b.dataset.tab);
      if (b.dataset.tab === 'assist' && !cloudPending) {
        if ($('actionResult').hidden) void runAssist('cue', true);
      }
    };
  for (const b of document.querySelectorAll('[data-mode]'))
    b.onclick = () => {
      if (draft.mode === b.dataset.mode) return;
      edit(() => (draft.mode = b.dataset.mode), true);
      info();
    };
  $('reference').onchange = () => {
    const enabled = $('reference').checked;
    const ref = project.reference_info;
    edit(() => {
      draft.reference = enabled;
      draft.bpm = enabled ? project.analysis.bpm : ref.visual.bpm;
      if (!['import', 'none'].includes(draft.style))
        draft.style = enabled ? ref.timbre?.style || 'warm' : 'warm';
    });
    renderConfig();
  };
  for (const id of ['duck', 'reduced', 'style', 'bpm'])
    $(id).onchange = (e) => {
      const field = e.target;
      if ((id === 'bpm' && !field.checkValidity()) || (id === 'bpm' && !field.value)) {
        field.value = bpmLabel(draft.bpm);
        return notice('请填 30 至 240 之间的速度', true);
      }
      edit(() => {
        draft[id] = id === 'bpm' ? +field.value : id === 'style' ? field.value : field.checked;
        if (id === 'style') {
          if (draft.mode === 'stems' && !stem('drums') && !stem('vocals')) draft.mode = 'off';
          renderSlots();
        }
      }, id === 'reduced');
      info();
    };
  function renderConfig() {
    $('style').querySelector('[value=import]').disabled = !project.tracks.music;
    $('style').value = draft.style;
    $('bpm').value = bpmLabel(draft.bpm);
    $('duck').checked = draft.duck;
    $('duck').disabled = !project.meta.has_audio;
    $('duckLabel').textContent = project.meta.speech?.length
      ? '对白期间压低配乐至 25%'
      : '原声响起时压低配乐';
    $('reduced').checked = draft.reduced;
    controls('levels', { original: '原声', music: '配乐', effects: '音效' }, 1.5);
    controls('motionLevels', { zoom: '底鼓缩放', light: '人声亮度' }, 1);
    populateKinds($('kind'), $('kind').value);
    renderEvents();
    info();
  }

  function selectFile(track) {
    role = track;
    $('audioFile').click();
  }
  function renderSlots() {
    const credit = draft.style === 'import' && project.tracks.music?.credit;
    shown('scoreCredit', !!credit);
    $('scoreCreditText').textContent = credit || '';
    for (const [k, [id, label]] of Object.entries(slots)) {
      const item = project.tracks[k],
        name = document.createElement('span');
      name.textContent = item
        ? (!stem(k) ? '已停用 · ' : '') + item.label + (item.start ? ' · 从 ' + item.start + ' 秒起' : '')
        : k === 'music'
          ? '可换用自己的音乐'
          : '未载入';
      name.title = name.textContent;
      $(id).replaceChildren(label, name);
      if (item)
        $(id).append(
          button('试听', () => audition(item.id)),
          button('移除', () => applyTrack('detach', { role: k }))
        );
      $(id).append(button(item ? '替换' : '导入' + label, () => selectFile(k), 'file'));
    }
  }
  function renderVersions(highlight) {
    const list = $('versions');
    list.replaceChildren();
    shown('exports', project.exports.length > 0);
    project.exports.forEach((item, i) => {
      const row = document.createElement('div');
      row.className = 'row';
      const note = document.createElement('span');
      note.textContent = `版本 ${i + 1} · ${modes[item.config.mode]} · ${new Date(item.created * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
      if (item.config.captions?.rows.length)
        note.textContent += item.config.captions.burn ? ' · 含字幕' : ' · 字幕另附';
      row.append(note);
      for (const [file, label] of Object.entries({
        'film.mp4': '成片 MP4',
        'tracks.zip': '全部分轨 ZIP',
        'original.wav': '原声',
        'music.wav': '配乐',
        'effects.wav': '音效',
        'mix.wav': '混音',
      })) {
        const link = document.createElement('a');
        link.href = base() + '/exports/' + item.id + '/' + file;
        link.textContent = label;
        link.download = `${project.title}-v${i + 1}-${label.split(' ')[0]}.${file.split('.')[1]}`;
        row.append(link);
      }
      row.append(button('恢复此版', () => applyTrack('restore', { export: item.id })));
      list.prepend(row);
      if (item.id === highlight) {
        row.classList.add('current');
        row.scrollIntoView({ block: 'nearest' });
      }
    });
  }
  function loadState(s, fresh = false) {
    project = s;
    draft = clone(s.config);
    active = '';
    if (fresh) {
      shown('scoreChoice', false);
      bypass = false;
      pressed($('bypass'), false);
      $('bypass').textContent = '对比原片';
      movie.src = base() + '/video';
      $('title').textContent = s.title;
      $('title').title = s.title;
      $('length').textContent = time(s.duration);
      $('seek').max = s.duration;
      $('facts').textContent =
        `${s.meta.width} × ${s.meta.height} · ${s.meta.has_audio ? '含原声' : '静音视频'}` +
        (s.meta.speech ? ' · 配乐独立可调' : '');
      shown('empty', false);
      shown('editor', true);
      history.replaceState(null, '', '/soundtrack?id=' + s.id);
      document.title = s.title + ' · 分轨与音效 · 桂花';
      tab('sound');
      void resetAssist();
      for (const key of Object.keys(savedGain)) delete savedGain[key];
    }
    updateAudio();
    captionEditor.load(fresh);
    renderConfig();
    renderSlots();
    renderVersions();
    fit();
    paint();
    draw();
    syncStatus();
    notice('');
  }
  function applyTrack(action, data) {
    return locked(async () => {
      const next = await post(base() + '/' + action, { revision: project.revision, ...data });
      loadState(next);
      if (action === 'restore') notice('已恢复该版本的音轨、动效与时间轴');
      if (action === 'undo') notice('已撤销上一次修改');
      if (action === 'attach' && data.role === 'song')
        notice(next.config.mode === 'stems' ? '已载入音乐与可用分轨' : '已载入音乐，可另行导入鼓轨和人声轨');
    }, '正在更新配乐…');
  }
  $('audioFile').onchange = (ev) => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    if (file.size > 80000000) return notice('音频最大 80 MB', true);
    const track = role;
    locked(async () => {
      const previous = project.samples;
      const next = await request(base() + '/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Track': track,
          'X-File-Name': encodeURIComponent(file.name),
          'X-Start': '0',
          'X-Revision': String(project.revision),
          'X-Osmanthus-Edit': '1',
        },
        body: file,
      });
      loadState(next);
      if (track === 'sample') {
        $('kind').value = Object.keys(project.samples).find((k) => !previous[k]);
        notice('已选中新音效，定位后点「在此添加」');
      }
      if (track === 'music') notice('配乐已替换。请在画面动效里载入对应的分轨。');
    }, '正在读取本地音频…');
  };
  $('uploadFx').title = '上传不超过 8 秒的短音频';
  $('uploadFx').onclick = () => selectFile('sample');
  $('bringSong').onclick = () => {
    const [source, song] = $('song').value.split('/');
    if (song) applyTrack('attach', { role: 'song', source, song, start: +$('offset').value });
  };
  async function songs() {
    const [ref, jobs] = await Promise.all([
      request('/api/refine').catch(() => null),
      request('/api/generation/jobs').catch(() => null),
    ]);
    const opts = [];
    for (const r of ref?.songs || []) opts.push(option('精修 · ' + r.title, 'refine/' + r.id));
    for (const r of jobs?.jobs || [])
      if (r.project_ready || r.download_ready || r.media?.complete)
        opts.push(option('歌曲 · ' + (r.title || '未命名歌曲'), 'project/' + r.id));
    if (linkedSong && !opts.some((o) => o.value === 'project/' + linkedSong))
      opts.push(option('当前视频配乐', 'project/' + linkedSong));
    $('song').replaceChildren(...(opts.length ? opts : [option('暂无可导入的歌曲', '')]));
    $('bringSong').disabled = !opts.length;
    if (linkedSong) {
      $('song').value = 'project/' + linkedSong;
      $('songChoice').open = true;
    }
  }
  $('export').onclick = () =>
    locked(async () => {
      const response = await post(base() + '/export', { revision: project.revision });
      project = response.project;
      captionEditor.paint(movie.currentTime);
      renderVersions(response.export.id);
      notice('导出完成，已保留在本机');
    }, '正在合成视频和四条音轨…');
  async function library() {
    const { projects } = await request('/api/soundtracks');
    $('library').replaceChildren(
      option('最近项目', ''),
      ...projects.map((p) => option(p.title + ' · ' + time(p.duration), p.id))
    );
    $('library').value = project?.id || '';
  }
  async function openMaterial(material) {
    if (!material || material.kind !== 'video') throw Error('请选择有效的视频素材');
    loadState(await post('/api/soundtracks/open', { material }), true);
    await library();
  }
  function importVideo(file) {
    if (!file || busy) return;
    if (!/\.(mov|mp4|webm)$/i.test(file.name) || file.size > 80000000)
      return notice('请选择小于 80 MB 的 MP4、MOV 或 WebM 文件', true);
    locked(async () => {
      const { material } = await request('/mv/api/materials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
        body: file,
      });
      linkedSong = null;
      await openMaterial(material);
      await songs();
    }, '正在读取视频、分析节拍和切镜…');
  }
  $('import').onclick = $('pickFirst').onclick = () => $('videoFile').click();
  $('videoFile').onchange = (ev) => {
    const file = ev.target.files[0];
    ev.target.value = '';
    importVideo(file);
  };
  document.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    document.body.classList.add('over');
  });
  document.addEventListener('dragleave', () => document.body.classList.remove('over'));
  document.addEventListener('drop', (ev) => {
    ev.preventDefault();
    document.body.classList.remove('over');
    const file = ev.dataTransfer.files[0];
    if (project && /\.(srt|lrc|vtt)$/i.test(file?.name)) return captionEditor.importFile(file);
    importVideo(file);
  });
  $('library').onchange = (ev) => {
    const id = ev.target.value;
    if (!id) {
      $('library').value = project?.id || '';
      return;
    }
    locked(async () => {
      linkedSong = null;
      loadState(await request('/api/soundtracks/' + encodeURIComponent(id)), true);
      await songs();
    });
  };
  locked(async () => {
    const query = new URLSearchParams(location.search);
    await library();
    if (query.has('source')) {
      const source = query.get('source');
      const path = '/api/soundtracks/from-export';
      loadState(await post(path, { source }), true);
      if (source.startsWith('score-edit/') && (project.tracks.music?.score_source !== source || draft.style !== 'import')) {
        const [, , , volume, original] = source.split('/');
        $('scoreNote').textContent = `已恢复上次编辑。换用本次配乐（音量 ${volume}% · ${original === '1' ? '保留原声' : '原声静音'}）会保留音效和字幕，可撤销。`;
        shown('scoreChoice', true);
        $('keepScore').onclick = () => shown('scoreChoice', false);
        $('applyScore').onclick = () => locked(async () => {
          loadState(await post(path, { source, revision: project.revision }));
          shown('scoreChoice', false);
          notice('已换用配乐，音效和字幕未变');
        }, '正在载入独立配乐…');
      }
      await library();
    } else if (query.has('material')) {
      const stored = JSON.parse(sessionStorage.getItem('osmanthus-video-scoring-v1') || 'null');
      if (!stored?.material || stored.material.id !== query.get('material'))
        throw Error('请在视频配乐页重新打开这段视频');
      if (stored.job?.state === 'ready') linkedSong = stored.job.id;
      await openMaterial(stored.material);
    } else if (query.get('id')) {
      loadState(await request('/api/soundtracks/' + encodeURIComponent(query.get('id'))), true);
      $('library').value = project.id;
    } else shown('empty', true);
    await songs();
    if (captionsAvailable && project && query.get('panel') === 'captions') {
      tab('captions');
      const t = Number(query.get('at')) || 0;
      if (t >= 0 && t < project.duration) seek(t);
    }
    if (project && query.get('panel') === 'assist') {
      tab('assist');
      const position = Number(query.get('at'));
      if (Number.isFinite(position) && position >= 0 && position < project.duration) seek(position);
      const generation = assistGeneration;
      const task = query.get('task') === 'asr' ? 'asr' : 'cue';
      await savedAssist(task, cloudParams(task), generation).catch(() => {});
    }
  });
})();
