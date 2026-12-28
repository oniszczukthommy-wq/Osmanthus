const MB = 1024 * 1024;
const MODES = {style:'曲风', melody:'旋律', vocal:'声线', arrange:'编曲'};
const SIMILARITY = {0.2:'轻微 · 0.2', 0.8:'适中 · 0.8', 1.3:'较强 · 1.3', 1.5:'最强 · 1.5'};

export function checkReferenceFile(file, provider = 'yinchao') {
  if (!file || !/\.(mp3|wav)$/i.test(file.name) || file.name.length > 240)
    throw Error('请选择 MP3 或 WAV 文件，文件名不超过 240 个字符');
  if (provider === 'bailian') {
    if (!(file.size >= 320 * 1024 && file.size <= 25 * MB)) throw Error('每段参考音频需在 320 KiB 至 25 MiB 之间');
  } else if (!file.size || file.size > 10 * MB) throw Error('参考曲需大于 0 且不超过 10 MB');
}

export async function stageReference(file, mode, authorized, send = fetch, provider = 'yinchao') {
  checkReferenceFile(file, provider);
  const ali = provider === 'bailian';
  if (!authorized) throw Error('请确认有权使用参考曲并同意提交给' + (ali ? '阿里百炼' : '音潮'));
  if (ali && !Object.hasOwn(MODES, mode)) throw Error('请选择参考方式');
  if (!ali && ![0.2, 0.8, 1.3, 1.5].includes(mode)) throw Error('请选择参考曲相似度');
  let response, data;
  try {
    response = await send('/api/creation/reference' + (ali ? '?provider=bailian' : ''), {
      method: 'POST', body: file,
      headers: {'Content-Type': 'application/octet-stream', 'X-Reference-Name': encodeURIComponent(file.name)}
    });
    data = await response.json();
  } catch { throw Error('本机参考曲校验未完成，请重试'); }
  if (!response.ok || !data.id) throw Error(data.error || '无法校验参考曲，请重新选择');
  return {id:data.id, name:data.name, authorized:true, ...(ali ? {provider,mode} : {similarity:mode})};
}

