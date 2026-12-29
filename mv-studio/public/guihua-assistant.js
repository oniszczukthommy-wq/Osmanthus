// Optional, local-only assistant shell shared by the music and MV workbenches.
(() => {
  'use strict';
  if (window.OsmanthusBridge || !window.HTMLDialogElement) return;
  const byId = id => document.getElementById(id);
  const one = (selector, root = document) => root.querySelector(selector);
  const studio = () => window.osmanthusStudio;
  const musicId = id => /^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.test(id);
  const roles = { director: '创作总监', producer: '音乐制作人', mv: 'MV 导演', critic: '作品评审' };
  const rangeOK = (a, b, duration) => Number.isFinite(a) && Number.isFinite(b) &&
    a >= 0 && b > a && Number.isFinite(duration) && b <= duration + 0.001;
  const time = n => {
    const parts = Math.round(n * 100);
    const pad = value => String(value).padStart(2, '0');
    return Math.floor(parts / 6000) + ':' + pad(Math.floor(parts / 100) % 60) +
      (parts % 100 ? '.' + pad(parts % 100) : '');
  };
  const span = (a, b) => time(a) + ' – ' + time(b);
  const memory = new WeakMap();
  const workingCopies = new WeakMap();
  const el = (name, text, css) => {
    const node = document.createElement(name);
    if (text != null) node.textContent = text;
    if (css) node.className = css;
    return node;
  };
  function button(label, fn, css) {
    const node = el('button', label, css);
    node.type = 'button';
    node.addEventListener('click', event => { event.stopPropagation(); fn(); });
    return node;
  }

  // Only copy fields used in this view. Do not forward API objects, paths, media URLs or DOM nodes.
  function idea(place, requested) {
    const advanced = place === 'create' && !one('[data-create-advanced]')?.hidden;
    const field = byId(place === 'home' ? 'rs-suno-idea' : advanced ? 'studio-custom-style' : 'studio-simple-prompt');
    const instrumental = place === 'home' && byId('aec') ? byId('aec').classList.contains('instrument') : one('[data-instrumental-toggle]')?.getAttribute('aria-checked') === 'true';
    const section = advanced ? '风格与配器' : '歌曲想法';
    return {
      role: requested || (advanced ? 'producer' : 'director'), field, title: section,
      context: { page: place, field: advanced ? 'style' : 'prompt', instrumental, text: field.value },
      meta: instrumental ? '纯音乐' : '歌曲', excerpt: field.value || '还没有写下想法，可以从下方的提纲开始。'
    };
  }

  function homeLyrics(anchor) {
    const form = byId('aec'), field = byId('lines'), ideaField = byId('rs-suno-idea');
    if (!form || !field || !ideaField) return;
    const view = () => {
      if (!form.isConnected || byId('lines') !== field || byId('rs-suno-idea') !== ideaField ||
          form.classList.contains('instrument') || (studio()?.page && studio().page !== 'home')) return;
      return {
        role: 'director', field, title: '歌词', meta: '歌曲描述',
        excerpt: ideaField.value.trim(),
        context: { page: 'home', field: 'lyrics', idea: ideaField.value, text: field.value }
      };
    };
    if (view()) open(view, anchor || field);
  }

  function song(id) {
    const app = studio();
    const batch = app?.batches.find(b => b.candidates.some(item => item.id === id));
    const item = app?.library.find(s => s.id === id) || batch?.candidates.find(s => s.id === id);
    if (!item) return;
    let pair = batch?.candidates.length === 2 ? [...batch.candidates] : [];
    const slot = v => /^(?:方案|版本)\s*([AB])$/.exec(v.label)?.[1];
    if (pair.length && (pair[0].id === pair[1].id || (pair.some(slot) && (!pair.every(slot) || slot(pair[0]) === slot(pair[1]))))) pair = [];
    if (pair.length && slot(pair[0]) === 'B') pair.reverse();
    const versions = pair.map((v, i) => ({
      version: i ? 'B' : 'A', id: v.id, duration: v.duration_seconds || v.duration || app.library.find(s => s.id === v.id)?.duration || 0, label: v.label
    }));
    const current = versions.find(v => v.id === id);
    const title = app.displaySongTitle(item.title || batch?.title) || '未命名作品';
    const duration = item.duration_seconds || item.duration || 0;
    return {
      role: 'critic', title,
      context: { page: app.page, id, title, duration, version: current?.version, versions,
        style: item.style || batch?.style || '', instrumental: !!(item.instrumental || batch?.instrumental) },
      meta: current ? '同批两版 · 从 ' + current.version + ' 版打开'
        : [duration > 0 && time(duration), item.stage === 'ready' && '已就绪'].filter(Boolean).join(' · '),
      excerpt: item.style || batch?.style || ''
    };
  }

  function sleeve(id, badge) {
    const art = el('span', null, 'gh-sleeve');
    art.setAttribute('aria-hidden', 'true');
    const cover = studio()?.library.find(s => s.id === id)?.cover_url;
    let hash = 0;
    for (const letter of String(id)) hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
    const pos = ['.35%', '50%', '99.65%'];
    art.style.backgroundPosition = pos[hash % 3] + ' ' + pos[Math.floor(hash % 9 / 3)];
    if (cover && /^\/(?!\/)/.test(cover)) {
      const img = el('img');
      img.alt = ''; img.loading = 'lazy'; img.onerror = () => img.remove();
      img.src = cover; art.append(img);
    }
    if (badge) art.append(el('b', badge));
    return art;
  }

  function musicEdit(id) {
    const app = studio();
    return app?.library.find(s => s.id === id)?.music_edit ||
      app?.batches.flatMap(b => b.candidates).find(s => s.id === id)?.music_edit;
  }

  function editSummary(edit) {
    if (!edit) return '';
    const words = edit.kind === 'lyrics' && edit.original_line && edit.replacement_line &&
      edit.original_line + ' → ' + edit.replacement_line;
    return [words, edit.instruction].filter(Boolean).join('\n');
  }

  async function timedLyrics(id) {
    const context = song(id)?.context;
    if (!musicId(id) || !context || context.instrumental) return [];
    try {
      const {job} = await studio().api('/api/lyrics/song/' + id);
      if (job?.stage !== 'ready' || !Array.isArray(job.lines)) return [];
      return job.lines.filter(row => typeof row?.text === 'string' && row.text.trim() &&
        rangeOK(row.start, row.end, context.duration)).sort((a, b) => a.start - b.start);
    } catch { return []; }
  }

  function firstChorus(lines) {
    const chorus = line => /^(?:副歌|chorus)(?:\s*\d+)?$/i.test(line.section?.trim?.());
    const start = lines.findIndex(chorus);
    if (start < 0) return;
    let i = start;
    while (i + 1 < lines.length && chorus(lines[i+1]) && lines[i+1].section_id === lines[start].section_id) i++;
    return [lines[start].start, lines[i].end];
  }

  function selection() {
    const { project, selection: range, listenMode } = window.trackEditorState || {};
    if (!project || project.empty || !range) return;
    const track = project.tracks.find(t => t.id === range.track_id);
    const start = range.start_seconds, end = range.end_seconds;
    if (!track || !rangeOK(start, end, project.duration)) return;
    return {
      role: 'producer', title: project.title, field: byId('prompt'),
      context: { page: 'editor', id: project.id, title: project.title, revision: project.revision,
        track: track.id, trackLabel: track.label, start, end, duration: project.duration, listenMode },
      meta: track.label + ' · ' + span(start, end),
      excerpt: '已选择 ' + (end - start).toFixed(2) + ' 秒。试听使用' +
        (listenMode === 'original' ? '原曲' : '当前混音') + '，填写修改要求不会发送。'
    };
  }

  function shotView(session, shot, index, audio) {
    const lyrics = (shot.lyrics || []).map(l => typeof l === 'string' ? l : l.text).filter(Boolean).join(' / ');
    return {
      role: 'mv', title: shot.name || session.title, audio,
      context: { page: 'storyboard', id: session.id, revision: session.revision,
        title: session.title, shotId: shot.id, shotNumber: index + 1, name: shot.name,
        start: shot.start, end: shot.end, duration: session.source?.duration, description: shot.description, lyrics },
      meta: '镜头 ' + String(index + 1).padStart(2, '0') + ' · ' + span(shot.start, shot.end),
      excerpt: [lyrics && '歌词 · ' + lyrics, shot.description].filter(Boolean).join('\n')
    };
  }

  const drawer = el('dialog');
  drawer.id = 'gh-assistant';
  drawer.setAttribute('aria-labelledby', 'gh-heading');
  document.body.append(drawer);
  let controller, stopListening, playbackId = 0;
  function reset() {
    playbackId++;
    controller?.abort();
    controller = null;
    stopListening?.();
    stopListening = null;
    clips.clear();
    monitor?.close().catch(() => {});
    monitor = null;
  }
  function close() { reset(); drawer.close(); }
  drawer.addEventListener('cancel', event => { event.preventDefault(); close(); });
  drawer.addEventListener('click', event => {
    if (event.target === drawer && event.clientX < drawer.getBoundingClientRect().left) close();
  });
  drawer.addEventListener('keydown', event => event.stopPropagation());
  window.addEventListener('pagehide', close);

  // The regular candidate player posts telemetry and can activate a project.
  // Only audition an already decoded project or an already buffered MV clip.
  function covers(ranges, start, end) {
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= start && ranges.end(i) >= end) return true;
    }
    return false;
  }
  async function listen(view, start, end, status, pause) {
    const id = ++playbackId;
    stopListening?.();
    const { audio, context } = view;
    if (!rangeOK(start, end, context.duration)) return;
    const engine = studio()?.engine;
    try {
      if (audio?.isConnected && covers(audio.buffered, start, end) && covers(audio.seekable, start, end)) {
        const finish = () => { if (audio.currentTime >= end) stopListening?.(); };
        stopListening = () => {
          audio.removeEventListener('timeupdate', finish);
          audio.pause();
          pause.hidden = true;
          stopListening = null;
        };
        audio.addEventListener('timeupdate', finish);
        audio.currentTime = start;
        await audio.play();
      } else if (!audio && engine?.ready() && engine.getProject()?.id === context.id &&
        (context.revision == null || engine.getProject().revision === context.revision)) {
        stopListening = () => {
          if (engine.getProject()?.id === context.id) engine.pause();
          pause.hidden = true;
          stopListening = null;
        };
        await engine.playRange(start, end);
      } else {
        status.textContent = context.page === 'storyboard'
          ? '这段配乐尚未载入，请先在原播放器中打开。'
          : '对应工程的音轨尚未载入。请从原页面试听，或在 Studio 中载入分轨。';
        return;
      }
      if (id !== playbackId) return;
      pause.hidden = false;
      status.textContent = '试听区间 · ' + span(start, end);
    } catch {
      if (id !== playbackId) return;
      stopListening?.();
      status.textContent = '当前无法试听，请检查播放器。';
    }
  }

  // Only /complete reads an existing on-disk MP3. The normal player also has
  // streaming, project activation and telemetry paths that must not run here.
  function localSource(id) {
    if (!['localhost', '127.0.0.1'].includes(location.hostname) || !musicId(id)) return;
    const entry = studio()?.batches.flatMap(b => b.candidates).find(s => s.id === id)
      || studio()?.library.find(s => s.id === id);
    const path = '/api/generation/media/' + id + '/complete';
    const registered = [...document.querySelectorAll('audio[data-candidate]')]
      .filter(audio => audio.dataset.candidate === id);
    const url = location.origin + path;
    if (entry?.media?.complete === path && registered.length === 1 && registered[0].src === url) return url;
  }

  let monitor;
  const clips = new Map();
  // Reuse only decoded audition audio. Opening a review makes no extra media requests.
  const envelopes = new WeakMap();
  function waveform(row, buffer) {
    const wave = row && one('.gh-envelope', row);
    if (!wave || !buffer?.getChannelData || wave.childElementCount) return;
    let peaks = envelopes.get(buffer);
    if (!peaks) {
      const bins = 84;
      peaks = new Float32Array(bins);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = buffer.getChannelData(c);
        for (let i = 0; i < bins; i++) {
          const end = Math.floor((i + 1) * data.length / bins);
          let sum = 0;
          for (let j = Math.floor(i * data.length / bins); j < end; j += 16) sum += data[j] * data[j];
          peaks[i] = Math.max(peaks[i], Math.sqrt(sum));
        }
      }
      envelopes.set(buffer, peaks);
    }
    const max = Math.max(.001, ...peaks);
    const bars = document.createDocumentFragment();
    for (const value of peaks) {
      const bar = el('i');
      bar.style.height = Math.max(4, value * 100 / max) + '%';
      bars.append(bar);
    }
    wave.append(bars);
  }
  const auditionRows = new WeakMap();
  const sessions = new Map(); // Per-tab only. No lyrics, listening notes or audio in persistent storage.
  function remember(map, key, value, limit) {
    map.delete(key);
    map.set(key, value);
    if (map.size > limit) map.delete(map.keys().next().value);
  }
  function mainPlaying() {
    return window.osmanthusPlaybackState?.playing || window.osmanthusPlaybackState?.busy ||
      window.trackEditorState?.isPlaying || [...document.querySelectorAll('audio,video')].some(a => !a.paused);
  }
  async function audition(view, start, end, status, pause, live, follow) {
    const c = view.context, url = localSource(c.id);
    stopListening?.();
    const inStudio = !c.versions.length && studio()?.engine?.ready() && studio().engine.getProject()?.id === c.id;
    if (url || inStudio) studio()?.pausePlayback?.();
    if (!url) {
      if (!mainPlaying() && inStudio) {
        return listen(view, start, end, status, pause);
      }
      status.textContent = '该版本的音频尚未就绪。';
      return;
    }
    if (mainPlaying()) {
      status.textContent = '其他音频仍在播放，请暂停后再试。';
      return;
    }
    const token = ++playbackId;
    const cancel = new AbortController();
    const row = follow ? null : [...drawer.querySelectorAll('.gh-take')].find(node => node.dataset.songId === c.id);
    const label = row?.querySelector('strong')?.textContent || (c.version ? c.version + ' 版' : '歌曲');
    const feedback = auditionRows.get(row);
    let source, timer, tick, position = () => start;
    const stop = stopListening = (ended = false) => {
      cancel.abort();
      clearTimeout(timer);
      clearInterval(tick);
      feedback?.(ended ? 'ended' : 'paused', position());
      follow?.(null);
      if (source) {
        source.onended = null;
        try { source.stop(); } catch { /* Not started. */ }
        source.disconnect();
      }
      pause.hidden = true;
      if (stopListening === stop) stopListening = null;
    };
    feedback?.('loading', start);
    status.textContent = '载入' + label + '…';
    // A row already has an inline pause button. Keep the shared stop for other sources.
    pause.hidden = !!feedback;
    timer = setTimeout(() => {
      stop();
      status.textContent = '本机音频读取超时，请重试。';
    }, 20000);
    try {
      const ctx = monitor ||= new AudioContext();
      await ctx.resume();
      if (cancel.signal.aborted) return;
      let buffer = clips.get(url);
      if (!buffer) {
        const response = await fetch(url, { mode: 'same-origin', credentials: 'omit', redirect: 'error',
          referrerPolicy: 'no-referrer', signal: cancel.signal });
        if (!response.ok || response.url !== url || response.headers.get('content-type') !== 'audio/mpeg') throw Error();
        buffer = await ctx.decodeAudioData(await response.arrayBuffer());
        if (cancel.signal.aborted || token !== playbackId) return;
      }
      if (cancel.signal.aborted || token !== playbackId) return;
      if (!live() || mainPlaying() || localSource(c.id) !== url || Math.abs(buffer.duration - c.duration) > 1 || start >= buffer.duration ||
          !rangeOK(start, end, c.duration)) throw Error();
      // Keep at most an A/B pair. Long tracks are released when their source stops.
      if (buffer.length * buffer.numberOfChannels * 4 <= 64 * 1024 * 1024) remember(clips, url, buffer, 2);
      clearTimeout(timer);
      waveform(row, buffer);
      const gain = ctx.createGain();
      gain.gain.value = studio()?.engine?.transport.state().volume ?? 1;
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gain).connect(ctx.destination);
      source.onended = () => {
        if (stopListening !== stop) return;
        stop(true);
        status.textContent = label + '试听结束。';
      };
      const began = ctx.currentTime;
      const limit = Math.min(end, buffer.duration);
      source.start(0, start, limit - start);
      position = () => Math.min(limit, start + ctx.currentTime - began);
      feedback?.('playing', start);
      follow?.(start);
      if (!follow) status.textContent = '正在听 ' + label;
      tick = setInterval(() => {
        if (mainPlaying() || !live() || localSource(c.id) !== url) {
          stop();
          status.textContent = '播放或作品信息已变化，已停止试听。';
          return;
        }
        follow?.(position());
        feedback?.('playing', position());
      }, 120);
    } catch {
      if (cancel.signal.aborted || token !== playbackId) return;
      stop();
      status.textContent = label + '成品读取失败或信息已变更，已停止试听。';
    }
  }

  // The two edits may have different arrangements. Keep separate timestamps
  // and do not infer verse/chorus correspondence from absolute time.
  function reviewPanel(c, play, jump, stable, invalidate, status) {
    const edit = musicEdit(c.id);
    const original = edit?.source_id && edit.source_id !== c.id && song(edit.source_id)?.context;
    const rows = original ? [{...original, take:'source'}, {...c, take:'revision'}] :
      c.versions.length ? c.versions : [c];
    const check = edit?.transcript_check;
    const editedRanges = original && rows.map((v,i) => {
      const cue = i && check?.text ? check : edit;
      return [Math.max(0, cue.start - 2), Math.min(v.duration, cue.end + 2)];
    });
    const comparable = editedRanges && editedRanges.every((r, i) => rangeOK(...r, rows[i].duration));
    const modes = { single: '完整单曲', short: '15 秒短片', part: '选中段落' };
    const panel = el('div', null, 'gh-review');
    const tabs = el('div', null, 'gh-goals');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', '评审目标');
    const lines = el('div');
    const insights = el('div', null, 'gh-insights');
    panel.append(tabs, insights, lines);
    const selected = selection()?.context;
    const starts = rows.map(v => selected?.id === v.id && selected.end <= v.duration ? selected.start : 0);
    // Different entry points for the same pair share settings, but a new pair
    // never inherits a destination, timestamp or note from an earlier project.
    const key = JSON.stringify(rows.map(v => [v.id, v.version, v.duration]));
    const session = sessions.get(key) || {
      chosen: rows.length === 1 ? 0 : -1, goal: comparable ? 'part' : 'single', notes: new Map(), cursors: new Map()
    };
    remember(sessions, key, session, 24);
    const ranges = session.ranges ||= {
      single: rows.map(v => [0, v.duration]),
      short: rows.map((v, i) => {
        const start = Math.min(Math.max(v.duration - 15, 0), starts[i]);
        return [start, start + 15];
      }),
      part: comparable ? editedRanges.map(r => [...r]) : rows.map((v, i) => [starts[i], selected?.id === v.id && selected.end <= v.duration
        ? selected.end : Math.min(10, v.duration)])
    };
    if (selected && !original) {
      const i = rows.findIndex(v => v.id === selected.id && selected.end <= v.duration);
      if (i >= 0) {
        const clip = [selected.start, selected.end];
        const ref = JSON.stringify([selected.id, selected.revision, selected.track, ...clip]);
        if (ref !== session.selection) {
          ranges.part[i] = clip;
          session.selection = ref;
        }
      }
    }
    let goal = session.goal;
    const valid = i => rangeOK(...ranges[goal][i], rows[i].duration);
    const title = v => v.take === 'source' ? '原版' : v.take === 'revision' ? '修订版' : v.version ? v.version + ' 版' : '歌曲';
    const scopeKey = i => JSON.stringify([rows[i].id, goal, ...ranges[goal][i]]);
    const handoff = typeof window.OsmanthusEnsemble?.receive === 'function';
    let syncHandoff = () => {};
    if (handoff) {
      // Audition, opening a song and choosing a destination are independent.
      let chosen = session.chosen;
      const titles = rows.map(v => song(v.id)?.title);
      const heading = one('.gh-critic-title', drawer);
      const group = el('section', null, 'gh-handoff');
      const versions = el('div', null, 'gh-handoff-versions');
      const scope = el('output', null, 'gh-handoff-scope');
      const note = el('input', null, 'gh-handoff-note');
      note.type = 'text';
      note.maxLength = 500;
      note.placeholder = '写下你的听感…';
      note.setAttribute('aria-label', '听感');
      note.addEventListener('input', () => {
        if (chosen < 0 || !valid(chosen)) return;
        if (note.value) remember(session.notes, scopeKey(chosen), note.value, 64);
        else session.notes.delete(scopeKey(chosen));
      });
      const buttons = el('div', null, 'gh-handoff-actions');
      if (rows.length > 1) {
        versions.setAttribute('role', 'group');
        versions.setAttribute('aria-label', '用哪一版？');
        versions.append(el('strong', '用哪一版？'));
        rows.forEach((v, i) => {
          const option = button(title(v), () => {
            if (i === chosen) return;
            session.chosen = chosen = i;
            syncHandoff();
          });
          option.dataset.version = v.take || v.version;
          versions.append(option);
        });
        group.append(versions);
      }
      const send = role => {
        if (chosen < 0 || !valid(chosen) || !stable() || !group.isConnected || !drawer.open) return;
        const target = rows[chosen], current = song(target.id)?.context;
        const [start, end] = ranges[goal][chosen];
        if (!current || current.version !== target.version || current.title !== titles[chosen] ||
            (current.duration && current.duration !== target.duration) ||
            typeof window.OsmanthusEnsemble?.receive !== 'function') {
          status.textContent = '作品已变更，请重新选择。';
          return;
        }
        const payload = {role, id: target.id, version: target.version || '', title: current.title,
          start, end, goal, note: note.value.trim(), duration: target.duration};
        if (original) payload.reviewId = c.id;
        if (target.take === 'revision' && role === 'mv') payload.edit = editSummary(edit);
        close();
        window.OsmanthusEnsemble.receive(payload);
      };
      for (const [role, label] of [['producer', '交给制作人'], ['mv', '交给 MV 导演']]) {
        const action = button(label, () => send(role));
        action.dataset.handoff = role;
        action.prepend(glyph(role));
        buttons.append(action);
      }
      group.append(scope, note, buttons);
      panel.append(group);
      syncHandoff = () => {
        const ready = chosen >= 0 && valid(chosen);
        if (heading) heading.textContent = titles[chosen] || c.title;
        versions.querySelectorAll('button').forEach((option, i) => option.setAttribute('aria-pressed', String(i === chosen)));
        scope.hidden = !ready;
        scope.textContent = ready ? title(rows[chosen]) + ' · ' + span(...ranges[goal][chosen]) : '';
        note.disabled = !ready;
        note.placeholder = chosen < 0 ? original ? '先选原版或修订版' : '请先选 A 版或 B 版' : ready ? '写下你的听感…' : '请检查时间范围';
        note.value = ready ? session.notes.get(scopeKey(chosen)) || '' : '';
        for (const action of buttons.children) {
          action.disabled = !ready;
          action.title = ready ? scope.textContent : note.placeholder;
        }
      };
    }
    // Measure the exact excerpt being compared. Results expire on every trim or mode change.
    const levels = el('output', null, 'gh-measure');
    const measureKey = () => JSON.stringify(rows.map((_,i) => scopeKey(i)));
    const meter = button('测电平', async () => {
      const key = measureKey();
      meter.disabled = true;
      try {
        const result = [];
        for (const [i,v] of rows.entries()) {
          if (!panel.isConnected || key !== measureKey()) return;
          result.push(await studio().api('/api/music/measure',
            {source_id:v.id, start:ranges[goal][i][0], end:ranges[goal][i][1]}));
        }
        if (key !== measureKey() || !panel.isConnected) return;
        levels.textContent = result.map((r,i) => title(rows[i]) + '  ·  RMS ' + r.rms_dbfs +
          '  /  峰值 ' + r.peak_dbfs + ' dBFS').join('\n');
      } catch {
        if (key === measureKey()) levels.textContent = '当前片段暂时无法测量';
      } finally { meter.disabled = false; }
    });
    meter.title = '在本机测量片段平均电平与采样峰值';
    insights.append(meter);
    lines.after(levels);
    function resetLevels() {
      levels.textContent = '';
      meter.hidden = goal === 'single' || !rows.every((v,i) => valid(i) && localSource(v.id)
        && ranges[goal][i][1] - ranges[goal][i][0] <= 60);
    }
    function draw() {
      resetLevels();
      lines.replaceChildren();
      for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.mode === goal));
      rows.forEach((v, i) => {
        const row = el('div', null, 'gh-take');
        row.dataset.take = v.take || v.version || 'song';
        row.dataset.songId = v.id;
        const name = el('strong', title(v));
        const detail = button('详情', () => { if (stable()) jump(v.id); }, 'gh-link');
        detail.prepend(glyph('open'));
        detail.setAttribute('aria-label', '查看 ' + title(v));
        const range = ranges[goal][i];
        const length = el('span', '', 'gh-length');
        let place = scopeKey(i), seek;
        const cursor = () => session.cursors.get(place) ?? range[0];
        const move = t => {
          if (Number.isFinite(t) && t >= range[0] && t < range[1]) remember(session.cursors, place, t, 24);
          else session.cursors.delete(place);
          const at = cursor();
          if (seek) {
            seek.value = at;
            seek.parentNode?.style.setProperty('--position', 100 * Number(seek.value) / (Number(seek.max) || 1) + '%');
            seek.setAttribute('aria-valuetext', time(at));
          }
          const progress = at > range[0] || row.classList.contains('is-listening')
            ? time(Math.floor(at)) + ' / ' + time(Math.floor(range[1]))
            : v.duration ? time(v.duration) : '时长未知';
          if (length.textContent !== progress) length.textContent = progress;
        };
        const listen = button('试听', () => {
          if (row.classList.contains('is-listening')) {
            stopListening?.();
            status.textContent = '已暂停 ' + title(v);
            return;
          }
          if (valid(i) && stable()) {
            const target = song(v.id);
            if (target) play(target, cursor(), range[1]);
          }
        }, 'gh-listen');
        listen.prepend(glyph('play'));
        listen.setAttribute('aria-label', '试听 ' + title(v));
        listen.disabled = !valid(i);
        auditionRows.set(row, (state, at) => {
          const active = state === 'playing' || state === 'loading';
          row.classList.toggle('is-listening', active);
          const label = state === 'loading' ? '取消' : active ? '暂停' : '试听';
          if (listen.textContent !== label) {
            listen.textContent = label;
            listen.prepend(glyph(state === 'loading' ? 'dismiss' : active ? 'pause' : 'play'));
            listen.setAttribute('aria-label', label + ' ' + title(v));
          }
          move(state === 'ended' ? null : at);
        });
        row.append(sleeve(v.id), name, length, detail, listen);
        if (goal === 'single' && v.duration > 0) {
          seek = el('input', null, 'gh-seek');
          seek.type = 'range'; seek.min = 0; seek.max = Math.max(0, v.duration - 0.1);
          seek.step = '0.01'; seek.value = 0;
          seek.setAttribute('aria-label', title(v) + '试听位置');
          seek.setAttribute('aria-valuetext', time(0));
          seek.addEventListener('input', () => {
            const at = seek.valueAsNumber;
            stopListening?.();
            status.textContent = '';
            move(at);
          });
          seek.addEventListener('change', () => {
            const target = song(v.id);
            if (target && stable()) play(target, seek.valueAsNumber, v.duration);
          });
          const scrub = el('div', null, 'gh-scrub');
          const envelope = el('div', null, 'gh-envelope');
          envelope.setAttribute('aria-hidden', 'true');
          scrub.append(envelope, seek); row.append(scrub);
          waveform(row, clips.get(localSource(v.id)));
        }
        if (goal !== 'single') {
          const fields = el('div', null, 'gh-trim');
          const label = el('span');
          const update = () => {
            label.textContent = valid(i) ? span(...range) : '请检查范围';
            listen.disabled = !valid(i);
          };
          for (const index of goal === 'short' ? [0] : [0, 1]) {
            const input = el('input');
            input.type = 'number'; input.step = 'any'; input.min = 0;
            input.max = goal === 'short' ? Math.max(0, v.duration - 15) : v.duration;
            input.value = Number.isFinite(range[index]) ? range[index] : '';
            input.setAttribute('aria-label', title(v) + (index ? '结束秒数' : '起始秒数'));
            input.addEventListener('input', () => {
              stopListening?.();
              range[index] = input.valueAsNumber;
              if (goal === 'short') range[1] = range[0] + 15;
              place = scopeKey(i);
              move(cursor());
              update(); resetLevels(); invalidate(); syncHandoff();
            });
            fields.append(el('small', index ? '至' : '从'), input);
          }
          fields.append(el('small', '秒'), label); row.append(fields); update();
        }
        move(cursor());
        lines.append(row);
      });
      syncHandoff();
    }
    for (const [key, label] of Object.entries(modes)) {
      const tab = button(label, () => {
        if (goal === key) return;
        session.goal = goal = key; draw(); invalidate();
      });
      tab.dataset.mode = key;
      tab.disabled = key !== 'single' && rows.some(v => !v.duration || (key === 'short' && v.duration < 15));
      tabs.append(tab);
    }
    const shortcut = (label, clips) => {
      const jump = button(label, () => {
        if (!stable()) return;
        session.goal = goal = 'part';
        ranges.part = clips.map(clip => [...clip]);
        rows.forEach((_, i) => session.cursors.delete(scopeKey(i)));
        draw(); invalidate();
      });
      insights.append(jump);
    };
    const difference = (a, b, later, earlier) => {
      const delta = Math.round((b - a) * 100) / 100;
      if (delta) insights.append(el('span', title(rows[1]) + (delta > 0 ? later : earlier) + Math.abs(delta) + ' 秒'));
    };
    if (comparable) {
      shortcut('定位修改段', editedRanges);
      const summary = el('span', editSummary(edit), 'gh-edit-summary');
      if (check && check.status !== 'match') {
        const note = check.text ? '回传歌词为“' + check.text + '”，请核听' : '未返回对应歌词，请核听';
        insights.append(el('span', note, 'gh-transcript-check'));
      }
      summary.title = summary.textContent;
      insights.append(summary);
    }
    if (rows.length === 2 && rows.every(v => v.duration > 0)) difference(rows[0].duration, rows[1].duration, '长 ', '短 ');
    const timings = [];
    if (!original) Promise.all(rows.map(v => timedLyrics(v.id))).then(results => {
      if (!panel.isConnected || !drawer.open || !results.every(lines => lines.length)) return;
      const choruses = results.map(firstChorus);
      results.forEach((lines, i) => timings.push({first_line_start:lines[0].start, first_chorus:choruses[i]}));
      const hasChorus = choruses.every(Boolean);
      const clips = hasChorus ? choruses : results.map(([line]) => [line.start, line.end]);
      const label = hasChorus ? '首段副歌' : '首句歌词';
      shortcut(rows.length === 2 ? '对听' + label : label + '　' + time(clips[0][0]), clips);
      if (rows.length === 2) difference(clips[0][0], clips[1][0], label + '晚 ', label + '早 ');
    });
    draw();
    return {
      panel, handoff, get goal() { return goal; },
      read() {
        if (goal !== 'single' && rows.some((v, i) => !valid(i))) {
          status.textContent = '开始时间必须早于结束时间，且在歌曲时长范围内。';
          return;
        }
        const rangesById = rows.map((v, i) => ({
          id: v.id, version: v.version, label: title(v), duration: v.duration, ...timings[i],
          start: ranges[goal][i][0], end: ranges[goal][i][1]
        }));
        return {goal, ranges: rangesById, label: modes[goal], audio_attached:false};
      }
    };
  }

  function open(getView, anchor, fallback) {
    const view = getView();
    const lyrics = view?.context.field === 'lyrics';
    const connected = typeof window.OsmanthusProvider?.request === 'function';
    const body = panel(lyrics ? '歌词构思' : roles[view?.role || fallback] || '创作搭档', view?.role || fallback);
    if (!view) {
      body.append(el('p', fallback === 'producer'
        ? '先在轨道波形上拖选一段，再点音乐制作人试听和准备修改。'
        : '作品尚未载入，请稍后再试。'));
      return;
    }
    const { role, context: c, field } = view;
    const home = c.page === 'home';
    const card = el('section', null, 'gh-card');
    if (role === 'critic') {
      body.append(el('h3', view.title, 'gh-critic-title'));
    } else if (!home || (lyrics && view.excerpt) || (c.field === 'plan' && c.text)) {
      if (home && role !== 'critic') card.append(el('h3', view.meta));
      else card.append(el('small', view.meta || '当前作品'), el('h3', view.title));
      card.append(el('p', view.excerpt));
      body.append(card);
    }
    const status = el('p', '', 'gh-status');
    status.setAttribute('role', 'status');
    const quick = el('div', null, 'gh-actions');
    const planningOnly = c.field === 'plan';
    const composer = !!field && (c.page === 'create' || (home && c.field === 'prompt'));
    if (composer) {
      card.hidden = true;
      body.classList.add('gh-composer');
    }
    if (home && card.isConnected) quick.style.marginTop = '12px';
    body.append(quick, status);
    if (planningOnly && root && role === 'mv') {
      quick.append(button('选择作品做 MV', () => pickSong('mv')));
    }
    if (planningOnly && role === 'producer') {
      quick.append(button('去作品库选歌', () => { close(); one('[data-studio-nav="library"]', root).click(); }));
    }
    const stable = () => {
      const latest = getView()?.context;
      // Library polling may replace a row without changing the selected work.
      const sameRow = !anchor?.isConnected && role === 'critic' && ['library', 'create'].includes(c.page)
        && [...document.querySelectorAll('[data-song-row],[data-candidate-card]')]
          .some(row => (row.dataset.songRow || row.dataset.candidateCard) === c.id);
      if ((anchor?.isConnected || sameRow) && latest && JSON.stringify(latest) === JSON.stringify(c)) return true;
      status.textContent = '页面内容已变化，请关闭侧栏并重新打开。';
      return false;
    };
    const add = (title, fn) => quick.append(button(title, () => { if (stable()) fn(); }));
    const play = (v, a, b) => {
      // An explicit listen takes priority over style previews and queued auto-play.
      root?.dispatchEvent(new Event('osmanthus:manual-playback'));
      if (role === 'critic') return audition(v, a, b, status, pause, stable);
      if (c.page === 'editor') studio()?.pausePlayback?.();
      return listen(v, a, b, status, pause);
    };
    const jump = id => { close(); studio()?.openDetails(id); };
    const pause = button('停止试听', () => {
      stopListening?.();
      status.textContent = '已停止试听。';
    });
    let review;
    if (role === 'critic') {
      review = reviewPanel(c, play, jump, stable, () => {
        stopListening?.();
        controller?.abort();
        controller = null;
        if (connected) request.textContent = '问桂花';
        reply.replaceChildren();
        notice.textContent = status.textContent = '';
        fillPrompts();
      }, status);
      quick.before(review.panel);
    }
    if (!planningOnly && (role === 'producer' && c.page === 'editor' || role === 'mv')) {
      add(role === 'mv' ? '试听对应音乐' : '试听选区', () => play(view, c.start, c.end));
      if (c.page === 'editor') add('连同前后 2 秒', () => play(view, Math.max(0, c.start - 2), Math.min(c.duration, c.end + 2)));
    }
    if (role === 'mv' && !planningOnly) add('定位分镜', () => {
      close();
      anchor.closest('article')?.scrollIntoView({block: 'center'});
    });

    if (!planningOnly && (role === 'critic' || role === 'mv' || c.page === 'editor')) {
      pause.hidden = true;
      quick.append(pause);
    }
    if (field) {
      const scopeKey = JSON.stringify(lyrics ? [c.field, c.idea] : [c.id, c.revision, c.track, c.start, c.end]);
      const label = c.page === 'editor' ? '修改要求' : view.title;
      const draft = el('textarea');
      draft.rows = lyrics ? 9 : 4;
      draft.maxLength = field.maxLength > 0 ? field.maxLength : 2000;
      draft.setAttribute('aria-label', label + '草稿');
      draft.placeholder = lyrics ? '写下歌词…' : c.page === 'editor' ? '写下修改要求…' :
        c.field === 'style' ? '曲风、速度和想听到的乐器…' : '写下歌曲想法…';
      let original = field.value;
      const entry=JSON.stringify([role,scopeKey,c.instrumental]);
      let copies=workingCopies.get(field);
      if(!copies){copies=new Map();workingCopies.set(field,copies)}
      const cached=copies.get(entry);
      draft.value = cached?.original===original ? cached.value : original;
      const keepCopy=()=>{
        if(draft.value===original)copies.delete(entry);
        else remember(copies,entry,{original,value:draft.value},8);
      };
      draft.addEventListener('input',keepCopy);
      const sync = text => {
        if (!stable() || field.value !== original || field.disabled || field.readOnly) {
          status.textContent = '原输入框有变化，本次未覆盖。';
          return false;
        }
        field.value = original = text;
        if ('text' in c) {
          c.text = text;
          if (!home) one('p', card).textContent = text || '还没有写下想法，可以从下方的提纲开始。';
        }
        field.dispatchEvent(new Event('input', { bubbles: true }));
        draft.value = text;
        copies.delete(entry);
        return true;
      };
      const controls = el('div', null, 'gh-actions');
      const undo = button('撤回填入', () => {
        const last = memory.get(field);
        if (!last || last.after !== original || last.scopeKey !== scopeKey) return;
        const edits = draft.value;
        if (sync(last.before)) {
          draft.value = edits;
          keepCopy();
          memory.delete(field);
          undo.disabled = true;
          status.textContent = home ? '' : '已撤回';
        }
      });
      const previous = memory.get(field);
      undo.disabled = !previous || previous.after !== original || previous.scopeKey !== scopeKey;
      controls.append(button('填入' + label, () => {
        if (!draft.value.trim() || draft.value === original || draft.value.length > draft.maxLength) {
          status.textContent = '请先编辑草稿。'; return;
        }
        const before = original;
        if (sync(draft.value)) {
          memory.set(field, { before, after: original, scopeKey });
          undo.disabled = false;
          status.textContent = home ? '' : '已填入'+label;
        }
      }, 'gh-apply'), undo);
      if (role === 'producer' && c.page === 'editor' && window.OsmanthusEnsemble &&
          window.OsmanthusBridge.canRevise(c.id)) {
        controls.append(button('改原曲选区', () => {
          if (!stable()) return;
          const songInfo = song(c.id)?.context;
          if (!songInfo || !rangeOK(c.start, c.end, songInfo.duration)) {
            status.textContent = '选区超出原曲范围。'; return;
          }
          if (draft.value.trim().length > 2000) {
            status.textContent = '修改要求最多 2000 字。'; return;
          }
          const {id, title, version, duration} = songInfo;
          close();
          window.OsmanthusEnsemble.receive({role, id, title, version:version||'', duration,
            start:c.start, end:c.end, goal:'editor', note:draft.value.trim()}, null);
        }));
      }
      const template = lyrics ? '[主歌]\n\n[副歌]\n\n[主歌]\n\n[副歌]\n\n[桥段]\n\n[副歌]\n' : c.page === 'editor'
        ? '在 ' + span(c.start, c.end) + ' 的' + c.trackLabel + '上，'
        : role === 'producer' || c.field === 'style' ? '风格：\n节奏：\n配器：' : '主题：\n情绪：\n风格与配器：';
      add(lyrics ? '插入歌词结构' : c.page === 'editor' ? '引用选区' : '插入提纲', () => {
        const a = draft.selectionStart, b = draft.selectionEnd;
        const block = (a && draft.value[a - 1] !== '\n' ? '\n' : '') + template;
        if (draft.value.length - (b - a) + block.length > draft.maxLength) {
          status.textContent = '超过输入框字数上限，请先精简。';
          return;
        }
        draft.setRangeText(block, a, b, 'end');
        keepCopy();
        if (lyrics) {
          const start = a + block.indexOf('[主歌]') + '[主歌]\n'.length;
          draft.setSelectionRange(start, start);
        }
        if (home) status.textContent = '';
        draft.focus();
      });
      if (home && !composer) {
        draft.style.marginTop = '12px';
        body.append(draft, controls, status);
      } else if (composer) {
        const head=el('div',null,'gh-draft-head');
        head.append(el('h3',label),quick);
        draft.rows=6;
        controls.classList.add('gh-draft-actions');
        body.append(head,draft,controls,status);
      } else body.append(el('h4', label + '草稿'), draft, controls);
      // Lyric drafts stay local even when a provider is available for other roles.
      if (lyrics) {
        draft.focus({preventScroll: true});
        return;
      }
      view.preview = text => { draft.value = text; keepCopy(); draft.focus(); };
    }

    const msg = el('textarea');
    msg.rows = 2;
    msg.placeholder = '写下问题…';
    msg.setAttribute('aria-label', '给桂花的问题');
    msg.maxLength = 2000;
    const reply = el('section', null, 'gh-reply');
    reply.setAttribute('aria-live', 'polite');
    const prompts = el('div', null, 'gh-actions gh-prompts');
    const notice = el('p', '', 'gh-status');
    notice.setAttribute('role', 'status');
    const questions = {
      single: c.versions?.length || (role === 'critic' && musicEdit(c.id))
        ? ['对听两版时重点听什么？', '怎么比较两版的结构？']
        : ['怎么判断副歌是否有记忆点？', '试听时怎么判断人声和伴奏的平衡？'],
      short: ['这 15 秒应该重点听什么？', '剪短片的切入和收尾怎么调？'],
      part: ['怎么听出衔接是否自然？', '这段配器可以怎么改？'],
      producer: ['调整哪一处能让层次更清晰？', '怎样保留原来的情绪？'],
      director: ['怎样让创作想法更具体？', '能给两个不同的编曲方向吗？'],
      mv: c.page === 'mv' && view.title?.includes('· 镜头') ? ['这一镜适合怎么运镜？', '怎样接到下一镜？'] :
        planningOnly ? ['第一句主歌适合什么画面？', '如何安排副歌的镜头节奏？'] : ['镜头动作如何呼应这句歌词？', '怎样让转场更自然？']
    };
    const questionsByGoal = new Map();
    let lastGoal;
    function fillPrompts() {
      const current = review?.goal || role;
      if (lastGoal && lastGoal !== current) {
        questionsByGoal.set(lastGoal, msg.value);
        msg.value = questionsByGoal.get(current) || '';
      }
      lastGoal = current;
      const options = questions[current];
      prompts.replaceChildren(...options.map(text => button(text.split('？')[0] + '？', () => {
        const before = msg.value.trim();
        if (!before || options.includes(before)) msg.value = text;
        else if (before.length + text.length + 1 <= msg.maxLength) msg.value = before + '\n' + text;
        msg.focus();
      })));
    }
    fillPrompts();
    const actions = el('div', null, 'gh-actions');
    const copy = button('复制问题', async () => {
      if (!stable()) return;
      if (!msg.value.trim()) { msg.focus(); notice.textContent = '先填写问题或点一个快捷问题。'; return; }
      const scope = review?.read();
      if (review && !scope) return;
      const fields = [view.title, scope?.label || view.meta];
      if (scope && scope.goal !== 'single') {
        for (const range of scope.ranges) fields.push(range.label + ' ' + span(range.start, range.end));
      }
      const text = fields.filter(Boolean).join(' · ') + '\n' + msg.value.trim();
      try {
        await navigator.clipboard.writeText(text);
        notice.textContent = home ? '已复制' : '问题和当前范围已复制。';
      } catch {
        msg.focus(); msg.select();
        notice.textContent = '未取得剪贴板权限，已选中问题，可手动复制。';
      }
    });
    const hint = el('p', connected ? '只提供当前页面的文字信息与时间范围，不附带音频。'
      : role === 'critic' ? '未接入评审模型。可先试听、准备问题或复制，不会生成评语。'
        : '未接入模型，可在本机预备问题。', 'gh-hint');
    actions.append(copy);
    if ((review?.handoff || composer) && !connected) {
      const questions = el('details', null, 'gh-question-draft');
      const summary = el('summary', '问题草稿');
      summary.prepend(glyph('notes'));
      summary.append(glyph('next'));
      questions.append(summary, prompts, msg, actions, notice);
      body.append(questions);
    } else {
      body.append(el('h4', home && !connected ? '问题草稿' : '问桂花'), prompts, msg, actions, notice);
    }
    if (connected || (!home && !review?.handoff && !composer)) body.append(hint);
    body.append(reply);
    if (!connected) return;
    const request = button('问桂花', async () => {
      if (controller) {
        controller.abort();
        controller = null;
        request.textContent = '问桂花';
        reply.textContent = '已取消。';
        return;
      }
      if (!stable() || !msg.value.trim()) return;
      const scope = review?.read();
      if (review && !scope) return;
      const active = controller = new AbortController();
      request.textContent = '停止';
      reply.textContent = '正在处理…';
      const intent = { director: 'brief', producer: c.page === 'editor' ? 'selection' : 'style', critic: review?.goal, mv: planningOnly ? 'plan' : 'shot' }[role];
      try {
        const result = await window.OsmanthusProvider.request({
          role, intent, context: structuredClone({ ...c, ...scope }), message: msg.value.trim()
        }, { signal: active.signal });
        if (active.signal.aborted) return;
        if (!stable()) { reply.replaceChildren(); return; }
        if (!result || typeof result.summary !== 'string' || !result.summary.trim()) throw Error();
        reply.replaceChildren(el('p', result.summary));
        const evidence = Array.isArray(result.evidence) ? result.evidence.slice(0, 16) : [];
        for (const e of evidence) {
          if (!e || typeof e.label !== 'string' || (c.versions?.length && !['A','B'].includes(e.version))) continue;
          const source = e.version ? c.versions?.find(v => v.version === e.version) : c;
          if (!source || !rangeOK(e.start, e.end, source.duration)) continue;
          const prefix = e.version ? e.version + ' 版 · ' : '';
          reply.append(button(prefix + span(e.start, e.end) + ' · ' + e.label, () => {
            if (!stable()) return;
            const target = source.id === c.id ? view : song(source.id);
            if (target) play(target, e.start, e.end);
          }));
        }
        const p = result.proposal;
        if (p) {
          const text = p.changes?.text;
          if (view.preview && (p.kind === 'draft' || (role === 'director' && p.kind === 'idea')) && typeof text === 'string' && text.trim() &&
              text.length <= (field.maxLength > 0 ? field.maxLength : 2000)) {
            reply.append(button('载入建议到草稿', () => { if (stable()) view.preview(text); }));
          } else {
            reply.append(el('small', '此建议无法直接填入，请手动核对。'));
          }
        }
      } catch {
        if (!active.signal.aborted) reply.textContent = '暂未取得有效回复，可以重试。';
      } finally {
        if (controller === active) { controller = null; request.textContent = '问桂花'; }
      }
    }, 'gh-apply');
    actions.prepend(request);
  }

  // A single set of roles powers both the home shortcuts and the workspace switcher.
  const jobs = {
    director: '构思主题与歌词',
    producer: '编曲与局部改歌',
    critic: '对听并挑选版本',
    mv: '规划画面与分镜'
  };
  const glyphs = {
    director: 'm14 5 5 5M4 20l4.5-1L21 6.5a2 2 0 0 0 0-2.8l-.7-.7a2 2 0 0 0-2.8 0L5 15.5 4 20ZM12 20h9M6 4v5M3.5 6.5h5',
    producer: 'M3 10v4M7.5 5v14M12 2v20M16.5 7v10M21 10v4',
    critic: 'M3 15v-3a9 9 0 0 1 18 0v3M3 13h4v8H5a2 2 0 0 1-2-2v-6ZM21 13h-4v8h2a2 2 0 0 0 2-2v-6ZM9 12l2 2 4-4',
    mv: 'M3 10h18v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9ZM3 10 2 6l17-4 1 4L3 10ZM6 5l3 3M12 4l3 3M10 13l4 2.5-4 2.5z',
    play: 'M7 5.5a1 1 0 0 1 1.5-.87l11 6.5a1 1 0 0 1 0 1.74l-11 6.5A1 1 0 0 1 7 18.5z',
    pause: 'M8 5v14M16 5v14',
    open: 'M12 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6M11 13l9-9M14 4h6v6',
    notes: 'M6 3.5h12a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM8 9h8M8 14h5',
    dismiss: 'm6 6 12 12M18 6 6 18',
    next: 'm9 5 7 7-7 7',
    back: 'm15 5-7 7 7 7',
    flower: 'M1 17 3 10h3l-2 7ZM5 21 10 4h3L8 21ZM12 18 16 2h3l-4 16ZM19 14l2-8h3l-2 8Z'
  };
  function glyph(key) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('stroke-width','1.8');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'gh-symbol gh-' + key);
    path.setAttribute('d', glyphs[key]);
    svg.append(path);
    return svg;
  }
  function trigger(text, role, show, className = 'gh-launch') {
    const control = button(null, () => show(control), className);
    control.dataset.ghRole = role;
    control.setAttribute('aria-haspopup', 'dialog');
    control.setAttribute('aria-controls', drawer.id);
    control.setAttribute('aria-label', text);
    control.title = text;
    control.append(glyph(role), el('span', text));
    return control;
  }
  function roleMenu() {
    const list = el('div', null, 'gh-roles');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', '创作搭档');
    const page = studio()?.page;
    for (const role of Object.keys(jobs)) {
      const node = trigger(roles[role], role, anchor => choose(role, anchor), 'gh-role');
      const task = role === 'director' && !['home','create'].includes(page) ? '回首页构思新歌'
        : role === 'producer' && page === 'editor' ? '试听和修改选区'
        : role === 'producer' && page === 'detail' ? '局部改歌'
        : role === 'mv' && page === 'detail' ? '为这首歌写分镜' : jobs[role];
      node.setAttribute('aria-label', roles[role] + '，' + task);
      if (window.OsmanthusEnsemble) {
        const portrait = el('span', '', 'gh-portrait');
        portrait.dataset.artist = role;
        node.firstChild.replaceWith(portrait);
      }
      node.append(el('small', task));
      node.append(glyph('next'));
      list.append(node);
    }
    return list;
  }
  function panel(title, role) {
    reset();
    const heading = el('h1', title);
    heading.id = 'gh-heading';
    const exit = button(null, close, 'gh-close');
    exit.append(glyph('dismiss'));
    exit.setAttribute('aria-label', '关闭侧栏');
    const top = el('header');
    if (role && root) {
      const back = button(null, hub, 'gh-back');
      back.setAttribute('aria-label', '切换助手');
      back.title = '切换助手';
      back.append(glyph('back'));
      top.append(back);
    }
    if (role && window.OsmanthusEnsemble) {
      const portrait = el('span', '', 'gh-portrait');
      portrait.dataset.artist = role;
      portrait.setAttribute('aria-hidden', 'true');
      top.append(portrait, heading);
    } else top.append(glyph(role || 'flower'), heading);
    if (typeof window.OsmanthusProvider?.request !== 'function') top.append(el('small', '离线'));
    top.append(exit);
    const body = el('div', null, 'gh-body');
    drawer.replaceChildren(top, body);
    if (!drawer.open) drawer.showModal();
    exit.focus({preventScroll: true});
    return body;
  }
  function hub() {
    const body = panel('创作搭档');
    const pending = window.OsmanthusEnsemble?.pending();
    if (pending) {
      const resume = button(null, () => { close(); window.OsmanthusEnsemble.resume(); }, 'gh-resume');
      resume.append(el('strong', '继续' + (pending.role === 'mv' ? '分镜' : '修改方案')),
        el('span', [pending.title, pending.version && pending.version + ' 版', span(pending.start, pending.end)].filter(Boolean).join(' · ')), glyph('next'));
      body.append(resume);
    }
    body.append(roleMenu());
  }
  function workOnSong(role, context) {
    if (!context || !window.OsmanthusEnsemble || !rangeOK(0, context.duration, context.duration)) return;
    const {id, title, version, duration} = context;
    close();
    const edit = role === 'mv' ? editSummary(musicEdit(id)) : '';
    window.OsmanthusEnsemble.receive({role,id,title,version:version||'',duration,start:0,end:duration,note:'',edit},null);
    return true;
  }
  function pickSong(role) {
    const body = panel(roles[role], role);
    const app = studio();
    if (!app) return body.append(el('p', '正在读取作品，请稍后重试。'));
    const entries = new Map();
    for (const entry of [...app.library, ...app.batches.flatMap(b => b.candidates)]) {
      if (!entry.id || entries.has(entry.id) || (entry.stage && entry.stage !== 'ready' && !entry.download_ready && !entry.media?.complete && !entry.project_ready)) continue;
      entries.set(entry.id, entry);
    }
    const review = role === 'critic';
    body.append(el('h3', entries.size ? '选择一首作品' : '还没有可用的作品'));
    if (!entries.size) {
      if (review) {
        const demo = el('a', '试听 A / B 示例 ↗', 'gh-listen-demo');
        demo.href = '/examples/index.html';
        demo.target = '_blank';
        demo.rel = 'noopener';
        body.append(demo);
      }
      body.append(button('去创作音乐', () => { close(); one('[data-studio-nav="create"]', root).click(); }, 'gh-apply'));
      return;
    }
    const search = el('input', null, 'gh-search');
    search.type = 'search';
    search.placeholder = '搜索作品名称';
    search.setAttribute('aria-label', search.placeholder);
    const list = el('div', null, 'gh-pick-list');
    const refresh = () => {
      list.replaceChildren();
      const query = search.value.trim().toLowerCase();
      const seen = new Set();
      for (const {id} of entries.values()) {
        const view = song(id);
        if (!view || !view.title.toLowerCase().includes(query)) continue;
        const pair = review && view.context.versions.length === 2;
        const key = pair ? JSON.stringify(view.context.versions.map(v => v.id)) : id;
        if (seen.has(key)) continue;
        seen.add(key);
        const row = button(null, () => {
          const latest = song(id);
          if (!latest) { pickSong(role); return; }
          if (review) open(() => song(id), drawer);
          else if (window.OsmanthusEnsemble) workOnSong(role, latest.context);
          else { close(); studio().openDetails(id); }
        }, 'gh-pick');
        if (!review && !view.context.duration) row.disabled = true;
        const copy = el('span', view.title);
        copy.append(el('small', pair ? view.context.versions.map(v => v.version + ' 版 ' + (v.duration ? time(v.duration) : '准备中')).join('  ·  ')
          : view.context.duration ? time(view.context.duration) : '准备中'));
        row.append(sleeve(id, pair ? 'A/B' : view.context.version), copy, glyph('next'));
        list.append(row);
      }
      if (!list.childElementCount) list.append(el('p', '没有找到匹配的作品。', 'gh-lead'));
    };
    search.addEventListener('input', refresh);
    body.append(search, list);
    refresh();
  }
  function planning(role) {
    const app = studio();
    if (!app && role === 'mv' && window.osmanthusMVContext) {
      const session = window.osmanthusMVContext();
      if (!session) return;
      const {id, title, songId, revision, text, start, end, lyrics} = session;
      return {role, title:title || 'MV 分镜',
        meta:Number.isFinite(start) && Number.isFinite(end) ? span(start,end) : '当前 MV',
        excerpt:[text,lyrics].filter(Boolean).join('\n'),
        context:{page:'mv', field:'plan', id, title, songId, revision, text, start, end, lyrics}};
    }
    const page = app?.page;
    const origin = page === 'home' || page === 'create' ? idea(page) : null;
    const source = origin?.field.value.trim();
    const songTitle = byId('project-title')?.textContent?.trim() || one('#app h1')?.textContent?.trim();
    return {
      role, title: role === 'mv' ? songTitle || 'MV 构思' : '制作方向',
      meta: source ? '当前创作想法' : '创作准备',
      excerpt: source || (role === 'mv' ? '先写画面想法。已有分镜时，可在镜头旁直接询问对应的歌词和时间。'
        : '可以先确定乐器和情绪。进入 Studio 后拖选波形，就能试听具体片段。'),
      context: {page: page || 'mv', field: 'plan', text: source || '', title: songTitle || ''}
    };
  }
  function choose(role, anchor) {
    // Keep a stable origin when the switcher replaces its own buttons.
    const origin = drawer.contains(anchor) ? drawer : anchor;
    const page = studio()?.page;
    const detail = page === 'detail' && one('[data-studio-detail] [data-song-play]')?.dataset.songPlay;
    if (role === 'critic') {
      if (!studio()) return panel(roles.critic, role).append(el('p', '正在读取作品，请稍后重试。'));
      return detail ? open(() => song(detail), origin) : pickSong(role);
    }
    if (role === 'producer' && page === 'editor') return open(selection, origin, role);
    if (window.OsmanthusEnsemble) {
      if (page === 'home') {close(); return window.OsmanthusEnsemble.launch(role);}
      if ((role === 'producer' || role === 'mv') && page !== 'create') {
        const scope = detail && song(detail)?.context;
        return scope?.duration ? workOnSong(role, scope) : pickSong(role);
      }
    }
    if (role === 'director' || (role === 'producer' && ['home','create'].includes(page))) {
      if (!['home','create'].includes(page)) {
        close();
        one('[data-studio-nav="home"]', root).click();
        return open(() => idea('home'), byId('rs-suno-idea'));
      }
      return open(() => idea(page, role), origin);
    }
    return open(() => planning(role), origin);
  }

  function launch(host, label, role, getView) {
    if (!host || one('.gh-launch', host)) return;
    const node = trigger(label, role, anchor => open(getView, anchor, role));
    const play = host.matches('.studio-detail-actions') && one('[data-detail-play]', host);
    if (play) play.after(node);
    else host.append(node);
    return node;
  }
  window.OsmanthusBridge = {
    start(role, anchor) {
      if (role === 'director') return open(() => idea('home'), anchor || byId('rs-suno-idea'));
      if (role === 'mv' || role === 'critic' || role === 'producer') return pickSong(role);
    },
    lyrics: homeLyrics,
    describe: id => song(id)?.context,
    lines: timedLyrics,
    editSummary,
    canRevise(id) {
      const item = studio()?.library.find(s => s.id === id);
      return !!item?.download_ready && item.origin !== 'video_score';
    },
    editSong(id) { return !!workOnSong('producer', song(id)?.context); },
    reviewSong(id) {
      if (!song(id)) return false;
      open(() => song(id), drawer);
      return true;
    },
    review(scope) {
      const target = song(scope.id)?.context;
      if (!target || (target.version || '') !== scope.version || target.duration !== scope.duration ||
          target.title !== scope.title) return pickSong('critic');
      const compare = scope.reviewId && musicEdit(scope.reviewId)?.source_id === scope.id;
      return open(() => song(compare ? scope.reviewId : scope.id), drawer);
    },
    canPV(scope) {
      const current = song(scope.id)?.context;
      return !!current && !current.instrumental && !!localSource(scope.id) &&
        (current.version || '') === scope.version && current.duration === scope.duration &&
        current.title === scope.title && rangeOK(scope.start,scope.end,scope.duration);
    },
    async openPV(scope, anchor) {
      if (!this.canPV(scope)) throw Error('这版作品已变化，请重新选择。');
      studio()?.pausePlayback?.();
      const [{openLyricPV}, response] = await Promise.all([
        import('/lyric-pv.js'),
        fetch('/api/lyrics/song/' + encodeURIComponent(scope.id), {signal:AbortSignal.timeout(10000)})
      ]);
      const job = response.ok && (await response.json()).job;
      if (!anchor.isConnected || !this.canPV(scope)) return;
      if (job?.stage !== 'ready' || !job.lines?.length) throw Error('歌词尚未同步，请先在歌曲页播放这版。');
      if (!job.lines.some(line => line.end > scope.start && line.start < scope.end)) throw Error('这个片段没有歌词。');
      await openLyricPV({title:scope.title,version:scope.version && scope.version+' 版',
        artist:'桂花音乐',audio:localSource(scope.id),lines:job.lines,
        start:scope.start,end:scope.end,volume:window.osmanthusPlaybackState?.volume});
    },
    excerpt(scope, status, follow) {
      const active = () => {
        const latest = song(scope.id)?.context;
        return latest && latest.duration === scope.duration &&
          (latest.version || '') === scope.version && latest.title === scope.title &&
          !drawer.open && status.isConnected && rangeOK(scope.start, scope.end, scope.duration);
      };
      if (!active() || !localSource(scope.id)) {
        status.textContent = '本机没有对应的音频';
        return () => {};
      }
      root?.dispatchEvent(new Event('osmanthus:manual-playback'));
      const pause = el('button');
      audition(song(scope.id), scope.start, scope.end, status, pause, active, follow);
      const token = playbackId;
      return () => {
        if (playbackId !== token) return;
        reset();
        status.textContent = '';
      };
    },
    versions(id) { return song(id)?.context.versions || []; },
    compare(id, anchor) {
      if (song(id)) open(() => song(id), anchor, 'critic');
      else pickSong('critic');
    },
    shots(session, audio) {
      if (!session?.plan?.shots || session.planStale) return;
      const items = session.plan.shots;
      for (const card of document.querySelectorAll('.director-shot, .shot-item')) {
        const id = one('[data-listen]', card)?.dataset.listen || one('[data-shot]', card)?.dataset.shot;
        const index = items.findIndex(item => item.id === id);
        if (index < 0) continue;
        const host = one('.actions, .itembody:last-child', card);
        launch(host, roles.mv, 'mv', () => shotView(session, items[index], index, audio));
      }
    }
  };

  const root = byId('os-mix-28');
  if (!root) {
    const top = one('#workspace-scroll .workspace-header, body > header.top');
    if (top) {
      const launcher = trigger(roles.mv, 'mv', anchor => {
        const crew = window.osmanthusCrew?.();
        if (crew) return crew();
        choose('mv', anchor);
      }, 'gh-mv-main');
      window.OsmanthusBridge.askDirector = () => choose('mv', launcher);
      const sync = () => {
        const crew = !!window.osmanthusCrew?.();
        launcher.hidden = !window.osmanthusMVContext?.() || (crew && !!byId('mv-creation'));
        const label = crew ? '导演组' : roles.mv;
        launcher.title = label;
        launcher.setAttribute('aria-label',label);
        launcher.setAttribute('aria-controls',crew ? 'director-crew' : drawer.id);
        launcher.querySelector('span').textContent = label;
      };
      top.append(launcher);
      window.addEventListener('osmanthus:mv-context', sync);
      sync();
    }
    return;
  }
  const sidebar = one('.studio-sidebar-top', root);
  const switcher = trigger('创作搭档', 'flower', hub, 'gh-hub');
  switcher.append(glyph('next'));
  sidebar?.after(switcher);
  if (!byId('aec') && !one('script[src="/aec.js"]')) one('.rs-promptbox', root)?.after(roleMenu());
  launch(one('.rs-inputtools', root), '帮我构思', 'director', () => idea('home'));
  const createLaunch = launch(one('.studio-composer-tabs', root), roles.director, 'director', () => idea('create'));
  const modePanel = one('[data-create-advanced]', root);
  if (modePanel && createLaunch) {
    const sync = () => {
      const role = modePanel.hidden ? 'director' : 'producer';
      createLaunch.dataset.ghRole = role;
      createLaunch.title = roles[role];
      createLaunch.setAttribute('aria-label', roles[role]);
      createLaunch.replaceChildren(glyph(role), el('span', roles[role]));
    };
    new MutationObserver(sync).observe(modePanel, {attributes: true, attributeFilter: ['hidden']});
    sync();
  }
  launch(one('.studio-timeline-guide', root), roles.producer, 'producer', selection);
  function decorate(node) {
    if (node.nodeType !== 1) return;
    const selector = '.studio-row-actions, .studio-candidate-actions, .studio-detail-actions';
    const hosts = [...node.querySelectorAll(selector)];
    if (node.matches(selector)) hosts.push(node);
    for (const host of hosts) {
      const item = host.closest('[data-song-row],[data-candidate-card]');
      const id = item?.dataset.songRow || item?.dataset.candidateCard || one('[data-song-play]', host)?.dataset.songPlay;
      if (id) launch(host, roles.critic, 'critic', () => song(id));
    }
  }
  decorate(root);
  new MutationObserver(records => {
    for (const record of records) record.addedNodes.forEach(decorate);
  }).observe(root, { childList: true, subtree: true });
})();
