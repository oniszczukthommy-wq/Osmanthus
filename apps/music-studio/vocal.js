// The domestic voice and melody products have mutually exclusive controls.
(() => {
  'use strict';
  const root = () => document.getElementById('vocal');
  const api = '/api/workshop/vocal';
  const esc = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const marks = {
    fresh: 'M20 10a8 8 0 1 0-1.5 7M20 4v6h-6',
    vocal: 'M9 6a3 3 0 1 1 6 0v6a3 3 0 1 1-6 0zM5 11a7 7 0 1 0 14 0M12 18v3M9 21h6',
    melody: 'M9 17V6l11-3v12M9 10l11-3M9 17a3 3 0 1 0-6 0 3 3 0 0 0 6 0M20 15a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
    create: 'M3 10v4M7 6v12M12 3v18M17 6v12M21 10v4',
    link: 'M10 14l4-4M8 10l-2 2a4.2 4.2 0 0 0 6 6l2-2M16 14l2-2a4.2 4.2 0 0 0-6-6l-2 2',
    download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
    open: 'M14 4h6v6m0-6-9 9M10 5H4v15h15v-6',
  };
  const icon = key => `<svg class="tool-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="${marks[key]}"/></svg>`;
  const names = { clone: '创建音色', vocal: '指定歌手', melody: '按旋律演唱' };
  const drafts = new Map();
  let sequence = 0;
  async function request(route, body) {
    const options = { mode: 'same-origin', redirect: 'error', cache: 'no-store' };
    if (body)
      Object.assign(options, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', 'X-Osmanthus-Edit': '1' },
      });
    const res = await fetch(api + route, options);
    const result = await res.json().catch(() => ({}));
    if (!res.ok || !Object.keys(result).length) throw Error(result.error || '暂时无法核对任务，请刷新记录');
    return result;
  }

  function receipt(job, song) {
    const query = new URLSearchParams({ song, id: job.id });
    const file = api + '/audio?' + query;
    return `<article class="vc-job">
      <h3>${names[job.mode]} <small>${esc(new Date(job.created * 1000).toLocaleString('zh-CN'))}</small></h3>
      <p>${esc(job.message)}${job.watermarked ? ' · 末尾包含服务商水印' : ''}</p>
      ${job.task ? `<small>任务号 ${esc(job.task)}</small>` : ''}
      ${job.status === 'pending' ? `<button data-vc="poll" data-id="${esc(job.id)}">${icon('fresh')}查询原任务</button>` : ''}
      ${
        job.status === 'ready'
          ? `<audio controls preload="none" src="${esc(file)}" aria-label="试听已生成的歌曲"></audio>
      <div class="vc-actions"><a class="button" href="${esc(file)}" download="${esc(job.title)}-演唱.wav">${icon('download')}下载 WAV</a>
      ${
        job.opened
          ? `<a class="button" href="/refine?id=${esc(job.opened)}">${icon('open')}打开精修歌曲</a>`
          : `<button data-vc="open" data-id="${esc(job.id)}">${icon('open')}另存为精修歌曲</button>`
      }</div>`
          : ''
      }
    </article>`;
  }

  function singerPanel(singer, enabled) {
    if (!singer)
      return '<p>先在歌手库为当前歌曲绑定一位已授权的歌手，即可关联国内站 Vocal ID。也可以直接按旋律演唱。</p>';
    const title = `<h3>${esc(singer.name)} <small>人声 ${Math.round(singer.duration * 10) / 10} 秒</small></h3>`;
    if (singer.binding)
      return (
        title +
        `<p>已关联国内站 Vocal ID，尾号 ${esc(singer.suffix)}。本次只提交歌手标识、歌词与所填风格。</p>
        <label>风格（选填）<input name="prompt" maxlength="1024" placeholder="例如，轻声演唱，木吉他伴奏"></label>`
      );
    return (
      title +
      `<div class="vc-link"><label>已有国内站 Vocal ID
        <input name="existing" maxlength="160" spellcheck="false" autocomplete="off" placeholder="输入已获授权的音色编号"></label>
        <button data-vc="link">${icon('link')}关联到歌手</button></div>
        <p>仅在本机记录关联。其他歌曲选用这位歌手后可以复用，撤回后停止使用。</p>
        <details><summary>用已授权人声创建音色</summary>
        <p>${
          singer.duration < 15
            ? '创建音色至少需要 15 秒人声，请在歌手库准备更长的录音。'
            : '将上传这段人声的前 ' +
              Math.min(singer.duration, 29.9).toFixed(1) +
              ' 秒到 Mureka 国内站创建可复用的音色。此操作单独计次，可能收费。'
        }</p>
        <p>本机撤回会阻止继续调用，已传到国内站的音色需要在该站另行管理。</p>
        <button data-vc="clone" ${enabled && singer.duration >= 15 ? '' : 'disabled'}>${icon('create')}核对并创建音色</button></details>`
    );
  }

  async function mount(context, feedback = '') {
    const el = root();
    if (!el) return;
    const ticket = ++sequence,
      { song, revision, notes, start, end, lines } = context;
    el.querySelectorAll('audio').forEach((a) => a.pause());
    el.innerHTML = '<p role="status">正在读取本机任务…</p>';
    let result;
    try {
      result = await request('?song=' + encodeURIComponent(song));
      if (ticket !== sequence) return;
      if (result.revision !== revision) throw Error('歌曲已经更新，请重新打开歌曲再提交。');
    } catch (error) {
      if (ticket !== sequence) return;
      el.innerHTML = `<p role="alert">${esc(error.message)}</p><button>重新读取</button>`;
      el.querySelector('button').onclick = () => mount(context);
      return;
    }
    const { singer, cap, jobs } = result;
    const last = Math.max(0, ...notes.map((n) => n.end));
    const valid =
      start >= 0 && end - start >= 5 && end - start <= 60 && last >= 5 && last <= end - start + 0.0001;
    const key = song + ':' + revision;
    if (!drafts.has(key))
      drafts.set(key, {
        lyrics: lines.map((row) => row.text).join('\n'),
        prompt: '',
        mode: valid && !singer?.binding ? 'melody' : 'vocal',
      });
    const draft = drafts.get(key);
    const pending = jobs.some((j) => ['unknown', 'pending'].includes(j.status));
    el.innerHTML = `<div class="vc-head"><div><h2>云端演唱</h2>
      <p>Mureka 国内站 · 本机已用 ${cap.used} / ${cap.limit} 次</p></div>
      <button data-vc="refresh">${icon('fresh')}刷新记录</button></div>
      <div class="vc-layout">
        <div class="vc-compose">
          <div class="vc-actions" role="group" aria-label="演唱方式">
            <button data-mode="vocal">${icon('vocal')}指定歌手</button><button data-mode="melody">${icon('melody')}按旋律演唱</button>
          </div>
          <div class="vc-sub" data-view="vocal">${singerPanel(singer, cap.enabled)}</div>
          <div class="vc-sub" data-view="melody">
            <h3>${notes.length} 个音符 <small>选区 ${Number(start).toFixed(2)} – ${Number(end).toFixed(2)} 秒</small></h3>
            <p>${
              valid
                ? '只上传这段 MIDI 和歌词。声音由模型选择，不使用歌手音色或风格提示。'
                : '请在「旋律与 MIDI」中准备 5 至 60 秒的选区，最后一个音符至少延续到第 5 秒。'
            }</p>
          </div>
          <label>演唱歌词<textarea rows="7" name="lyrics" maxlength="5000" placeholder="输入想让歌手唱出的歌词"></textarea></label>
          <p class="vc-note">${esc(cap.reason || '每次生成一首新歌，保留原工程。创建音色和生成歌曲各计一次，实际费用以国内站为准。')}</p>
          <label class="vc-consent"><input type="checkbox" name="authorized"><span>我有权使用所选素材和歌词，同意本次操作及所列内容的上传。</span></label>
          <button class="vc-primary" data-vc="submit">${icon('create')}核对并生成一首</button>
          <div role="status" aria-live="polite">${esc(feedback)}</div>
        </div>
        <div class="vc-history"><h3>本曲任务</h3>
          ${
            jobs.length
              ? jobs.map((job) => receipt(job, song)).join('')
              : '<p>暂无任务</p>'
          }</div>
      </div>`;
    const field = (name) => el.querySelector('[name="' + name + '"]');
    const status = el.querySelector('[role=status]');
    const button = el.querySelector('[data-vc=submit]');
    function update() {
      const vocal = draft.mode === 'vocal';
      el.querySelectorAll('[data-view]').forEach((view) => (view.hidden = view.dataset.view !== draft.mode));
      el.querySelectorAll('[data-mode]').forEach((b) =>
        b.setAttribute('aria-pressed', b.dataset.mode === draft.mode),
      );
      button.disabled = !cap.enabled || !(vocal ? singer?.binding : valid) || !draft.lyrics.trim();
    }
    for (const name of ['lyrics', 'prompt']) {
      const input = field(name);
      if (!input) continue;
      input.value = draft[name];
      input.oninput = () => {
        draft[name] = input.value;
        field('authorized').checked = false;
        update();
      };
    }
    if (field('existing')) field('existing').oninput = () => { field('authorized').checked = false; };
    update();
    let busy = false;
    el.onclick = async (event) => {
      const target = event.target.closest('button');
      if (!target || busy || ticket !== sequence) return;
      const { vc, mode, id } = target.dataset;
      if (mode) {
        draft.mode = mode;
        field('authorized').checked = false;
        update();
        return;
      }
      if (vc === 'refresh') return mount(context);
      const body = { song, revision };
      let route = vc,
        message;
      try {
        if (vc === 'open' || vc === 'poll') body.id = id;
        else {
          const authorized = field('authorized').checked;
          if (!authorized) field('authorized').focus();
          if (!authorized) throw Error('请先确认素材授权和本次上传范围。');
          body.authorized = true;
          if (vc === 'link') {
            body.singer = singer.id;
            body.vocal_id = field('existing').value.trim();
            if (!/^[A-Za-z0-9_-]{1,160}$/.test(body.vocal_id)) throw Error('请填写有效的国内站 Vocal ID。');
            if (
              !await window.confirmMusicAction({
                title:`关联到「${singer.name}」？`, message:'请确认你有权使用此 Vocal ID。仅保存到本机，不上传或收费。', accept:'授权并关联'
              })
            )
              return;
          } else {
            route = 'submit';
            body.mode = vc === 'clone' ? 'clone' : draft.mode;
            if (body.mode !== 'clone') body.lyrics = draft.lyrics.trim();
            if (body.mode === 'melody') Object.assign(body, { notes, start, end });
            else {
              body.singer = singer.id;
              if (body.mode === 'vocal')
                Object.assign(body, { binding: singer.binding, prompt: draft.prompt.trim() });
            }
            const detail =
              body.mode === 'clone'
                ? `上传「${singer.name}」的前 ${Math.min(singer.duration, 29.9).toFixed(1)} 秒人声并创建音色`
                : body.mode === 'melody'
                  ? `上传 ${notes.length} 个 MIDI 音符及歌词，生成一首歌`
                  : `提交「${singer.name}」的 Vocal ID、歌词和所填风格，生成一首歌`;
            const warning = pending ? '本曲还有未完成或待核实的任务，继续会新建另一次请求。\n' : '';
            if (
              !await window.confirmMusicAction({
                title:'提交到 Mureka 国内站？',
                message:warning+detail+'。占用 1 次本机额度，可能产生费用，提交后无法撤销。',
                accept:'确认提交'
              })
            )
              return;
            body.request_id = crypto.randomUUID();
            body.confirmed = true;
          }
        }
        busy = true;
        el.querySelector('.vc-layout').inert = true;
        el.querySelector('[data-vc=refresh]').disabled = true;
        status.textContent = vc === 'poll' ? '正在查询原任务…' : '正在处理，请勿重复提交…';
        const saved = await request('/' + route, body);
        if (ticket !== sequence) return;
        message =
          vc === 'link'
            ? '已关联到本机歌手。'
            : vc === 'open'
              ? '已另存为新歌曲，请点击「打开精修歌曲」。'
              : saved.message;
        await mount(context, message);
      } catch (error) {
        if (ticket !== sequence) return;
        status.textContent =
          error instanceof TypeError ? '连接中断，请先刷新记录并核对原任务，勿重复付费提交。' : error.message;
        if (busy && route === 'submit') field('authorized').checked = false;
      } finally {
        busy = false;
        if (ticket === sequence) {
          el.querySelector('.vc-layout').inert = false;
          el.querySelector('[data-vc=refresh]').disabled = false;
        }
      }
    };
  }
  window.mountVocal = mount;
})();