export function initReferenceTrack(root, beforePlay, onEdit) {
  const host = root.querySelector('[data-create-form]');
  const section = document.createElement('section');
  section.className = 'reference-track';
  section.setAttribute('aria-label','参考音频');
  section.innerHTML = `
    <div class="reference-row">
      <span>参考音频<span class="reference-sub"> · 选填</span></span>
      <input type="file" accept=".mp3,.wav,audio/mpeg,audio/wav" hidden aria-label="选择参考曲">
      <button type="button" data-pick>选择音频</button>
      <button type="button" data-remove hidden>移除</button>
    </div>
    <p class="reference-sub" role="status" data-message></p>
    <div data-options hidden>
      <div data-tracks></div>
      <label class="reference-consent"><input type="checkbox"><span></span></label>
    </div>`;
  const model = host.querySelector('[data-music-model]');
  if (model) model.after(section); else host.prepend(section);
  const el = selector => section.querySelector(selector);
  const input = el('input[type=file]'), consent = el('input[type=checkbox]');
  const pick = el('[data-pick]'), remove = el('[data-remove]'), message = el('[data-message]');
  const tracks = el('[data-tracks]'), options = el('[data-options]');
  const currentProvider = () => window.OsmanthusMusic?.fields().provider || 'yinchao';
  const currentInstrumental = () => root.classList.contains('is-home')
    ? !!root.querySelector('#aec.instrument') : root.classList.contains('is-instrumental-create');
  let provider = currentProvider(), instrumental = currentInstrumental();
  let files = [], revision = 0;
  const ali = () => provider === 'bailian';
  const pause = except => files.forEach(item => { if (item !== except) item.audio.pause(); });
  const edited = () => { revision++; consent.checked = false; onEdit(); };
  const status = (error = '') => {
    const count = files.length;
    section.dataset.provider = provider;
    el('.reference-row > span').firstChild.textContent = files.length ? '已选 ' + files.length + ' 段' : '参考音频';
    section.dataset.count = count;
    options.hidden = !count;
    remove.hidden = !count && !error;
    remove.textContent = count > 1 ? '清空' : count ? '移除' : '取消';
    input.multiple = ali();
    pick.hidden = ali() && count >= 3;
    pick.textContent = !count ? '选择音频' : ali() ? '再添加' : '更换';
    message.textContent = error || (count ? '' : ali() ? 'MP3 / WAV · 10–600 秒 · 最多 3 段' : 'MP3 / WAV · 最大 10 MB');
    message.hidden = !message.textContent;
    message.classList.toggle('error', !!error);
    el('.reference-consent span').textContent = '我有权使用所选音频，同意提交给' + (ali() ? '阿里百炼' : '音潮');
    for (const item of files) item.remove.hidden = count === 1;
  };
  function validate() {
    if (!ali() && files.length > 1) return '音潮仅支持一段参考音频';
    for (const item of files) {
      try { checkReferenceFile(item.file, provider); } catch (error) { return error.message; }
      if (item.error) return item.error;
    }
    return '';
  }
  function refreshMode(item) {
    const choices = ali() ? MODES : SIMILARITY;
    const select = item.select;
    select.replaceChildren();
    for (const [value,label] of Object.entries(choices)) {
      if (instrumental && value === 'vocal') continue;
      select.add(new Option(label,value));
    }
    if (instrumental && item.mode === 'vocal') item.mode = 'style';
    select.value = ali() ? item.mode : item.similarity;
    select.setAttribute('aria-label', (ali() ? '参考方式' : '风格相似度') + ' · ' + item.file.name);
  }
  function sync() {
    const next = currentProvider(), pure = currentInstrumental();
    if (provider === next && instrumental === pure) return;
    provider = next;
    instrumental = pure;
    pause();
    if (files.length) edited();
    for (const item of files) refreshMode(item);
    status(validate());
  }
  function discard(item) {
    item.audio.pause();
    item.audio.removeAttribute('src');
    URL.revokeObjectURL(item.url);
    item.row.remove();
    files = files.filter(entry => entry !== item);
  }
  function reset() {
    edited();
    for (const item of files) discard(item);
    input.value = '';
    status();
  }
  function add(file) {
    const row = document.createElement('div');
    row.className = 'music-reference';
    row.innerHTML = `<div><span></span><select></select><button type="button">×</button></div>
      <audio controls preload="metadata" aria-label="试听本地参考曲"></audio>`;
    const select = row.querySelector('select'), audio = row.querySelector('audio');
    const item = {row, audio, file, select, remove:row.querySelector('button'), url:URL.createObjectURL(file),
      mode:['style','melody','arrange'].find(m => !files.some(f => f.mode === m)) || 'style', similarity:0.8};
    files.push(item);
    row.querySelector('span').textContent = row.querySelector('span').title = file.name;
    refreshMode(item);
    select.onchange = () => {
      if (ali()) item.mode = select.value; else item.similarity = +select.value;
      edited();
      status(validate());
    };
    item.remove.setAttribute('aria-label','移除 ' + file.name);
    item.remove.onclick = () => { discard(item); edited(); status(validate()); };
    audio.onplay = () => { pause(item); beforePlay(); };
    audio.onerror = () => {
      if (files.includes(item) && audio.currentSrc === item.url) {
        item.error = '无法试听参考曲，请换一个可播放的文件';
        status(item.error);
      }
    };
    audio.src = item.url;
    tracks.append(row);
  }
  pick.onclick = () => input.click();
  remove.onclick = reset;
  input.onchange = () => {
    const selected = Array.from(input.files);
    if (!selected.length) return;
    input.value = '';
    edited();
    if (ali() ? files.length + selected.length > 3 : selected.length !== 1)
      return status(ali() ? '最多添加 3 段参考音频' : '音潮仅支持一段参考音频');
    try { selected.forEach(file => checkReferenceFile(file,provider)); }
    catch (error) { status(error.message); return; }
    if (!ali()) for (const item of files) discard(item);
    for (const file of selected) add(file);
    status(validate());
  };
  consent.onchange = () => { revision++; onEdit(); status(validate()); };
  window.addEventListener('osmanthus:music-model-change', sync);
  const observer = new MutationObserver(sync);
  observer.observe(root,{attributes:true,attributeFilter:['class']});
  const home = root.querySelector('#aec');
  if (home) observer.observe(home,{attributes:true,attributeFilter:['class']});
  root.addEventListener('click', event => {
    if (event.target.closest('#studio-clear-create:not(:disabled)')) reset();
    if (event.target.closest('[data-instrumental-toggle], [data-studio-nav], [data-song-play], [data-candidate-play]')) pause();
  });
  status();
  async function prepareAll(pure = currentInstrumental()) {
    sync();
    if (pure && !ali()) return {};
    const error = validate() || (message.classList.contains('error') && message.textContent);
    if (error) throw Error(error);
    if (!files.length) return {};
    if (pure && files.some(item => item.mode === 'vocal')) throw Error('纯音乐不支持声线参考，请切换参考方式');
    if (!consent.checked) {
      consent.focus();
      throw Error('请确认有权使用参考曲并同意提交给' + (ali() ? '阿里百炼' : '音潮'));
    }
    pause();
    const current = revision, result = [];
    for (const item of files) {
      result.push(await stageReference(item.file, ali() ? item.mode : item.similarity, consent.checked, fetch, provider));
      if (revision !== current || !consent.checked) throw Error('参考曲设置已更改，请重新核对');
    }
    return {reference:result[0], ...(result.length > 1 ? {extra_references:result.slice(1)} : {})};
  }
  return {prepareAll, async prepare(pure) { return (await prepareAll(pure)).reference || null; }};
}
