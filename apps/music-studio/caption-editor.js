'use strict';

// Keep unconfirmed text in the form. Only committed lines enter project history.
window.createCaptionEditor = function createCaptionEditor(host) {
  const $ = (id) => document.getElementById(id);
  const { get, movie, notice, time, button, tab, stop, seek, post, base, edit, listen, download } = host;
  const { validate, parse, split, merge, format, warnings } = window.ScoreCaptions;
  const form = $('lineForm'),
    field = $('captionText');
  let overlay = $('captionOverlay');
  const sprites = new Map();
  const rows = () => get().draft?.captions?.rows || [];
  const duration = () => get().project.duration;
  const defaults = { position: 'bottom', style: 'plain', burn: true, rows: [] };
  let selected = -1,
    adding = false,
    proposal = null,
    original = '',
    active = -1,
    requestId = 0;
  let analyzing = false,
    imageKey = '',
    hasModel = false;
  const snapshot = () => JSON.stringify([field.value, $('captionStart').value, $('captionEnd').value]);
  const pending = () => !form.hidden && (adding || snapshot() !== original);
  function message(text, error = false) {
    $('captionFeedback').textContent = text;
    $('captionFeedback').classList.toggle('problem', error);
  }
  function guard() {
    if (!pending()) return true;
    tab('captions');
    notice('这句还没保存，请先保存本句或取消修改', true);
    field.focus();
    return false;
  }
  function safely(fn) {
    try {
      return fn();
    } catch (err) {
      message(err.message, true);
      return false;
    }
  }
  function resetLine() {
    selected = -1;
    adding = false;
    form.hidden = true;
    message('');
    $('captionList').querySelector('.selected')?.classList.remove('selected');
  }
  function select(index, newRow = null) {
    if (get().busy || !guard()) return;
    const row = newRow || rows()[index];
    if (!row) return;
    stop();
    seek(row.start);
    selected = index;
    adding = !!newRow;
    form.hidden = false;
    $('captionStart').value = row.start.toFixed(3);
    $('captionEnd').value = row.end.toFixed(3);
    $('captionStart').max = $('captionEnd').max = duration().toFixed(3);
    field.value = row.text;
    original = snapshot();
    $('removeLine').hidden = adding;
    $('mergeLine').hidden = adding || selected >= rows().length - 1;
    $('splitLine').hidden = adding;
    $('saveLine').textContent = adding ? '添加本句' : '保存本句';
    const list = $('captionList');
    for (const el of list.children) el.classList.toggle('selected', !adding && +el.dataset.index === index);
    message(warnings(row).join(' '));
    if (adding) field.focus();
  }
  function apply(next, note) {
    if (get().busy) return;
    const checked = validate(next, duration());
    edit(() => {
      const d = get().draft;
      d.captions = { ...(d.captions || defaults), rows: checked };
    }, true);
    resetLine();
    render();
    message(note);
  }
  function readTimes() {
    return { start: $('captionStart').valueAsNumber, end: $('captionEnd').valueAsNumber, text: field.value };
  }
  function editedRows() {
    const list = rows().slice();
    list.splice(selected, adding ? 0 : 1, readTimes());
    return validate(list, duration());
  }
  function propose(input, source, incomplete = false) {
    if (!guard() || get().busy) return;
    tab('captions');
    stop();
    safely(() => {
      const next = validate(input, duration());
      if (!next.length) throw Error('没有带时间的字幕，请手动加句或导入字幕文件');
      resetLine();
      proposal = next;
      $('captionProposal').hidden = false;
      $('proposalInfo').textContent =
        source +
        ' · ' +
        next.length +
        ' 句' +
        (incomplete ? '，仅载入有时间戳的部分' : '') +
        '。' +
        (rows().length ? '载入后将替换当前字幕，可撤销。' : '') +
        '首句「' +
        next[0].text +
        '」';
      $('applyProposal').textContent = rows().length ? '替换当前字幕' : '载入校对';
    });
  }
  function discard() {
    $('captionProposal').hidden = true;
    proposal = null;
  }
  async function importFile(file) {
    if (!file || get().busy || !guard()) return;
    tab('captions');
    const stamp = ++requestId;
    analyzing = false;
    capabilities(get().cloudCaps);
    discard();
    try {
      if (file.size > 256 * 1024) throw Error('请选择小于 256 KB 的 UTF-8 字幕文件');
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (stamp !== requestId) return;
      propose(parse(raw, file.name.split('.').pop(), duration()), file.name);
    } catch (err) {
      if (stamp === requestId)
        message(err instanceof TypeError ? '文件无法读取，请使用 UTF-8 字幕' : err.message, true);
    }
  }
  function capabilities(caps) {
    hasModel = !!(caps.localAsr || get().project?.clip_asr) && !!get().project?.meta.has_audio;
    $('localAsr').disabled = analyzing || !hasModel;
    $('localAsr').textContent = analyzing ? '转写中…' : '本机转写';
    $('localAsr').title = hasModel
      ? '使用本机 Whisper，不上传音频'
      : !get().project?.meta.has_audio
        ? '原视频没有音轨'
        : '本机未配置 Whisper，可导入字幕或手动加句';
    const hint = $('captionHelp');
    hint.hidden = rows().length > 0;
    hint.textContent =
      '可导入 SRT、LRC 或 VTT，也可以在播放位置加句。' +
      (hasModel ? '本机转写使用 Whisper，原声不会上传。' : $('localAsr').title + '。');
  }
  $('localAsr').onclick = async () => {
    if (!hasModel || analyzing || !guard() || get().busy) return;
    const { project } = get();
    const stamp = ++requestId;
    analyzing = true;
    capabilities(get().cloudCaps);
    stop();
    discard();
    message('正在本机识别原声…');
    try {
      const res = project.clip_asr && !get().cloudCaps.localAsr
        ? await post('/api/soundtracks/' + project.id + '/transcribe', {})
        : await post('/mv/api/score-assist', {
            task: 'asr',
            provider: 'local',
            materialId: project.source_material || project.id,
          });
      if (stamp !== requestId) return;
      message('');
      if (!res.result.segments.length) {
        if (!res.result.text) return message('没有识别到清晰语音，可导入或手动加句');
        message('时间戳不可靠，无法自动定位。可以复制文字后手动加句。');
        $('captionFeedback').append(button('下载转写 TXT', () => download(res.result.text, 'txt')));
        return;
      }
      const model = res.result.model?.includes('-small-') ? 'Whisper Small' : 'Whisper Base';
      propose(res.result.segments, model + (res.cached ? ' · 本机记录' : ' 转写'));
    } catch (e) {
      if (stamp === requestId) message(e.message, true);
    } finally {
      if (stamp === requestId) {
        analyzing = false;
        capabilities(get().cloudCaps);
      }
    }
  };
  $('applyProposal').onclick = () =>
    safely(() => {
      if (!proposal || !guard() || get().busy) return;
      const first = proposal[0];
      stop();
      apply(proposal, '已载入字幕，点击任一句可改字和校时');
      discard();
      seek(first.start);
    });
  $('discardProposal').onclick = discard;
  $('importCaptions').onclick = () => {
    if (guard()) $('captionFile').click();
  };
  $('captionFile').onchange = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    void importFile(file);
  };
  $('addCaption').onclick = () => {
    if (!guard()) return;
    const at = Math.round(movie.currentTime * 1000) / 1000;
    const list = rows();
    const current = list.findIndex((r) => r.start <= at && at < r.end);
    if (current >= 0) {
      select(current);
      seek(at);
      return message('这里已有字幕，可按播放头拆分，或移到空白处再添加');
    }
    const index = list.filter((r) => r.start <= at).length;
    const end = Math.min(duration(), list[index]?.start ?? duration(), at + 2);
    if (end - at < 0.039999) return message('此处空间不足，请在至少 0.04 秒的空白处加句', true);
    select(index, { start: at, end, text: '' });
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    safely(() => {
      const next = editedRows(),
        row = next[selected];
      stop();
      apply(next, warnings(row).join(' ') || '本句已更新');
      seek(row.start);
    });
  };
  $('listenLine').onclick = () =>
    safely(() => {
      const r = readTimes();
      validate([{ ...r, text: '试听' }], duration());
      listen(r.start, r.end);
    });
  $('cancelLine').onclick = resetLine;
  $('removeLine').onclick = () =>
    safely(() => {
      const list = rows().slice();
      list.splice(selected, 1);
      apply(list, '已删除本句，可撤销');
    });
  $('splitLine').onclick = () =>
    safely(() => {
      const next = split(editedRows(), selected, movie.currentTime, field.selectionStart, duration());
      apply(next, '已拆成两句，请复听分界处');
    });
  $('mergeLine').onclick = () =>
    safely(() => apply(merge(editedRows(), selected, duration()), '已合并相邻两句'));
  form.oninput = () => {
    const r = readTimes();
    message(warnings(r).join(' ') || '本句修改待保存');
  };
  const proof = $('proofDialog');
  let proofSource;
  $('proofOpen').onclick = () => {
    if (!guard() || get().busy) return;
    stop();
    proofSource = rows();
    $('proofHint').textContent =
      '共 ' + proofSource.length + ' 句，每句一行。按顺序替换文字，保留所有时间和停顿。';
    $('proofText').value = proofSource.map((row) => row.text.replace(/\n/g, ' ')).join('\n');
    $('proofText').oninput();
    proof.showModal();
  };
  $('proofCancel').onclick = () => proof.close();
  $('proofText').oninput = () => {
    try {
      const out = window.ScoreCaptions.proofread(proofSource, $('proofText').value, duration());
      const count = out.filter((r, i) => r.text !== proofSource[i].text).length;
      $('proofApply').disabled = !count;
      $('proofStatus').textContent = count ? '将更新 ' + count + ' 句，可撤销' : '可粘贴已有歌词或逐行改字';
    } catch (e) {
      $('proofApply').disabled = true;
      $('proofStatus').textContent = e.message;
    }
  };
  $('proofForm').onsubmit = (ev) => {
    ev.preventDefault();
    if ($('proofApply').disabled) return;
    try {
      if (get().busy || rows() !== proofSource) throw Error('字幕已更新，请关闭后再试');
      const out = window.ScoreCaptions.proofread(proofSource, $('proofText').value, duration());
      apply(out, '已按原稿改字，时间保持不变');
      proof.close();
    } catch (e) {
      $('proofStatus').textContent = e.message;
    }
  };
  $('saveCaptions').onclick = () =>
    safely(() => {
      if (!guard()) return;
      const ext = $('captionFormat').value;
      download(format(rows(), ext), ext);
    });
  for (const [id, prop] of [
    ['burnText', 'burn'],
    ['captionStyle', 'style'],
    ['captionPosition', 'position'],
  ]) {
    $(id).onchange = (ev) => {
      edit(() => {
        get().draft.captions[prop] = prop === 'burn' ? ev.target.checked : ev.target.value;
      }, true);
      paint(movie.currentTime);
    };
  }
  function render() {
    const track = get().draft.captions || defaults;
    const list = $('captionList'),
      lane = $('captionMarks');
    const has = !!rows().length;
    list.replaceChildren();
    lane.replaceChildren();
    for (const name of ['captionRail', 'captionOptions', 'captionFiles', 'captionList'])
      $(name).hidden = !has;
    $('burnText').checked = track.burn;
    $('captionStyle').value = track.style;
    $('captionPosition').value = track.position;
    let flagged = 0;
    rows().forEach((r, i) => {
      const selectLine = () => {
        tab('captions');
        select(i);
      };
      const row = button('', selectLine, 'captionRow');
      row.dataset.index = i;
      const timing = document.createElement('span');
      timing.textContent = time(r.start);
      const title = document.createElement('span');
      title.textContent = r.text;
      row.append(timing, title);
      const notes = warnings(r);
      if (notes.length) {
        const flag = document.createElement('small');
        flag.textContent = '待校';
        row.append(flag);
        flagged++;
      }
      row.title = time(r.start) + ' – ' + time(r.end) + '  ' + r.text + ' ' + notes.join(' ');
      list.append(row);
      const mark = button(r.text, selectLine, 'captionMark');
      mark.style.left = (r.start / duration()) * 100 + '%';
      mark.style.width = ((r.end - r.start) / duration()) * 100 + '%';
      mark.title = row.title;
      mark.setAttribute('aria-label', '定位字幕 ' + (i + 1) + ' ' + r.text);
      lane.append(mark);
    });
    $('captionCount').textContent = rows().length + ' 句' + (flagged ? ' · ' + flagged + ' 句待校' : '');
    active = -1;
    // An empty key means no current cue. Force paint to hide the previous frame too.
    imageKey = null;
    capabilities(get().cloudCaps);
    paint(movie.currentTime);
  }
  function paint(t) {
    const { project, draft, bypass, dirty, saving } = get();
    if (!project) return;
    const index = rows().findIndex((r) => t >= r.start && t < r.end);
    if (index !== active) {
      for (const id of ['captionList', 'captionMarks']) {
        const nodes = $(id).children;
        nodes[active]?.classList.remove('speaking');
        nodes[index]?.classList.add('speaking');
      }
      active = index;
      const item = $('captionList').children[index];
      if (item && !movie.paused && form.hidden && !$('captions').hidden) {
        const list = $('captionList');
        const y = item.getBoundingClientRect().top - list.getBoundingClientRect().top;
        if (y < 0 || y + item.clientHeight > list.clientHeight)
          list.scrollTop += y - (list.clientHeight - item.clientHeight) / 2;
      }
    }
    const track = draft.captions;
    const confirmed = project.config.captions;
    const ready =
      track?.burn &&
      !bypass &&
      ((!dirty && !saving) ||
        (confirmed?.burn &&
          track.position === confirmed.position &&
          track.style === confirmed.style &&
          JSON.stringify(track.rows) === JSON.stringify(confirmed.rows)));
    const prefix = base() + '/caption/' + project.revision + '/';
    const key = ready && index >= 0 ? prefix + index : '';
    // Prefetch the next bitmap in gaps and at boundaries. Keep memory bounded for long cue lists.
    function bitmap(id) {
      const url = prefix + id;
      if (!sprites.has(url)) {
        const pic = new Image();
        pic.src = url;
        pic.alt = track.rows[id].text;
        const loaded = pic.decode().then(
          () => pic,
          () => null
        );
        sprites.set(url, loaded);
        if (sprites.size > 3) sprites.delete(sprites.keys().next().value);
      }
      return sprites.get(url);
    }
    if (ready && rows().length) {
      const next = index < 0 ? rows().findIndex((r) => r.start > t) : index + 1;
      if (next >= 0 && next < rows().length && rows()[next].start - t < 2) bitmap(next);
    }
    if (imageKey === key) return;
    imageKey = key;
    overlay.hidden = true;
    if (!key) return;
    bitmap(index).then((sprite) => {
      if (key !== imageKey) return;
      if (!sprite) return message('第 ' + (index + 1) + ' 句预览不可用，请检查字体、字数或工程版本', true);
      if (sprite !== overlay) {
        overlay.removeAttribute('id');
        sprite.id = 'captionOverlay';
        overlay.replaceWith(sprite);
        overlay = sprite;
      }
      overlay.hidden = false;
    });
  }
  function load(fresh) {
    ++requestId;
    sprites.clear();
    analyzing = false;
    resetLine();
    discard();
    if (fresh) hasModel = false;
    render();
  }
  return { load, paint, propose, guard, pending, capabilities, importFile };
};
