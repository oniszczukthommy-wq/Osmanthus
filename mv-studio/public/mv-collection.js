// Filter and rearrange the current user's MV entries without fetching their media.
export function mountCollection(list, projects) {
  if (!list || !projects.length) return;
  const tools = document.createElement('section');
  tools.className = 'mv-collection-tools';
  tools.setAttribute('aria-label', '查找 MV');
  const entries = Array.from(list.children);
  const svg = paths => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  tools.innerHTML = `<h2>创作项目 <span aria-live="polite"></span></h2>
    <label>${svg('<circle cx="10.5" cy="10.5" r="7.3"/><path d="m16 16 5 5"/>')}<input type="search" aria-label="搜索项目" placeholder="搜索项目" maxlength="100"></label>
    <select aria-label="按进度筛选"><option value="">全部进度</option><option value="draft">待设计</option><option value="plan">已有方案</option><option value="done">已有成片</option></select>
    <div role="group" aria-label="项目视图">
      <button type="button" title="封面视图" aria-label="封面视图" aria-pressed="true">${svg('<path d="M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z"/>')}</button>
      <button type="button" title="列表视图" aria-label="列表视图" aria-pressed="false">${svg('<path d="M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12"/>')}</button>
    </div>`;
  list.before(tools);
  const empty = document.createElement('div');
  empty.className = 'mv-no-results';
  empty.innerHTML = '找不到符合条件的项目。<button type="button">清除筛选</button>';
  list.after(empty);
  const search = tools.querySelector('input'), filter = tools.querySelector('select');
  function update() {
    let count = 0;
    const term = search.value.trim().toLocaleLowerCase();
    entries.forEach((entry, index) => {
      const item = projects[index];
      const status = item.generated ? 'done' : item.plan ? 'plan' : 'draft';
      entry.hidden = (filter.value && status !== filter.value) || !String(item.title || '未命名作品').toLocaleLowerCase().includes(term);
      if (!entry.hidden) count++;
    });
    tools.querySelector('h2 span').textContent = count;
    empty.hidden = count > 0;
  }
  search.oninput = filter.onchange = update;
  empty.querySelector('button').onclick = () => { search.value = filter.value = ''; update(); search.focus(); };
  const views = tools.querySelectorAll('button');
  views.forEach((button, i) => {
    button.onclick = () => {
      views.forEach(other => other.setAttribute('aria-pressed', String(other === button)));
      list.classList.toggle('mv-list-mode', i === 1);
    };
  });
  update();
}
