const MAX_BYTES = 10 * 1024 * 1024;

export function checkReferenceFile(file) {
  if (!file || !/\.(mp3|wav)$/i.test(file.name) || file.name.length > 240)
    throw Error('请选择 MP3 或 WAV 文件，文件名不超过 240 个字符');
  if (!file.size || file.size > MAX_BYTES) throw Error('参考曲需大于 0 且不超过 10 MB');
}

export async function stageReference(file, similarity, authorized, send = fetch) {
  checkReferenceFile(file);
  if (!authorized) throw Error('请确认有权使用参考曲并同意提交给音潮');
  if (![0.2, 0.8, 1.3, 1.5].includes(similarity)) throw Error('请选择参考曲相似度');
  let response, data;
  try {
    response = await send('/api/creation/reference', {
      method: 'POST', body: file,
      headers: {'Content-Type': 'application/octet-stream', 'X-Reference-Name': encodeURIComponent(file.name)}
    });
    data = await response.json();
  } catch { throw Error('本机参考曲校验未完成，请重试'); }
  if (!response.ok || !data.id) throw Error(data.error || '无法校验参考曲，请重新选择');
  return {id: data.id, name: data.name, similarity, authorized: true};
}

export function initReferenceTrack(root, beforePlay, onEdit) {
  const host = root.querySelector('[data-create-form]');
  const section = document.createElement('section');
  section.className = 'reference-track';
  section.setAttribute('aria-label','参考曲写新歌');
  section.innerHTML = `
    <div class="reference-row">
      <span>参考曲<span class="reference-sub"> · 选填</span></span>
      <input type="file" accept=".mp3,.wav,audio/mpeg,audio/wav" hidden aria-label="选择参考曲">
      <button type="button" data-pick>选择音频</button>
      <button type="button" data-remove hidden>移除</button>
    </div>
    <p class="reference-sub" role="status" data-message>MP3 或 WAV，最大 10 MB</p>
    <div data-options hidden>
      <audio controls preload="metadata" aria-label="试听本地参考曲"></audio>
      <label class="reference-row">风格相似度
        <select aria-label="风格相似度">
          <option value="0.2">轻微 · 0.2</option><option value="0.8" selected>适中 · 0.8</option>
          <option value="1.3">较强 · 1.3</option><option value="1.5">最强 · 1.5</option>
        </select>
      </label>
      <p class="reference-sub">按参考曲风格写新歌，不保证保留原旋律</p>
      <label class="reference-consent"><input type="checkbox"><span>我有权使用这段音频，同意在确认歌词后将它上传至音潮生成两版歌曲</span></label>
    </div>`;
  host.prepend(section);
  const el = selector => section.querySelector(selector);
  const input = el('input[type=file]'), player = el('audio'), consent = el('input[type=checkbox]');
  const pick = el('[data-pick]'), remove = el('[data-remove]'), message = el('[data-message]');
  const strength = el('select'), options = el('[data-options]');
  let objectUrl = '', selected = null, error = '', revision = 0;
  section.addEventListener('change', onEdit);
  const reset = () => {
    onEdit();
    revision++;
    player.pause();
    player.removeAttribute('src');
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = '';
    selected = null;
    error = '';
    input.value = '';
    consent.checked = false;
    options.hidden = remove.hidden = true;
    message.textContent = 'MP3 或 WAV，最大 10 MB';
    message.classList.remove('error');
    strength.value = '0.8';
    pick.textContent = '选择音频';
  };
  const fail = text => {
    error = text;
    message.textContent = text;
    message.classList.add('error');
    remove.hidden = false;
  };
  pick.onclick = () => input.click();
  remove.onclick = reset;
  input.onchange = () => {
    const file = input.files[0];
    if (!file) return;
    reset();
    try { checkReferenceFile(file); } catch (e) { fail(e.message); return; }
    selected = file;
    message.textContent = file.name;
    options.hidden = remove.hidden = false;
    pick.textContent = '更换';
    objectUrl = URL.createObjectURL(file);
    player.src = objectUrl;
  };
  player.onplay = beforePlay;
  player.onerror = () => { if (selected && player.currentSrc === objectUrl) fail('无法试听参考曲，请换一个可播放的文件'); };
  root.addEventListener('click', event => {
    if (event.target.closest('#studio-clear-create:not(:disabled)')) reset();
    if (event.target.closest('[data-instrumental-toggle], [data-studio-nav], [data-song-play], [data-candidate-play]')) player.pause();
  });
  return {
    async prepare() {
      if (error) throw Error(error);
      if (!selected) return null;
      const current = revision, similarity = Number(strength.value);
      player.pause();
      if (!consent.checked) consent.focus();
      const reference = await stageReference(selected, similarity, consent.checked);
      if (revision !== current || !consent.checked || Number(strength.value) !== similarity)
        throw Error('参考曲设置已更改，请重新核对');
      return reference;
    }
  };
}
