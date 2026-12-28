// Singer references remain local. Binding a singer never initiates synthesis.
(() => {
  'use strict';
  const base = '/api/workshop/singers';
  const root = () => document.getElementById('singers');
  const esc = value => String(value).replace(/[&<>"']/g, c =>
    ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
  const marks = {
    fresh: 'M20 10a8 8 0 1 0-1.5 7M20 4v6h-6',
    save: 'm5 12 5 5L20 7',
    link: 'M10 14l4-4M8 10l-2 2a4.2 4.2 0 0 0 6 6l2-2M16 14l2-2a4.2 4.2 0 0 0-6-6l-2 2',
    unlink: 'M3 3l18 18M8 10l-2 2a4.2 4.2 0 0 0 6 6l2-2m2-2 2-2a4.2 4.2 0 0 0-6-6l-2 2',
    export: 'M12 15V3m-5 5 5-5 5 5M4 14v5h16v-5',
    download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
    mv: 'M3 10h18v10H3zM3 10 2 6l18-4 1 4-18 4M7 5l3 3m3-4 3 3m-6 6v4l4-2z',
    revoke: 'M12 3 4 6v6c0 4 5 8 8 9 3-1 8-5 8-9V6zM9 12h6',
  };
  const icon = key => `<svg class="tool-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="${marks[key]}"/></svg>`;
  const labels = {voice: '人声', portrait: '角色图'};
  const local = {mode: 'same-origin', redirect: 'error', cache: 'no-store'};
  let state, serial = 0;
  const urls = new Map();
  const visibility = new MutationObserver(() => {
    if (root()?.hidden) root().querySelectorAll('audio').forEach(audio => audio.pause());
  });
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('osmanthus-singers') : null;

  async function request(url, data) {
    const options = {...local};
    if (data) {
      options.method = 'POST';
      options.body = data instanceof Blob ? data : JSON.stringify(data);
      options.headers = {'X-Osmanthus-Edit': '1',
        'Content-Type': data instanceof Blob ? 'application/octet-stream' : 'application/json'};
    }
    const response = await fetch(url, options);
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !Object.keys(body).length) throw Error(body.error || '未能读取本机歌手库，请刷新后重试');
    return body;
  }

  function notice(message, error = false) {
    const status = root().querySelector('[role=status]');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('sg-error', error);
  }

  function releasePreviews() {
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
    root()?.querySelectorAll('audio').forEach(audio => audio.pause());
  }

  function pauseOthers(event) {
    root().querySelectorAll('audio').forEach(audio => {
      if (audio !== event.target) audio.pause();
    });
  }

  function draft() {
    return `<form class="sg-create" id="singerForm">
      <div class="sg-inputs">
        <label>歌手名<input name="singer" maxlength="40" placeholder="给这组素材起个名字" required></label>
        <label>素材来源<select name="source" required>
          <option value="">选择来源</option><option value="own">本人声音与自有形象</option>
          <option value="permission">已获权利人授权</option>
        </select></label>
        <label>人声参考<input name="voice" type="file" required accept=".wav,.mp3,.flac">
          <small>WAV、MP3 或 FLAC，最长 2 分钟，最大 20 MB。用作采样时，请单独唱一个平稳的长元音。</small>
          <audio hidden controls preload="metadata" aria-label="试听所选人声"></audio>
        </label>
        <label>角色图（选填）<input name="portrait" type="file" accept=".png,.jpg,.jpeg,.webp">
          <small>JPG、PNG 或 WebP，最大 10 MB</small>
          <img hidden class="sg-art" alt="所选角色图预览">
        </label>
      </div>
      <label class="sg-consent"><input type="checkbox" required name="authorized">
        <span>我有权保存、试听和复用所选人声与角色图，并同意将它们保存在本机。</span></label>
      <button class="sg-primary" type="submit">${icon('save')}保存到歌手库</button>
    </form>`;
  }

  function row(singer) {
    const {id, name, source, uses, portrait, voice, authorizedAt, duration} = singer;
    const selected = id === state.selected;
    const date = new Date(authorizedAt * 1000).toLocaleDateString('zh-CN');
    return `<article class="sg-item" data-singer="${esc(id)}">
      ${portrait ? `<img class="sg-art" loading="lazy" alt="${esc(name)}的角色图" src="${esc(portrait)}">` :
        `<span class="sg-art sg-letter" aria-hidden="true">${esc(Array.from(name)[0])}</span>`}
      <div class="sg-info">
        <h3>${esc(name)}${selected ? '<span>当前歌曲已绑定</span>' : ''}</h3>
        <small class="sg-meta"><span>${source === 'own' ? '本人素材' : '权利人授权'}</span><span>${date}</span><span>人声 ${Math.round(duration * 10) / 10} 秒</span><span>已绑定 ${uses} 首</span></small>
        <audio controls preload="${selected ? 'metadata' : 'none'}" aria-label="试听${esc(name)}，${duration} 秒" src="${esc(voice)}"></audio>
      </div>
      <div class="sg-actions" role="group" aria-label="${esc(name)}">
        ${state.song ? `<button data-sg="bind" class="${selected ? '' : 'sg-primary'}">${icon(selected ? 'unlink' : 'link')}${selected ? '解除绑定' : '绑定当前歌曲'}</button>` : ''}
        <details><summary>${icon('export')}导出素材</summary><div class="sg-exports">
          ${['voice', 'portrait'].filter(kind => singer[kind]).map(kind =>
            `<button data-sg="download" data-kind="${kind}">${icon('download')}下载${labels[kind]}</button>
             <button data-sg="mv" data-kind="${kind}">${icon('mv')}${labels[kind]}存入 MV 素材库</button>`).join('')}
        </div></details>
        <button class="sg-revoke" data-sg="revoke">${icon('revoke')}撤回授权</button>
      </div>
    </article>`;
  }

  function render() {
    const active = state.singers.filter(s => !s.revokedAt);
    const history = state.singers.filter(s => s.revokedAt);
    const current = active.find(s => s.id === state.selected);
    const subtitle = state.song ? `《${esc(state.title)}》${current ? '已绑定 ' + esc(current.name) : '尚未绑定歌手'}`
      : '选一首歌后，就能绑定已保存的歌手';
    root().innerHTML = `<div class="sg-head"><div>
        <h2>歌手库</h2><p>${subtitle}。绑定只关联参考素材，不会替换原唱。</p>
      </div><button data-sg="refresh">${icon('fresh')}刷新</button></div>
      <div role="status" aria-live="polite"></div>
      <details class="sg-new" ${active.length ? '' : 'open'}><summary>添加歌手</summary>${draft()}</details>
      <div class="sg-list">${active.map(row).join('')}</div>
      ${history.length ? `<details class="sg-history"><summary>已撤回的授权（${history.length}）</summary>
        ${history.map(s => `<p>${esc(s.name)} · ${new Date(s.revokedAt * 1000).toLocaleDateString('zh-CN')} 撤回</p>`).join('')}
      </details>` : ''}`;
  }

  async function mount(songId, message = '') {
    const el = root();
    if (!el) return;
    const token = ++serial;
    releasePreviews();
    state = null;
    el.hidden = false;
    el.innerHTML = '<div role="status">正在读取歌手库…</div>';
    el.onclick = event => onClick(event, songId);
    el.onsubmit = onSubmit;
    el.onchange = onChange;
    el.addEventListener('play', pauseOthers, true);
    visibility.observe(el, {attributes: true, attributeFilter: ['hidden']});
    try {
      const result = await request(base + '?song=' + encodeURIComponent(songId || ''));
      if (serial !== token) return;
      state = result;
      render();
      notice(message);
    } catch (error) {
      if (serial !== token) return;
      notice(error.message, true);
      el.insertAdjacentHTML('beforeend', '<button data-sg="refresh">重新读取</button>');
    }
  }

  function onChange(event) {
    const input = event.target;
    if (input.type !== 'file') return;
    const kind = input.name;
    const file = input.files[0];
    const preview = input.parentNode.querySelector('img, audio');
    if (urls.has(kind)) URL.revokeObjectURL(urls.get(kind));
    preview.removeAttribute('src');
    preview.hidden = true;
    input.setCustomValidity('');
    if (!file) return;
    if (!file.size || file.size > (kind === 'voice' ? 20 : 10) * 1024 * 1024) {
      input.setCustomValidity('文件为空或超过大小限制');
      input.reportValidity();
      return;
    }
    urls.set(kind, URL.createObjectURL(file));
    preview.src = urls.get(kind);
    preview.hidden = false;
  }

  async function run(button, action) {
    const token = serial;
    if (root().getAttribute('aria-busy') === 'true') return;
    root().setAttribute('aria-busy', 'true');
    button.disabled = true;
    notice('正在处理…');
    try {
      const message = await action();
      if (serial === token) notice(message || '');
    } catch (error) {
      if (serial === token) notice(error.message || '操作未完成，请重试', true);
    } finally {
      button.disabled = false;
      root().removeAttribute('aria-busy');
    }
  }

  async function change(route, body, message) {
    const token = serial;
    await request(base + route, body);
    channel?.postMessage('changed');
    if (token === serial) await mount(state.song, message);
  }

  function onSubmit(event) {
    event.preventDefault();
    const form = event.target;
    const fields = form.elements;
    const audio = fields.voice.files[0];
    const image = fields.portrait.files[0];
    const data = {name: fields.singer.value.trim(), source: fields.source.value,
      authorized: fields.authorized.checked, voiceBytes: audio.size, portraitBytes: image?.size || 0};
    const body = new Blob([JSON.stringify(data) + '\n', audio, image || '']);
    run(form.querySelector('button'), () => change('/create', body, '已保存到本机，可在下方试听和绑定歌曲'));
  }

  async function asset(singer, kind) {
    if (!Object.hasOwn(labels, kind) || !singer?.[kind] || singer.revokedAt) throw Error('请先选择已授权的歌手素材');
    const response = await fetch(singer[kind], local);
    if (!response.ok) throw Error('素材已撤回或不可用，请刷新歌手库');
    const name = singer.name.replace(/[/\\:*?"<>|]/g, '_') + '-' + labels[kind] + (kind === 'voice' ? '.wav' : '.png');
    return {name, blob: await response.blob()};
  }

  async function exportToMV(id, kind = 'portrait') {
    const singer = state?.singers.find(s => s.id === id);
    if (!singer?.[kind] || !Object.hasOwn(labels, kind)) throw Error('请选择已授权的歌手素材');
    if (!await window.confirmMusicAction({title:`复制${singer.name}的${labels[kind]}？`,message:'副本将存入本机 MV 素材库。撤回授权后需单独删除副本。',accept:'复制到素材库'})) return null;
    const {name, blob} = await asset(singer, kind);
    const response = await fetch('/mv/api/materials', {...local, method: 'POST',
      headers: {'X-Filename': encodeURIComponent(name)}, body: blob});
    const result = await response.json().catch(() => ({}));
    const material = result.material;
    if (!response.ok || !material?.id || material.kind !== (kind === 'voice' ? 'audio' : 'image')) {
      throw Error(result.error || '无法确认是否写入，请检查本机 MV 素材库');
    }
    return material;
  }

  async function onClick(event, song) {
    const button = event.target.closest('button[data-sg]');
    if (!button) return;
    const {sg, kind} = button.dataset;
    if (sg === 'refresh') {
      const fields = root().querySelector('form')?.elements;
      if (fields && (fields.singer.value || fields.voice.files.length || fields.portrait.files.length)
          && !await window.confirmMusicAction({title:'刷新歌手库？',message:'未保存的歌手资料将丢失。',accept:'放弃并刷新',danger:true})) return;
      return mount(song);
    }
    const singer = state.singers.find(s => s.id === button.closest('[data-singer]')?.dataset.singer);
    if (!singer) return;
    const {id, name} = singer;
    run(button, async () => {
      if (sg === 'bind') {
        const selected = state.selected;
        const next = selected === id ? null : id;
        if (selected && next && !await window.confirmMusicAction({title:'更换歌手？',message:`将《${state.title}》的歌手改为「${name}」。`,accept:'更换歌手'})) return;
        return change('/bind', {id: next, expected: selected, song: state.song},
          next ? '已将参考素材绑定到当前歌曲' : '已解除当前歌曲的绑定');
      }
      if (sg === 'revoke') {
        if (!await window.confirmMusicAction({title:`撤回「${name}」的授权？`,message:'所有歌曲将解除绑定，人声和角色图将从歌手库删除，并停止新采样。保留已生成版本和导出副本。',accept:'撤回授权',danger:true})) return;
        return change('/revoke', {id}, '授权已撤回，所有歌曲均已解除与这位歌手的绑定');
      }
      if (sg === 'mv') {
        const material = await exportToMV(id, kind);
        if (material) return `${labels[kind]}已存入本机 MV 素材库，可在 MV 工程中选用`;
      } else if (sg === 'download') {
        const {name, blob} = await asset(singer, kind);
        const link = document.createElement('a');
        link.download = name;
        link.href = URL.createObjectURL(blob);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        return '已请求浏览器下载' + labels[kind];
      }
    });
  }

  if (channel) channel.onmessage = () => {
    if (!state || !root()) return;
    // Keep unsaved file selections. Remove stale media controls immediately.
    root().querySelectorAll('.sg-list audio').forEach(audio => audio.pause());
    root().querySelector('.sg-list')?.replaceChildren();
    notice('其他页面已更新歌手库，请刷新后查看。刷新会清空未保存的选择。');
  };
  window.mountSingers = mount;
  window.exportSingerToMV = exportToMV;
})();
