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

    // Only songs with no supplied artwork use the local album sheet.
    function sleeve(item, id) {
      if (!id || item.dataset.rvCover === id) return;
      let hash = 0;
      for (const letter of id) hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
      const pos = ['.35%', '50%', '99.65%'];
      item.style.setProperty('--rv-sx', pos[hash % 3]);
      item.style.setProperty('--rv-sy', pos[Math.floor(hash % 9 / 3)]);
      item.dataset.rvCover = id;
    }
    function illustration(rack) {
      const art = node('div', 'rv-print');
      art.setAttribute('aria-hidden', 'true');
      for (const key of (rack ? ['d','h','g'] : ['c','b','f'])) {
        const card = node('i', 'rv-jacket');
        sleeve(card, key);
        art.append(card);
      }
      return art;
    }
    function sleeves(scope) {
      for (const item of scope.querySelectorAll('[data-song-row],[data-candidate-card],[data-record-song],.studio-queue-row')) {
        const id = item.dataset.songRow || item.dataset.candidateCard || item.dataset.recordSong ||
          find('[data-song-play]',item)?.dataset.songPlay;
        sleeve(item, id);
        const title = find('.studio-song-title', item);
        if (title && title.title !== title.textContent) title.title = title.textContent;
      }
    }

    function arrowKeys(group) {
      group?.addEventListener('keydown', event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
        const items = [...group.querySelectorAll('button:enabled:not([hidden])')];
        const current = items.indexOf(event.target);
        const to = {ArrowLeft:current-1, ArrowRight:current+1, Home:0, End:items.length-1}[event.key];
        if (current < 0 || to == null) return;
        event.preventDefault();
        const item = items[(to + items.length) % items.length];
        item.focus();
        item.click();
      });
    }
    function choices(label) {
      const group = node('div','rv-views');
      group.setAttribute('role','group');
      group.setAttribute('aria-label',label);
      arrowKeys(group);
      return group;
    }
    function versions() {
      const index = new Map();
      for (const batch of window.osmanthusStudio?.batches || []) {
        if (batch.candidates?.length > 1) {
          for (const item of batch.candidates) index.set(item.id,{label:item.label, peers:batch.candidates});
        }
      }
      return index;
    }
    // Let the user inspect another version without playing or selecting it.
    function versionSelector(eyebrow, id) {
      const version = versions().get(id);
      if (!version) return;
      const group = choices('查看歌曲版本');
      for (const item of version.peers) {
        const tab = node('button','rv-switch',item.label);
        tab.type = 'button';
        tab.setAttribute('aria-pressed', String(item.id === id));
        if (item.id !== id) {
          tab.dataset.songDetail = item.id;
          tab.addEventListener('click', () => requestAnimationFrame(() =>
            find('main[data-studio-detail] .rv-switch[aria-pressed=true]')?.focus({preventScroll:true})
          ));
        }
        group.append(tab);
      }
      eyebrow.append(group);
    }

    if (create) {
      arrowKeys(find('.studio-mode-switch', create));
      const header = find('.studio-results-header', create);
      const simple = byId('studio-simple-prompt');
      const counter = node('span','rv-count');
      find('.studio-simple-tips',create)?.append(counter);
      const count = () => {
        if (simple) {
          counter.textContent = simple.value.length + ' / ' + simple.maxLength;
          counter.classList.toggle('rv-limit',simple.value.length >= simple.maxLength);
        }
      };
      simple?.addEventListener('input',count);
      const clear=byId('studio-clear-create');
      if(clear){
        const confirm=node('dialog','rv-clear');
        confirm.setAttribute('aria-labelledby','rv-clear-heading');
        const heading=node('h2','','清空创作内容？');
        heading.id='rv-clear-heading';
        const actions=node('div','rv-clear-actions');
        const cancel=button('继续编辑','rv-keep',()=>confirm.close());
        let confirmed=false;
        const erase=button('清空','rv-erase',()=>{
          if(clear.disabled)return confirm.close();
          confirm.close();
          confirmed=true;
          try{clear.click()}finally{confirmed=false}
          count();
          const guide=find('.studio-beginner-guide',create);
          if(guide){
            guide.open=false;
            const status=find('.studio-beginner-status',guide);
            if(status)status.textContent='';
          }
          const focus=[simple,byId('studio-custom-lyrics'),byId('studio-custom-style')].find(el=>el?.offsetHeight);
          if(focus){focus.focus({preventScroll:true});focus.scrollIntoView({block:'nearest'});}
        });
        cancel.autofocus=true;
        actions.append(cancel,erase);
        confirm.append(heading,actions);root.append(confirm);
        clear.addEventListener('click',event=>{
          if(confirmed)return;
          const populated=['studio-simple-prompt','studio-custom-lyrics','studio-custom-style','studio-custom-voice','studio-custom-title','studio-lyric-instruction'].some(id=>byId(id)?.value);
          if(!populated&&!find('.reference-track [data-tracks] > *',root))return;
          event.preventDefault();event.stopPropagation();
          if(!confirm.open)confirm.showModal();
        });
      }
      create.addEventListener('click', event => {
        if (event.target.closest('#studio-clear-create,[data-beginner-hint]')) queueMicrotask(count);
      });
      watch(create,count,{attributes:true,attributeFilter:['hidden']});
      count();
      const composer = find('.studio-composer-tab', create);
      if (composer) composer.textContent = '创作音乐';
      if (header) {
        const link = button('作品库', 'rv-link', () => navigate('library'));
        const arrow = node('i','');
        arrow.dataset.lucide = 'arrow-up-right';
        link.append(arrow);
        header.append(link);
        window.lucide?.createIcons({root:header,attrs:{width:16,height:16,'stroke-width':1.8}});
      }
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
      const toggle = choices('作品显示方式');
      const count = find('.tl-count',toolbar);
      count?.setAttribute('aria-live','polite');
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
      const make=button('创作音乐','rv-primary',()=>navigate('create'));
      make.insertAdjacentHTML('afterbegin','<i data-lucide="plus" aria-hidden="true"></i>');
      header.append(make);
      for(const tab of toggle.children){
        const symbol=tab.dataset.viewMode==='list'?'rows-3':'grid-2x2';
        tab.insertAdjacentHTML('afterbegin',`<i data-lucide="${symbol}" aria-hidden="true"></i>`);
      }
      window.lucide?.createIcons({attrs:{'stroke-width':1.8}});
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
        const index = versions();
        for (const row of rows.querySelectorAll('[data-song-row]')) {
          const version = index.get(row.dataset.songRow);
          if (version?.label && !find('.rv-version',row)) {
            find('.studio-library-cover', row)?.append(node('span','rv-version',version.label));
            const title = find('.studio-song-title',row);
            title?.setAttribute('aria-label',title.textContent + ' · ' + version.label);
          }
        }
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
        if (eyebrow) {
          const back = button('作品库', 'rv-link', () => navigate('library'));
          const arrow = node('i','');
          arrow.dataset.lucide = 'arrow-left';
          back.prepend(arrow);
          eyebrow.replaceChildren(back);
          window.lucide?.createIcons({root:eyebrow,attrs:{width:17,height:17,'stroke-width':1.8}});
          versionSelector(eyebrow, find('[data-record-song]',body)?.dataset.recordSong);
        }
      };
      refresh();
      watch(body, refresh);
    }
    mountDetail();
    watch(root, mountDetail);

    // Drawers are mounted by the player after initialization.
    function mountDrawers() {
      for (const drawer of root.querySelectorAll('.studio-drawer:not([data-rv-bound])')) {
        drawer.dataset.rvBound = '1';
        const body = find('.studio-drawer-body',drawer);
        const label = find('h2',drawer)?.textContent;
        const key = drawer.id === 'studio-queue-drawer' ? 'queue' : 'details-toggle';
        drawer.setAttribute('aria-label',label);
        const update = () => {
          sleeves(body);
          const eyebrow = find('.studio-detail-eyebrow',body);
          const index = versions();
          if (eyebrow) {
            const version = index.get(find('[data-record-song]',body)?.dataset.recordSong);
            eyebrow.textContent = version?.label || '桂花音乐';
          }
          for (const song of body.querySelectorAll('.studio-queue-row [data-song-detail]')) {
            const variant = index.get(song.dataset.songDetail)?.label;
            if (variant && !find('.rv-queue-version',song)) {
              song.append(node('span','rv-queue-version',variant));
            }
            song.title = song.innerText;
          }
        };
        update();
        watch(body,update);
        watch(drawer,() => {
          if (!drawer.hidden) find('[data-close-drawers]',drawer)?.focus({preventScroll:true});
          else if (drawer.contains(document.activeElement)) find('[data-player="'+key+'"]')?.focus({preventScroll:true});
        },{attributes:true,attributeFilter:['hidden']});
      }
    }
    mountDrawers();
    watch(root,mountDrawers);
    const menu = byId('studio-song-menu');
    watch(menu, () => {
      const banner = find('.studio-menu-song', menu);
      if (banner) sleeve(banner,find('[data-song-detail]',menu)?.dataset.songDetail);
    });
    const layers=byId('studio-dialog');
    watch(layers,()=>{
      layers.querySelectorAll('[data-for-song]').forEach(art=>sleeve(art,art.dataset.forSong));
    },{childList:true,subtree:true});
    byId('studio-dialog')?.setAttribute('aria-labelledby','studio-dialog-title');
    document.addEventListener('keydown',event => {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.altKey ||
          event.ctrlKey || document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape') {
        const close = find('.studio-drawer:not([hidden]) [data-close-drawers]');
        if (close) { event.preventDefault(); close.click(); return; }
        if (root.classList.contains('is-editor') && find('.ux-work:not(.sidebar-closed)') && !event.target.closest('input,textarea,select')) {
          find('.ux-work:not(.sidebar-closed) [data-studio-sidebar]')?.click();
          find('.sc-timeline-top [data-studio-sidebar]')?.focus();
        }
      }
      if (event.key !== '/' || event.target.closest('input, textarea, select, [contenteditable]')) return;
      const search = root.classList.contains('is-library') ? find('[data-tl-search]') :
        root.classList.contains('is-create') ? byId('studio-batch-search') : null;
      if (search && !find('.studio-drawer:not([hidden])')) {
        event.preventDefault(); search.focus(); search.select();
      }
    });

    // Keep icons in sync with buttons whose labels change as a job runs.
    const marks={
      'studio-clips-open':'Scissors','remove-track':'Trash2','segment-preview':'Headphones',
      'play-selection':'Play','undo':'Undo2','redo':'Redo2','lyric-retry':'RefreshCw',
      'create-vocal-score':'FileMusic','prepare-instruments':'Split','add-piano':'Piano','add-guitar':'Guitar',
      'add-piano-part':'Piano','generate-piano-range':'AudioLines','generate-piano-full':'Piano',
      'reorchestrate-guitar':'Guitar','add-arrangement-candidate':'Plus','choose-voice-reference':'MicVocal',
      'svc-create':'AudioWaveform','svc-apply':'Check','svc-restore':'Undo2',
      'export-wav':'Download','export-mp3':'Download','studio-export-extra':'FileDown',
      'create-vocal-candidate':'MicVocal','apply-vocal-candidate':'Check','restore-vocal-original':'Undo2'
    };
    for(const [id,symbol] of Object.entries(marks)){
      const btn=byId(id),shape=window.lucide?.icons?.[symbol];
      if(!btn||!shape||!window.lucide.createElement)continue;
      btn.classList.add('rv-command');
      const syncIcon=()=>{
        if(!btn.textContent.trim()||btn.querySelector('svg,i[data-lucide]'))return;
        const svg=window.lucide.createElement(shape,{'aria-hidden':'true','stroke-width':1.8,width:17,height:17});
        btn.prepend(svg);
      };
      syncIcon();
      watch(btn,syncIcon);
    }
    if (editor) {
      const panel = find('.ux-work',editor);
      const trigger = find('.sc-timeline-top [data-studio-sidebar]',editor);
      const syncSidebar = () => {
        const open = !panel?.classList.contains('sidebar-closed');
        trigger?.setAttribute('aria-expanded',String(open));
        if (open && trigger === document.activeElement) find('.ux-sidebar [data-studio-sidebar]',editor)?.focus({preventScroll:true});
      };
      syncSidebar();
      watch(panel,syncSidebar,{attributes:true,attributeFilter:['class']});
      const brand = find('.studio-editor-brand',editor);
      if (brand) {
        brand.setAttribute('aria-label','桂花音乐首页');
        const name = find('.studio-wordmark',brand);
        if (name) name.textContent = '桂花音乐';
      }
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
