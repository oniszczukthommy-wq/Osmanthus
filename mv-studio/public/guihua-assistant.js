// Optional, local-only assistant shell shared by the music and MV workbenches.
(() => {
  'use strict';
  if (window.OsmanthusBridge || !window.HTMLDialogElement) return;
  const byId = id => document.getElementById(id);
  const one = (selector, root = document) => root.querySelector(selector);
  const studio = () => window.osmanthusStudio;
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
    const instrumental = one('[data-instrumental-toggle]')?.getAttribute('aria-checked') === 'true';
    const section = advanced ? '风格与配器' : '歌曲想法';
    return {
      role: requested || (advanced ? 'producer' : 'director'), field, title: section,
      context: { page: place, field: advanced ? 'style' : 'prompt', instrumental, text: field.value },
      meta: instrumental ? '纯音乐' : '歌曲', excerpt: field.value || '还没有写下想法，可以从下方的提纲开始。'
    };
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
    if (!['localhost', '127.0.0.1'].includes(location.hostname) ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) return;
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
  function mainPlaying() {
    return window.osmanthusPlaybackState?.playing || window.osmanthusPlaybackState?.busy ||
      window.trackEditorState?.isPlaying || [...document.querySelectorAll('audio,video')].some(a => !a.paused);
  }
  async function audition(view, start, end, status, pause, live) {
    const c = view.context, url = localSource(c.id);
    if (!url) {
      stopListening?.();
      if (!mainPlaying() && !c.versions.length && studio()?.engine?.ready() && studio().engine.getProject()?.id === c.id) {
        return listen(view, start, end, status, pause);
      }
      status.textContent = '本机成品尚未载入或版本信息不符。请从原页面查看这版作品。';
      return;
    }
    stopListening?.();
    if (mainPlaying()) {
      status.textContent = '请先暂停工作台里的播放，再对比版本。';
      return;
    }
    const token = ++playbackId;
    const cancel = new AbortController();
    const label = c.version ? c.version + ' 版' : '歌曲';
    const row = [...drawer.querySelectorAll('.gh-take')].find(node => node.dataset.take === (c.version || 'song'));
    const seek = row && one('input[type=range]', row);
    let source, timer, tick;
    const stop = stopListening = () => {
      cancel.abort();
      clearTimeout(timer);
      clearInterval(tick);
      row?.classList.remove('is-listening');
      if (source) {
        source.onended = null;
        try { source.stop(); } catch { /* Not started. */ }
        source.disconnect();
      }
      pause.hidden = true;
      if (stopListening === stop) stopListening = null;
    };
    status.textContent = '正在读取本机' + label + '…';
    pause.hidden = false;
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
        if (Math.abs(buffer.duration - c.duration) > 1) throw Error();
        clips.set(url, buffer);
      }
      if (cancel.signal.aborted || token !== playbackId) return;
      if (!live() || mainPlaying() || localSource(c.id) !== url || start >= buffer.duration ||
          !rangeOK(start, end, c.duration)) throw Error();
      clearTimeout(timer);
      const gain = ctx.createGain();
      gain.gain.value = studio()?.engine?.transport.state().volume ?? 1;
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gain).connect(ctx.destination);
      source.onended = () => {
        if (stopListening !== stop) return;
        stop();
        status.textContent = label + '试听结束。';
      };
      const began = ctx.currentTime;
      const limit = Math.min(end, buffer.duration);
      source.start(0, start, limit - start);
      row?.classList.add('is-listening');
      status.textContent = '正在听 ' + label + ' · ' + span(start, limit);
      tick = setInterval(() => {
        if (mainPlaying() || !live() || localSource(c.id) !== url) {
          stop();
          status.textContent = '播放或作品信息已变化，已停止试听。';
          return;
        }
        if (seek && !seek.matches(':active, :focus')) {
          seek.value = Math.min(limit, start + ctx.currentTime - began);
          seek.setAttribute('aria-valuetext', time(Number(seek.value)));
        }
      }, 250);
    } catch {
      if (cancel.signal.aborted || token !== playbackId) return;
      stop();
      status.textContent = label + '成品读取失败或信息已变更，已停止试听。';
    }
  }

  // The two edits may have different arrangements. Keep separate timestamps
  // and do not infer verse/chorus correspondence from absolute time.
  function reviewPanel(c, play, jump, stable, invalidate, status) {
    const rows = c.versions.length ? c.versions : [c];
    const modes = { single: '完整单曲', short: '15 秒短片', part: '选中段落' };
    const panel = el('div', null, 'gh-review');
    const tabs = el('div', null, 'gh-goals');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', '评审目标');
    const lines = el('div');
    const help = el('p', '', 'gh-help');
    panel.append(tabs, lines, help);
    const selected = selection()?.context;
    const starts = rows.map(v => selected?.id === v.id && selected.end <= v.duration ? selected.start : 0);
    const ranges = {
      single: rows.map(v => [0, v.duration]),
      short: rows.map((v, i) => {
        const start = Math.min(Math.max(v.duration - 15, 0), starts[i]);
        return [start, start + 15];
      }),
      part: rows.map((v, i) => [starts[i], selected?.id === v.id && selected.end <= v.duration
        ? selected.end : Math.min(10, v.duration)])
    };
    let goal = 'single';
    const valid = i => rangeOK(...ranges[goal][i], rows[i].duration);
    const title = v => v.version ? v.version + ' 版' : '歌曲';
    function draw() {
      lines.replaceChildren();
      for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.mode === goal));
      rows.forEach((v, i) => {
        const row = el('div', null, 'gh-take');
        row.dataset.take = v.version || 'song';
        const name = el('strong', title(v));
        const detail = button('详情', () => { if (stable()) jump(v.id); }, 'gh-link');
        detail.setAttribute('aria-label', '查看 ' + title(v));
        const range = ranges[goal][i];
        const length = el('span', v.duration ? time(v.duration) : '时长未知', 'gh-length');
        const listen = button('试听', () => {
          if (valid(i) && stable()) {
            const target = song(v.id);
            if (target) play(target, ...range);
          }
        }, 'gh-listen');
        listen.setAttribute('aria-label', '试听 ' + title(v));
        listen.disabled = !valid(i);
        row.append(name, length, detail, listen);
        if (goal === 'single' && v.duration > 0) {
          const seek = el('input', null, 'gh-seek');
          seek.type = 'range'; seek.min = 0; seek.max = Math.max(0, v.duration - 0.1);
          seek.step = '0.01'; seek.value = 0;
          seek.setAttribute('aria-label', title(v) + '试听位置');
          seek.setAttribute('aria-valuetext', time(0));
          seek.addEventListener('input', () => {
            length.textContent = time(seek.valueAsNumber) + ' / ' + time(v.duration);
            seek.setAttribute('aria-valuetext', time(seek.valueAsNumber));
          });
          seek.addEventListener('change', () => {
            const target = song(v.id);
            if (target && stable()) play(target, seek.valueAsNumber, v.duration);
          });
          seek.addEventListener('blur', () => { length.textContent = time(v.duration); });
          row.append(seek);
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
            input.value = range[index];
            input.setAttribute('aria-label', title(v) + (index ? '结束秒数' : '起始秒数'));
            input.addEventListener('input', () => {
              range[index] = input.valueAsNumber;
              if (goal === 'short') range[1] = range[0] + 15;
              update(); invalidate();
            });
            fields.append(el('small', index ? '至' : '从'), input);
          }
          fields.append(el('small', '秒'), label); row.append(fields); update();
        }
        lines.append(row);
      });
      help.textContent = goal === 'single' ? '拖动进度条可从任意位置试听本机成品。切换时会停止上一版。'
        : goal === 'short' ? '输入起始秒数，向后试听 15 秒。可分别调整每版的起点。'
        : '可编辑起止秒数。优先带入同一首歌的 Studio 选区，其他版本从开头起选。';
    }
    for (const [key, label] of Object.entries(modes)) {
      const tab = button(label, () => {
        if (goal === key) return;
        goal = key; draw(); invalidate();
      });
      tab.dataset.mode = key;
      tab.disabled = key !== 'single' && rows.some(v => !v.duration || (key === 'short' && v.duration < 15));
      tabs.append(tab);
    }
    draw();
    return {
      panel, get goal() { return goal; },
      read() {
        if (goal !== 'single' && rows.some((v, i) => !valid(i))) {
          status.textContent = '开始时间必须早于结束时间，且在歌曲时长范围内。';
          return;
        }
        const rangesById = rows.map((v, i) => ({
          id: v.id, version: v.version, start: ranges[goal][i][0], end: ranges[goal][i][1]
        }));
        return {goal, ranges: rangesById, label: modes[goal]};
      }
    };
  }

  function open(getView, anchor, fallback) {
    const view = getView();
    const connected = typeof window.OsmanthusProvider?.request === 'function';
    const body = panel(roles[view?.role || fallback] || '桂花助手', view?.role || fallback);
    if (!view) {
      body.append(el('p', fallback === 'producer'
        ? '先在轨道波形上拖选一段，再点音乐制作人试听和准备修改。'
        : '作品尚未载入，请稍后再试。'));
      return;
    }
    const { role, context: c, field } = view;
    const card = el('section', null, 'gh-card');
    card.append(el('small', view.meta || '当前作品'), el('h3', view.title), el('p', view.excerpt));
    body.append(card);
    const status = el('p', '', 'gh-status');
    status.setAttribute('role', 'status');
    const quick = el('div', null, 'gh-actions');
    const planningOnly = c.field === 'plan';
    if (!planningOnly) body.append(el('h4', role === 'critic' ? '评审目标' : '本地操作'));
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
      const sameRow = !anchor.isConnected && role === 'critic' && ['library', 'create'].includes(c.page)
        && [...document.querySelectorAll('[data-song-row],[data-candidate-card]')]
          .some(row => (row.dataset.songRow || row.dataset.candidateCard) === c.id);
      if ((anchor.isConnected || sameRow) && latest && JSON.stringify(latest) === JSON.stringify(c)) return true;
      status.textContent = '页面内容已变化，请关闭侧栏并重新打开。';
      return false;
    };
    const add = (title, fn) => quick.append(button(title, () => { if (stable()) fn(); }));
    const play = (v, a, b) => {
      // An explicit listen takes priority over style previews and queued auto-play.
      root?.dispatchEvent(new Event('osmanthus:manual-playback'));
      if (role === 'critic') return audition(v, a, b, status, pause, stable);
      if (c.page === 'editor' && (window.osmanthusPlaybackState?.playing || window.osmanthusPlaybackState?.busy)) {
        status.textContent = '请先暂停作品播放，再试听选区。';
        return;
      }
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
    if (!planningOnly && (c.page === 'editor' || role === 'mv')) {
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
      const scopeKey = JSON.stringify([c.id, c.revision, c.track, c.start, c.end]);
      const label = c.page === 'editor' ? '修改要求' : view.title;
      const draft = el('textarea');
      draft.rows = 4;
      draft.maxLength = field.maxLength > 0 ? field.maxLength : 2000;
      draft.setAttribute('aria-label', label + '草稿');
      draft.placeholder = '先在这里编辑，确认后再填回页面。';
      let original = field.value;
      draft.value = original;
      const sync = text => {
        if (!stable() || field.value !== original || field.disabled || field.readOnly) {
          status.textContent = '原输入框有变化，本次未覆盖。';
          return false;
        }
        field.value = original = text;
        if ('text' in c) {
          c.text = text;
          one('p', card).textContent = text || '还没有写下想法，可以从下方的提纲开始。';
        }
        field.dispatchEvent(new Event('input', { bubbles: true }));
        draft.value = text;
        return true;
      };
      const controls = el('div', null, 'gh-actions');
      const undo = button('撤回填入', () => {
        const last = memory.get(field);
        if (!last || last.after !== original || last.scopeKey !== scopeKey) return;
        if (sync(last.before)) {
          memory.delete(field);
          undo.disabled = true;
          status.textContent = '已还原上一次填入前的内容。';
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
          status.textContent = '已填入原输入框，可以撤回。没有提交任务。';
        }
      }, 'gh-apply'), undo);
      const template = c.page === 'editor'
        ? '在 ' + span(c.start, c.end) + ' 的' + c.trackLabel + '上，'
        : role === 'producer' || c.field === 'style' ? '风格：\n节奏：\n配器：' : '主题：\n情绪：\n风格与配器：';
      add(c.page === 'editor' ? '引用选区' : '插入提纲', () => {
        const a = draft.selectionStart, b = draft.selectionEnd;
        const block = (a && draft.value[a - 1] !== '\n' ? '\n' : '') + template;
        if (draft.value.length - (b - a) + block.length > draft.maxLength) {
          status.textContent = '超过输入框字数上限，请先精简。';
          return;
        }
        draft.setRangeText(block, a, b, 'end');
        draft.focus();
      });
      body.append(el('h4', label + '草稿'), draft, controls);
      view.preview = text => { draft.value = text; draft.focus(); };
    }

    const msg = el('textarea');
    msg.rows = 2;
    msg.placeholder = '写下问题，或从上面选择…';
    msg.setAttribute('aria-label', '给桂花的问题');
    msg.maxLength = 2000;
    const reply = el('section', null, 'gh-reply');
    reply.setAttribute('aria-live', 'polite');
    const prompts = el('div', null, 'gh-actions gh-prompts');
    const notice = el('p', '', 'gh-status');
    notice.setAttribute('role', 'status');
    const questions = {
      single: c.versions?.length
        ? ['哪版更适合发整曲？请给出两版的时间点和取舍理由。', '两版结尾有什么差异？']
        : ['这首歌的结构和听感如何？请标出具体时间点。', '哪里最值得保留？'],
      short: ['这 15 秒开头够吸引人吗？', '剪短片的切入和收尾怎么调？'],
      part: ['这段情绪衔接自然吗？请给出可试听的依据。', '这段配器可以怎么改？'],
      producer: ['调整哪一处能让层次更清晰？', '怎样保留原来的情绪？'],
      director: ['怎样让创作想法更具体？', '能给两个不同的编曲方向吗？'],
      mv: planningOnly ? ['第一句主歌适合什么画面？', '如何安排副歌的镜头节奏？'] : ['镜头动作如何呼应这句歌词？', '怎样让转场更自然？']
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
        for (const range of scope.ranges) fields.push((range.version ? range.version + ' 版 ' : '') + span(range.start, range.end));
      }
      const text = fields.filter(Boolean).join(' · ') + '\n' + msg.value.trim();
      try {
        await navigator.clipboard.writeText(text);
        notice.textContent = '问题和当前范围已复制。';
      } catch {
        msg.focus(); msg.select();
        notice.textContent = '未取得剪贴板权限，已选中问题，可手动复制。';
      }
    });
    const hint = el('p', connected ? '只提供当前页面的文字信息与时间范围，不附带音频。'
      : role === 'critic' ? '未接入评审模型。可先试听、准备问题或复制，不会生成评语。'
        : '未接入模型，可在本机预备问题。', 'gh-hint');
    actions.append(copy);
    body.append(el('h4', '问桂花'), prompts, msg, actions, notice, hint, reply);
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
    producer: '设计编曲与混音',
    critic: '对听并挑选版本',
    mv: '规划画面与分镜'
  };
  const glyphs = {
    director: 'm14 5 5 5M4 20l4.5-1L21 6.5a2 2 0 0 0 0-2.8l-.7-.7a2 2 0 0 0-2.8 0L5 15.5 4 20ZM12 20h9M6 4v5M3.5 6.5h5',
    producer: 'M3 10v4M7.5 5v14M12 2v20M16.5 7v10M21 10v4',
    critic: 'M3 15v-3a9 9 0 0 1 18 0v3M3 13h4v8H5a2 2 0 0 1-2-2v-6ZM21 13h-4v8h2a2 2 0 0 0 2-2v-6ZM9 12l2 2 4-4',
    mv: 'M3 10h18v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9ZM3 10 2 6l17-4 1 4L3 10ZM6 5l3 3M12 4l3 3M10 13l4 2.5-4 2.5z',
    next: 'm9 5 7 7-7 7',
    back: 'm15 5-7 7 7 7',
    flower: 'M11 11C3 12 0 6 3.5 3.5S12 4 11 11ZM13 11C12 3 18 0 20.5 3.5S20 12 13 11ZM13 13c8-1 11 5 7.5 7.5S12 20 13 13ZM11 13c1 8-5 11-7.5 7.5S4 12 11 13Z'
  };
  function glyph(key) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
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
    list.setAttribute('aria-label', '桂花助手');
    for (const role of Object.keys(jobs)) {
      const node = trigger(roles[role], role, anchor => choose(role, anchor), 'gh-role');
      node.setAttribute('aria-label', roles[role] + '，' + jobs[role]);
      node.lastChild.append(el('small', jobs[role]));
      node.append(glyph('next'));
      list.append(node);
    }
    return list;
  }
  function panel(title, role) {
    reset();
    const heading = el('h1', title);
    heading.id = 'gh-heading';
    const exit = button('×', close, 'gh-close');
    exit.setAttribute('aria-label', '关闭侧栏');
    const top = el('header');
    if (role && root) {
      const back = button(null, hub, 'gh-back');
      back.setAttribute('aria-label', '切换助手');
      back.title = '切换助手';
      back.append(glyph('back'));
      top.append(back);
    }
    top.append(glyph(role || 'flower'), heading);
    if (!window.OsmanthusProvider?.request) top.append(el('small', '离线'));
    top.append(exit);
    const body = el('div', null, 'gh-body');
    drawer.replaceChildren(top, body);
    if (!drawer.open) drawer.showModal();
    exit.focus({preventScroll: true});
    return body;
  }
  function hub() {
    const body = panel('桂花助手');
    body.append(el('h3', '想先做哪一步？'), roleMenu());
    const note = window.OsmanthusProvider?.request
      ? '从作品或选区打开助手，会自动带入对应的版本和时间。'
      : '现在可以整理创作草稿、对听版本和定位分镜。未连接模型，不会生成回答或消耗额度。';
    body.append(el('p', note, 'gh-hint'));
  }
  function pickSong(role) {
    const body = panel(roles[role], role);
    const app = studio();
    const entries = new Map();
    for (const entry of [...app.library, ...app.batches.flatMap(b => b.candidates)]) {
      if (!entry.id || entries.has(entry.id) || (entry.stage && entry.stage !== 'ready' && !entry.download_ready && !entry.media?.complete && !entry.project_ready)) continue;
      entries.set(entry.id, entry);
    }
    const review = role === 'critic';
    body.append(el('h3', entries.size ? '选择一首作品' : '还没有可用的作品'));
    body.append(el('p', entries.size
      ? review ? '同一批的两个版本可以直接对听。' : '进入歌曲详情，再选择「创作 MV」。'
      : '先完成一首歌，再到这里选择版本。', 'gh-lead'));
    if (!entries.size) {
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
      for (const {id} of entries.values()) {
        const view = song(id);
        if (!view || !view.title.toLowerCase().includes(query)) continue;
        const row = button(null, () => {
          if (!song(id)) { pickSong(role); return; }
          if (review) open(() => song(id), drawer);
          else { close(); studio().openDetails(id); }
        }, 'gh-pick');
        const copy = el('span', view.title);
        copy.append(el('small', view.meta || '歌曲'));
        row.append(glyph(role), copy, glyph('next'));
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
    if (role === 'critic') {
      if (!studio()) return panel(roles.critic, role).append(el('p', '正在读取作品，请稍后重试。'));
      const id = page === 'detail' && one('[data-studio-detail] [data-song-play]')?.dataset.songPlay;
      return id ? open(() => song(id), origin) : pickSong(role);
    }
    if (role === 'producer' && page === 'editor') return open(selection, origin, role);
    if (role === 'director' || (role === 'producer' && ['home','create'].includes(page))) {
      if (!['home','create'].includes(page)) {
        close();
        one('[data-studio-nav="home"]', root).click();
        anchor = one('.rs-inputtools .gh-launch', root);
        return open(() => idea('home'), anchor);
      }
      return open(() => idea(page, role), origin);
    }
    return open(() => planning(role), origin);
  }

  function launch(host, label, role, getView) {
    if (!host || one('.gh-launch', host)) return;
    const node = trigger(label, role, anchor => open(getView, anchor, role));
    host.append(node);
    return node;
  }
  window.OsmanthusBridge = {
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
    if (top) top.append(trigger(roles.mv, 'mv', anchor => choose('mv', anchor), 'gh-mv-main'));
    return;
  }
  const sidebar = one('.studio-sidebar-top', root);
  const switcher = trigger('桂花助手', 'flower', hub, 'gh-hub');
  switcher.append(glyph('next'));
  sidebar?.after(switcher);
  one('.rs-promptbox', root)?.after(roleMenu());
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
