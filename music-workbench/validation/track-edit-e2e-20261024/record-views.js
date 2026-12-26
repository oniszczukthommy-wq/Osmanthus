// Progressive presentation of existing Studio views. All workbench actions stay on their native controls.
(() => {
  function install() {
    const root = document.getElementById('os-mix-28');
    if (!root) return;
    const find = (selector, parent = root) => parent.querySelector(selector);
    const byId = id => document.getElementById(id);
    const create = find('[data-studio-create]');
    const library = find('.tl-library');
    const editor = find('[data-studio-editor]');
    const node = (name, style, text) => {
      const element = document.createElement(name);
      element.className = style;
      if (text) element.textContent = text;
      return element;
    };
    const button = (label, style, run) => {
      const control = node('button', style, label);
      control.type = 'button';
      control.addEventListener('click', run);
      return control;
    };
    const navigate = target => find('[data-studio-nav="' + target + '"]')?.click();
    const watch = (target, fn, options = {childList:true}) => {
      if (target) new MutationObserver(fn).observe(target, options);
    };

    // Original jacket, record grooves and die-cut flower. No network assets.
    function illustration(rack) {
      const art = node('div', 'rv-print');
      art.setAttribute('aria-hidden', 'true');
      art.innerHTML = '<svg viewBox="0 0 260 170" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<g stroke="#776e88" stroke-width="1.2"><path d="M18 84h23m-11-12v24m188 25h17m-9-9v18M66 14h10m-5-5v10"/></g>' +
        '<path d="M206 14q0 15 16 16-16 1-16 16-1-15-16-16 15-1 16-16M45 108q0 10 12 11-12 0-12 11 0-11-12-11 12-1 12-11" fill="#ffdc76"/>' +
        (rack ? '<path d="M82 53l91-32 37 99-94 29z" fill="#75dfc3"/><path d="M84 44l105-10 10 107-104 8z" fill="#b6a4ff"/>' : '') +
        '<g transform="translate(154 89)"><circle r="62" fill="#101014" stroke="#787382" stroke-width="1.5"/>' +
        [56,52,48,44,40,36,32].map(r => '<circle r="'+r+'" stroke="#45414f"/>').join('') +
        '<path d="M0 0l55-20 5 15zM0 0l-55 20-5-15z" fill="#ffffff20"/><circle r="26" fill="#ffdc76"/><circle r="5" fill="#111115"/></g>' +
        '<g transform="rotate(-12 100 90)"><rect x="48" y="36" width="106" height="108" rx="5" fill="#111115"/>' +
        '<rect x="46" y="32" width="106" height="108" rx="4" fill="'+(rack ? '#ffdc76' : '#ff7448')+'"/>' +
        '<path d="M53 32v108M59 128h39m-39 4h28" stroke="#181521" stroke-width="1.3"/>' +
        '<g transform="translate(102 81)" fill="#26212c">' +
        Array.from({length:9}, (_,i)=>'<ellipse cy="-19" rx="10" ry="20" transform="rotate('+i*40+')"/>').join('') +
        '<circle r="12" fill="'+(rack?'#ff7448':'#b6a4ff')+'"/><circle r="3" fill="#19151f"/></g></g></svg>';
      return art;
    }

    // Assign a repeatable colour to cover placeholders, shared by cards and details.
    function sleeves(scope) {
      for (const item of scope.querySelectorAll('[data-song-row],[data-candidate-card],[data-record-song]')) {
        const id = item.dataset.songRow || item.dataset.candidateCard || item.dataset.recordSong;
        let hash = 0;
        for (const letter of id) hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
        item.dataset.rvTint = String(hash % 4);
      }
    }

    if (create) {
      const header = find('.studio-results-header', create);
      const composer = find('.studio-composer-tab', create);
      if (composer) composer.textContent = '创作音乐';
      if (header) header.append(button('作品库 ↗', 'rv-link', () => navigate('library')));
      const empty = find('[data-create-results-empty]', create);
      if (empty) {
        empty.prepend(illustration(false));
        empty.append(button('开始写歌', 'rv-link', () => {
          const advanced = !find('[data-create-advanced]', create).hidden;
          const field = byId(!advanced ? 'studio-simple-prompt' :
            root.classList.contains('is-instrumental-create') ? 'studio-custom-style' : 'studio-custom-lyrics');
          const details = field.closest('details');
          if (details) details.open = true;
          field.focus({preventScroll:true});
          field.scrollIntoView({block:'center'});
        }));
      }
      const results = byId('studio-batches');
      const query = byId('studio-batch-search');
      if (results && query) {
        const noMatch = node('div', 'rv-no-results', '没有匹配的作品');
        noMatch.append(button('清空搜索', 'rv-link', () => {
          query.value = '';
          query.dispatchEvent(new Event('input', {bubbles:true}));
          query.focus();
        }));
        results.after(noMatch);
        const refresh = () => {
          const entries = results.querySelectorAll('[data-batch],[data-search-title]');
          noMatch.hidden = !query.value.trim() || !entries.length || Array.from(entries).some(row => !row.hidden);
          sleeves(results);
        };
        refresh();
        watch(results, refresh, {childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
        query.addEventListener('input', () => queueMicrotask(refresh));
      }
    }

    function mountLibrary() {
      if (!library || !root.classList.contains('is-library') || find('.rv-views', library)) return;
      const header = find('.tl-header', library);
      const toolbar = find('.tl-toolbar', library);
      const empty = find('.tl-empty', library);
      const rows = find('.tl-rows', library);
      const title = find('.tl-heading h2', library);
      if (title) title.textContent = '我的作品';
      const toggle = node('div', 'rv-views');
      toggle.setAttribute('role', 'group');
      toggle.setAttribute('aria-label', '作品显示方式');
      const set = value => {
        rows.classList.toggle('rv-gallery', value === 'covers');
        for (const child of toggle.children) child.setAttribute('aria-pressed', String(child.dataset.viewMode === value));
      };
      for (const [value, name] of [['list','列表'],['covers','封面']]) {
        const tab = button(name, 'rv-switch', () => {
          set(value);
          try { localStorage.setItem('osmanthus:library-layout:v1', value); } catch { /* Tab only. */ }
        });
        tab.dataset.viewMode = value;
        toggle.append(tab);
      }
      toolbar.append(toggle);
      header.append(button('＋ 创作音乐', 'rv-primary', () => navigate('create')));
      let layout;
      try { layout = localStorage.getItem('osmanthus:library-layout:v1'); } catch { /* Private window. */ }
      set(layout === 'covers' ? 'covers' : 'list');
      empty?.prepend(illustration(true));
      const reset = button('查看全部', 'rv-link', () => {
        const search = find('[data-tl-search]', toolbar), sort = find('select', toolbar);
        search.value = '';
        search.dispatchEvent(new Event('input', {bubbles:true}));
        if (sort) { sort.value = 'new'; sort.dispatchEvent(new Event('change', {bubbles:true})); }
      });
      empty?.append(reset);
      const refresh = () => {
        reset.hidden = !find('[data-tl-search]', toolbar)?.value && find('select', toolbar)?.value !== 'favorite';
        sleeves(rows);
      };
      refresh();
      watch(rows, refresh);
    }
    mountLibrary();
    watch(root, mountLibrary, {attributes:true,attributeFilter:['class']});

    function mountDetail() {
      const body = find('[data-studio-detail] .studio-detail-body');
      if (!body || body.dataset.rvBound) return;
      body.dataset.rvBound = '1';
      const refresh = () => {
        sleeves(body);
        const eyebrow = find('.studio-detail-eyebrow', body);
        if (eyebrow) eyebrow.replaceChildren(button('← 作品库', 'rv-link', () => navigate('library')));
      };
      refresh();
      watch(body, refresh);
    }
    mountDetail();
    watch(root, mountDetail);

    if (editor) {
      const logo = find('.os-logo');
      const oldMark = find('.studio-editor-brand .studio-brandmark', editor);
      if (logo && oldMark) oldMark.replaceWith(logo.cloneNode(true));
      const title = byId('song-title');
      if (title?.hidden) {
        const current = node('span', 'rv-current');
        title.after(current);
        const update = () => { current.textContent = title.textContent; current.title = title.textContent; };
        update();
        watch(title, update);
      }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, {once:true});
  else install();
})();
