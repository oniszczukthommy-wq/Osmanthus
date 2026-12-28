// The home composer and workbench share one selection. A submitted task keeps
// its original provider, even when the user switches before a draft is ready.
(() => {
  'use strict';
  const root = document.getElementById('os-mix-28');
  if (!root) return;
  const labels = {bailian: 'HappyShrimp 2.0', yinchao: '音潮'};
  const modes = {style: '曲风', melody: '旋律', vocal: '声线', arrange: '编曲'};
  let provider = 'bailian', duration = 0, capabilities = {};
  const fields = () => ({
    provider,
    ...(provider === 'bailian' && duration ? {duration_seconds: duration} : {})
  });
  const durationLabel = n => n ? (n % 60 === 0 ? n / 60 + ' 分钟' : n + ' 秒') : '自动时长';
  const modelName = (id, ref) => id === 'yinchao' ? (ref ? '音潮 V3.5' : '音潮 V4.5') : labels.bailian;
  const refs = d => [d.reference, ...(d.extra_references || [])].filter(Boolean);
  const versionCount = '生成 2 版';
  function chargeLabel(id, count) {
    return id === 'bailian' ? (count ? '预计 ¥0.80' : '预计 ¥0.40') : '消耗 2 次歌曲额度';
  }
  const priceLabel = (id, count) => versionCount + ' · ' + chargeLabel(id, count);
  function summary(d) {
    const used = refs(d);
    const isAli = d.provider === 'bailian';
    const name = modelName(isAli ? 'bailian' : 'yinchao', used.length);
    const seconds = isAli ? (d.duration_seconds ? '目标 ' : '') + durationLabel(d.duration_seconds) : '';
    return {
      model: [name, seconds].filter(Boolean).join(' · '),
      price: priceLabel(d.provider, used.length),
      references: used.map(r => (isAli ? modes[r.mode] || '参考' : '相似度 ' + r.similarity) + ' · ' + r.name)
    };
  }
  function confirmation(d) {
    const detail = summary(d);
    return [detail.model, ...detail.references, detail.price].join(' ｜ ');
  }
  const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  const paint = () => window.lucide?.createIcons({attrs:{'stroke-width':1.8}});
  function dialog(id, title, html) {
    const element = document.createElement('dialog');
    element.id = id;
    element.className = 'music-dialog';
    element.setAttribute('aria-labelledby', id + '-title');
    element.innerHTML = `<header><h2 id="${id}-title">${title}</h2>
      <button type="button" data-dismiss aria-label="关闭">${icon('x')}</button></header>${html}`;
    element.querySelector('[data-dismiss]').onclick = () => element.close();
    element.addEventListener('click', event => {
      if (event.target !== element) return;
      const rect = element.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) element.close();
    });
    root.append(element);
    return element;
  }

  const options = dialog('music-options', '模型与时长', `
    <form>
      <div class="music-providers" role="group" aria-label="选择音乐模型">
        <button type="button" data-provider="bailian">${icon('audio-lines')}<b>HappyShrimp 2.0</b><span>阿里百炼</span>${icon('check')}</button>
        <button type="button" data-provider="yinchao">${icon('waves')}<b>音潮</b><span>备用</span>${icon('check')}</button>
      </div>
      <div class="music-length">
        <div class="music-counter">
          <label for="music-seconds">目标时长</label>
          <div class="music-number">
           <button type="button" aria-label="减少一秒" data-adjust="-1">${icon('minus')}</button>
           <input id="music-seconds" aria-label="自定义秒数，10 到 600" type="number" inputmode="numeric" step="1" min="10" max="600" placeholder="自动">
           <span>秒</span>
           <button type="button" aria-label="增加一秒" data-adjust="1">${icon('plus')}</button>
          </div>
        </div>
        <div role="group" aria-label="常用时长">${[0,30,60,120,180].map(n =>
          `<button type="button" data-seconds="${n}">${n ? n + 's' : '自动'}</button>`).join('')}</div>
        </div>
      <p data-restriction role="alert" hidden></p>
      <footer><span data-estimate></span><button type="submit" data-confirm>${icon('check')}应用设置</button></footer>
    </form>`);
  const query = selector => options.querySelector(selector);
  const seconds = query('#music-seconds');
  let choice;
  function preview() {
    for (const button of options.querySelectorAll('[data-provider]')) {
      const id = button.dataset.provider;
      button.setAttribute('aria-pressed', choice === id);
      button.querySelector('span').textContent = capabilities[id]?.configured === false
        ? '未配置' : id === 'bailian' ? '阿里百炼' : '备用';
    }
    const count = Number(root.querySelector('.reference-track')?.dataset.count || 0);
    const ali = choice === 'bailian';
    seconds.disabled = query('.music-length').hidden = !ali;
    for (const button of options.querySelectorAll('[data-seconds]')) {
      button.setAttribute('aria-pressed', +button.dataset.seconds === +(seconds.value || 0));
    }
    seconds.setCustomValidity('');
    query('.music-number span').hidden = !seconds.value;
    for(const step of options.querySelectorAll('[data-adjust]')){
      step.disabled=ali&&!!seconds.value&&(+step.dataset.adjust<0?+seconds.value<=10:+seconds.value>=600);
    }
    const issue = !ali && count > 1 ? '音潮只支持 1 段参考，请先移除多余音频。'
      : !ali && count && (root.classList.contains('is-home') ? root.querySelector('#aec.instrument') : root.classList.contains('is-instrumental-create'))
        ? '音潮纯音乐不支持参考，请先移除音频。'
        : capabilities[choice]?.configured === false ? '此模型尚未配置，请先在服务端配置。' : '';
    query('[data-restriction]').textContent = issue;
    query('[data-restriction]').hidden = !issue;
    query('[data-confirm]').disabled = !!issue;
    query('[data-estimate]').textContent = priceLabel(choice, count);
  }
  function render() {
    const name = labels[provider];
    const time = provider === 'bailian' && duration ? ' · ' + duration + 's' : '';
    for (const button of root.querySelectorAll('[data-music-model]')) {
      button.querySelector('b').textContent = name + time;
      button.querySelector('span').textContent = (provider === 'bailian' ? '百炼' : '音潮') + time;
      button.title = name + ' · ' + (provider === 'bailian' ? durationLabel(duration) : '备用模型');
      button.setAttribute('aria-label', '选择音乐模型和时长，当前 ' + button.title);
    }
  }
  function mount(slot) {
    if (!slot || slot.querySelector('[data-music-model]')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.musicModel = '';
    button.setAttribute('aria-haspopup', 'dialog');
    button.innerHTML = '<b></b><span></span><svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.7"/></svg>';
    button.onclick = () => {
      choice = provider;
      seconds.value = duration || '';
      preview();
      paint();
      options.showModal();
      query('[aria-pressed=true]')?.focus();
    };
    slot.prepend(button);
    render();
  }
  function restore(saved) {
    if (!saved || !Object.hasOwn(labels, saved.provider)) return;
    const next = saved.duration_seconds;
    duration = Number.isInteger(next) && next >= 10 && next <= 600 ? next : 0;
    provider = saved.provider;
    render();
    window.dispatchEvent(new CustomEvent('osmanthus:music-model-change', {detail: fields()}));
  }
  options.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.provider) choice = button.dataset.provider;
    else if(button.dataset.adjust){
      seconds.value=Math.min(600,Math.max(10,Number(seconds.value||60)+Number(button.dataset.adjust)));
    }
    else if ('seconds' in button.dataset) seconds.value = +button.dataset.seconds || '';
    else return;
    preview();
  });
  seconds.oninput = preview;
  seconds.onfocus = () => seconds.select();
  seconds.oninvalid = () => seconds.setCustomValidity('请输入 10 到 600 之间的整数，留空为自动');
  seconds.addEventListener('input',()=>seconds.setCustomValidity(''));
  options.addEventListener('keydown',event=>{
    const group=event.target.closest('[role=group]');
    if(!group||!['ArrowLeft','ArrowRight'].includes(event.key))return;
    const buttons=[...group.querySelectorAll('button')];
    const next=buttons[(buttons.indexOf(event.target)+(event.key==='ArrowLeft'?-1:1)+buttons.length)%buttons.length];
    event.preventDefault();next.focus();next.click();
  });
  query('form').onsubmit = event => {
    event.preventDefault();
    preview();
    if (query('[data-confirm]').disabled) return;
    restore({provider: choice, duration_seconds: +seconds.value});
    options.close();
  };

  const approval = dialog('music-confirm', '确认生成', `
    <div class="music-brief">
      <div class="music-song"><div class="music-pressing" aria-hidden="true"><div class="music-jacket">${icon('disc-3')}</div></div>
        <div><strong></strong><span></span></div></div>
      <details><summary>${icon('notebook-text')}<b></b>${icon('chevron-down')}</summary><p></p></details>
    </div>
    <div class="music-facts">${icon('audio-lines')}<span data-model></span><span data-count></span></div><p data-refs hidden></p>
    <p data-restriction role="alert" hidden></p>
    <footer><span data-cost></span><button type="button" data-edit>返回修改</button><button type="button" data-confirm>${icon('audio-lines')}确认生成</button></footer>`);
  async function confirm(payload) {
    if (approval.open) return false;
    const find = selector => approval.querySelector(selector);
    const detail = summary(payload);
    const vocals = payload.instrumental ? '纯音乐' : payload.lyrics ? '自定义歌词' : 'AI 作词演唱';
    const brief = payload.prompt || payload.brief || payload.lyrics || '';
    const name = payload.title?.trim() || brief.match(/(?:叫|名为|歌名[是为]?|题为)\s*《([^》\n]{1,36})》/)?.[1];
    find('strong').textContent = name || vocals;
    find('.music-brief p').textContent = brief;
    find('.music-brief span').textContent = [name && vocals, payload.style, payload.voice].filter(Boolean).join('　');
    const disclosure = find('.music-brief details');
    disclosure.open = false;
    disclosure.hidden = !brief;
    find('.music-brief b').textContent = !payload.prompt && !payload.brief && payload.lyrics ? '查看歌词' : '创作描述';
    const jacket=find('.music-jacket');
    const art=root.classList.contains('is-home')&&root.querySelector('.sleeve[data-pos="0"] .uiArt');
    jacket.replaceChildren();
    if(art){
     const cover=getComputedStyle(art);
     for(const key of ['backgroundImage','backgroundPosition','backgroundSize'])jacket.style[key]=cover[key];
    }else{jacket.removeAttribute('style');jacket.innerHTML=icon('disc-3');}
    find('[data-model]').textContent = detail.model;
    find('[data-refs]').hidden = !detail.references.length;
    find('[data-refs]').textContent = detail.references.join('\n');
    find('[data-count]').textContent = versionCount;
    find('[data-cost]').textContent = chargeLabel(payload.provider, refs(payload).length);
    const disabled = capabilities[payload.provider]?.configured === false;
    find('[data-restriction]').textContent = disabled ? '当前模型尚未配置，请返回切换。' : '';
    find('[data-restriction]').hidden = !disabled;
    find('[data-confirm]').disabled = disabled;
    approval.returnValue = '';
    find('[data-confirm]').onclick = () => approval.close('generate');
    find('[data-edit]').onclick=()=>approval.close('edit');
    paint();
    approval.showModal();
    find('[data-edit]').focus({preventScroll:true});
    return new Promise(resolve => approval.addEventListener('close', () => {
      const decision = approval.returnValue;
      resolve(decision === 'generate');
      if (decision === 'generate') return;
      requestAnimationFrame(() => {
        if (document.querySelector('dialog[open]')) return;
        const home = root.classList.contains('is-home');
        const edit = home ? '#rs-suno-idea' : payload.mode === 'advanced' ? '#studio-custom-style' : '#studio-simple-prompt';
        const trigger = home ? '#aec [data-act="make"]' : '#studio-generate-song';
        const target = root.querySelector(decision === 'edit' ? edit : trigger);
        if (target?.getClientRects().length && !target.disabled) target.focus({preventScroll:true});
      });
    }, {once:true}));
  }
  window.OsmanthusMusic = {mount, fields, restore, confirmation, confirm,
    configured: id => capabilities[id]?.configured
  };
  mount(root.querySelector('[data-create-form]'));
  fetch('/api/music/capabilities', {cache:'no-store'}).then(r => r.ok ? r.json() : null).then(result => {
    capabilities = result?.providers || {};
    if (options.open) preview();
    window.dispatchEvent(new Event('osmanthus:capabilities-ready'));
  }).catch(() => { /* A temporary capability lookup failure must never switch providers. */ });
})();
