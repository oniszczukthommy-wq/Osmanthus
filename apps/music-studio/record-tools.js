/* Entry screens use local vector artwork. No asset requests or analytics. */
(() => {
  const root = document.documentElement;
  const tool = root.dataset.recordTool;

  // The actions inside the arrangement illustration proxy the original actions,
  // including the recorder's in-progress and disabled states.
  document.querySelectorAll('[data-trigger]').forEach(button => {
    const source = document.getElementById(button.dataset.trigger);
    const labelNode = button.querySelector('span') || button;
    const label = labelNode.textContent;
    const sync = () => {
      button.disabled = source.disabled;
      labelNode.textContent = source.id === 'record' && source.textContent.trim() !== '录哼唱'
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
      structure: ['重新编排歌曲段落', '移动、复制段落，试听新的编排。'],
      vocal: ['让旋律唱起来', '导入歌曲或录下旋律，选择歌手演唱。']
    };
    document.querySelector('.tabs').addEventListener('click', event => {
      const id = event.target.closest('button[data-tab]')?.dataset.tab;
      if (prompts[id]) [heading.textContent, note.textContent] = prompts[id];
    });
  }
  document.querySelectorAll('.tabs, .tools nav, .modes[aria-label]').forEach(tabs => {
    tabs.setAttribute('role','group');
    tabs.addEventListener('keydown', event => {
      const available = Array.from(tabs.querySelectorAll('button:is([data-tab],[data-mode]):enabled:not([hidden])'));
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


  const meter=document.querySelector('.rt-meter');
  if(meter) {
    for(let i=0;i<110;i++){
      const bar=document.createElement('b');
      bar.style.height=(10+85*Math.abs(Math.sin(i*.77)*Math.sin(i*.11)))+'%';
      meter.append(bar);
    }
  }
  const library=document.querySelector('header #library');
  if(library) {
    const update=()=>{
      library.hidden=library.options.length<2;
      library.title=library.getAttribute('aria-label');
    };
    update();
    new MutationObserver(update).observe(library,{childList:true,subtree:true});
  }
  document.querySelectorAll('.tabs, .tools nav').forEach(group=>{
    const buttons=group.querySelectorAll('[data-tab]');
    const sync=()=>buttons.forEach(b=>{
      b.setAttribute('aria-pressed',String(b.matches('.chosen,.selected,.on')));
    });
    sync();
    new MutationObserver(sync).observe(group,{subtree:true,attributes:true,attributeFilter:['class']});
  });
})();
