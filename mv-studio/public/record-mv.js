// Read the music workbench's palette before the first paint, including restored tabs.
(() => {
  const key = 'osmanthus:palette:v1';
  function apply() {
    let value;
    try { value = localStorage.getItem(key); } catch { /* Private browsing can disable storage. */ }
    document.documentElement.dataset.recordColor = ['mint', 'lilac'].includes(value) ? value : 'amber';
  }
  apply();
  window.addEventListener('pageshow', apply);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply();
  });
})();
