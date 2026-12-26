/* Entry screens use local vector artwork. No asset requests or analytics. */
(() => {
  const root = document.documentElement;
  const key = 'osmanthus:palette:v1';
  const tool = root.dataset.recordTool;
  const frame = tool === 'score' && document.querySelector('iframe');
  function palette() {
    let value;
    try { value = localStorage.getItem(key); } catch { /* Private browsing. */ }
    root.dataset.palette = ['mint', 'lilac'].includes(value) ? value : 'amber';
    if (!frame || !frame.src) return;
    const url = new URL(frame.src, location.href);
    if (url.hostname === '127.0.0.1') {
      frame.contentWindow.postMessage({type: key, palette: root.dataset.palette}, url.origin);
    }
  }
  palette();
  addEventListener('storage', e => { if (!e.key || e.key === key) palette(); });
  if (frame) frame.addEventListener('load', palette);

  // The actions inside the arrangement illustration proxy the original actions,
  // including the recorder's in-progress and disabled states.
  document.querySelectorAll('[data-trigger]').forEach(button => {
    const source = document.getElementById(button.dataset.trigger);
    const label = button.textContent;
    const sync = () => {
      button.disabled = source.disabled;
      button.textContent = source.id === 'record' && source.textContent.trim() !== '录哼唱'
        ? source.textContent : label;
    };
    sync();
    new MutationObserver(sync).observe(source, {subtree:true, childList:true, characterData:true,
      attributes:true, attributeFilter:['disabled']});
    button.addEventListener('click', () => source.click());
  });

  if (tool === 'workshop') {
    const heading = document.querySelector('#welcome h1');
    const note = document.querySelector('#welcome .rt-copy p');
    const prompts = {
      melody: [heading.textContent, note.textContent],
      structure: ['重新编排歌曲段落', '先录一段哼唱或导入歌曲，再调整段落的播放顺序，试听不同的编排。'],
      vocal: ['让旋律唱起来', '先导入歌曲或录下旋律，再选择歌手，准备云端演唱。']
    };
    document.querySelector('.tabs').addEventListener('click', event => {
      const id = event.target.closest('button[data-tab]')?.dataset.tab;
      if (prompts[id]) [heading.textContent, note.textContent] = prompts[id];
    });
  }
  document.querySelectorAll('.tabs, .tools nav').forEach(tabs => {
    tabs.addEventListener('keydown', event => {
      const available = Array.from(tabs.querySelectorAll('button[data-tab]:enabled:not([hidden])'));
      const index = available.indexOf(event.target);
      if (index === -1 || event.altKey || event.metaKey || event.ctrlKey) return;
      const next = {ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: available.length - 1}[event.key];
      if (next == null) return;
      event.preventDefault();
      const target = available[(next + available.length) % available.length];
      target.focus();
      target.click();
    });
  });
  if (tool === 'share') {
    const audio = document.getElementById('share-audio');
    const sync = () => root.classList.toggle('rt-playing', !audio.paused && !audio.ended);
    ['play','pause','ended','emptied'].forEach(name => audio.addEventListener(name, sync));
  }

  // Three spot-color prints share a grid and registration marks.
  const repeat = (n, draw) => Array.from({length:n}, (_,i) => draw(i)).join('');
  const star = (x, y, size, fill) =>
    `<path transform="translate(${x} ${y}) scale(${size})" fill="${fill}" d="M0-1Q.07-.08 1 0Q.07.08 0 1Q-.07.08-1 0Q-.07-.08 0-1Z"/>`;
  const ink = '#191820', paper = '#fff8e3', butter = '#ffdc76', lilac = '#beadff', mint = '#75dfc3', spot = 'var(--rt-spot)';
  const prints = {
    vinyl: () => `<rect width="460" height="400" fill="${spot}"/>
      <circle cx="169" cy="179" r="136" fill="${butter}"/>
      <path d="M-660 567L1120 -37V730H-660Z" fill="${lilac}"/>
      <g transform="rotate(-15 230 200)">
        <rect x="83" y="68" width="285" height="285" rx="6" fill="${ink}"/>
        <rect x="75" y="57" width="285" height="285" rx="6" fill="${paper}" stroke="${ink}" stroke-width="3"/>
        <circle cx="217" cy="197" r="126" fill="${ink}"/>
        ${repeat(15, i=>`<circle cx="217" cy="197" r="${55+i*4.7}" fill="none" stroke="${paper}" opacity="${i%4===0?.34:.17}" stroke-width=".9"/>`)}
        <path d="M217 197L151 90Q177 73 216 71Z M217 197L282 305Q256 322 217 323Z" fill="${paper}" opacity=".13"/>
        <circle cx="217" cy="197" r="50" fill="${spot}"/>
        <circle cx="217" cy="197" r="6" fill="${ink}"/>
        <path d="M183 178Q218 143 251 178M183 216Q218 251 251 216" fill="none" stroke="${ink}" stroke-width="2"/>
        <circle cx="337" cy="83" r="12" fill="${mint}" stroke="${ink}" stroke-width="3"/>
        <path d="M337 83V184L291 236" stroke="${ink}" stroke-width="10" fill="none"/>
        <path d="M337 83V184L291 236" stroke="${paper}" stroke-width="4" fill="none"/>
        <rect x="280" y="221" width="30" height="16" rx="3" fill="${mint}" stroke="${ink}" stroke-width="3" transform="rotate(-48 295 229)"/>
      </g>
      ${star(371,71,48,ink)}${star(404,118,21,paper)}${star(82,314,34,mint)}`,
    keys: () => `<rect width="460" height="400" fill="${lilac}"/>
      <circle cx="269" cy="189" r="162" fill="${butter}"/>
      <path d="M-630 236Q-293 440 0 289Q80 245 173 296T460 296L1090 142V700H-630Z" fill="${spot}"/>
      <g transform="rotate(-14 230 200)">
        <rect x="63" y="105" width="346" height="220" rx="17" fill="${ink}"/>
        <rect x="56" y="91" width="346" height="220" rx="17" fill="${mint}" stroke="${ink}" stroke-width="4"/>
        <rect x="73" y="107" width="112" height="55" rx="7" fill="${ink}"/>
        <path d="M83 135Q95 104 107 135T131 135T155 135T177 135" fill="none" stroke="${spot}" stroke-width="4"/>
        ${repeat(5,i=>`<circle cx="${214+i*38}" cy="126" r="14" fill="${i===0?spot:ink}" stroke="${ink}" stroke-width="3"/><path d="M${214+i*38} 125l6-8" stroke="${paper}" stroke-width="3"/>`)}
        ${repeat(10,i=>`<rect x="${200+i*19}" y="148" width="14" height="12" rx="2" fill="${[paper,ink,spot][i%3]}"/>`)}
        <rect x="73" y="173" width="312" height="121" rx="5" fill="${paper}" stroke="${ink}" stroke-width="4"/>
        ${repeat(12,i=>`<path d="M${97+i*24} 175V294" stroke="${ink}" stroke-width="2"/>${[2,6,9].includes(i)?'':`<rect x="${89+i*24}" y="174" width="16" height="73" rx="3" fill="${ink}"/>`}`)}
      </g>
      ${star(83,77,42,ink)}${star(121,98,18,paper)}${star(379,321,36,paper)}`,
    film: () => `<rect width="460" height="400" fill="${mint}"/>
      <circle cx="184" cy="202" r="170" fill="${spot}"/>
      <path d="M-600 423L1060 44V560H-600Z" fill="${butter}"/>
      <g transform="rotate(-10 230 200)">
        <rect x="65" y="98" width="344" height="240" rx="14" fill="${ink}"/>
        <rect x="54" y="84" width="344" height="240" rx="14" fill="${paper}" stroke="${ink}" stroke-width="4"/>
        <rect x="69" y="99" width="314" height="168" rx="6" fill="${lilac}" stroke="${ink}" stroke-width="3"/>
        <circle cx="251" cy="171" r="51" fill="${butter}"/>
        <path d="M70 214L149 161L208 208L277 172L382 218V265H70Z" fill="${spot}"/>
        <path d="M70 194L172 238L302 200L382 232V265H70Z" fill="${ink}"/>
        <circle cx="225" cy="183" r="35" fill="${paper}" stroke="${ink}" stroke-width="3"/><path d="M216 165L244 183L216 201Z" fill="${ink}"/>
        ${repeat(52,i=>`<path d="M${73+i*6} 292v${(i%2===0?1:-1)*(4+Math.abs(Math.sin(i*.52))*11)}" stroke="${ink}" stroke-width="4" stroke-linecap="round"/>`)}
        <path d="M182 270V314" stroke="${spot}" stroke-width="4"/>
      </g>
      ${star(354,60,44,ink)}${star(390,100,18,paper)}${star(101,323,38,paper)}`
  };
  for (const mount of document.querySelectorAll('[data-print]')) {
    const print = prints[mount.dataset.print];
    if (print) mount.innerHTML = `<svg viewBox="0 0 460 400" preserveAspectRatio="xMidYMid slice" focusable="false" aria-hidden="true">${print()}</svg>`;
  }
})();
