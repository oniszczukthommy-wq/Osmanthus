// Shared controls for the template editor and the beat timeline.
export function icon(name){
  return window.lucide.createElement(window.lucide.icons[name],{'aria-hidden':'true','stroke-width':1.8});
}

export function renderIcons(root=document){
  window.lucide.createIcons({root,attrs:{'stroke-width':1.8,'aria-hidden':'true'}});
}

// Selection follows focus only for reversible presets. Moving across actual
// commands (including choices that replace clips) never executes a command.
export function navigateGroup(event,buttons,activate=false,vertical=false){
  if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||event.isComposing)return;
  const keys=vertical?['ArrowUp','ArrowDown','Home','End']:['ArrowLeft','ArrowRight','Home','End'];
  const key=keys.indexOf(event.key);
  if(key<0)return;
  const group=[...buttons].filter(b=>!b.hidden&&!b.disabled);
  const i=group.indexOf(event.target);
  if(i<0)return;
  event.preventDefault();
  const pos=[i-1,i+1,0,group.length-1][key];
  const next=group[(pos+group.length)%group.length];
  next.focus();
  if(activate&&next!==event.target)next.click();
}

export function installControls({presets=[],commands=[],lists=[]}){
  for(const [groups,activate,vertical] of [[presets,true,false],[commands,false,false],[lists,false,true]]){
    for(const group of groups){
      const root=document.getElementById(group);
      root.addEventListener('keydown',event=>navigateGroup(event,root.querySelectorAll(':scope > button'),activate,vertical));
    }
  }
  for(const dialog of document.querySelectorAll('dialog')){
    dialog.addEventListener('close',()=>{dialog.scrollTop=0;});
  }
  for(const el of document.querySelectorAll('button[aria-label],a[aria-label]')){
    if(!el.title&&!el.textContent.trim())el.title=el.getAttribute('aria-label');
  }
}

export function setPlayback(el,playing){
  el.replaceChildren(icon(playing?'Pause':'Play'));
  el.title=playing?'暂停':'播放';
  el.setAttribute('aria-label',el.title);
}

export function observeFullscreen(view,button,label='全屏预览'){
  const controller=new AbortController(),opts={signal:controller.signal};
  const dialog=view.closest('dialog');
  const shell=dialog||view;
  const update=()=>{
    const full=document.fullscreenElement===view||shell.classList.contains('theater');
    button.replaceChildren(icon(full?'Minimize':'Maximize'));
    button.title=full?'退出全屏':label;
    button.setAttribute('aria-label',button.title);
  };
  function fallback(on){
    shell.classList.toggle('theater',on);
    update();
    if(on||button.offsetHeight)button.focus({preventScroll:true});
  }
  button.addEventListener('click',async()=>{
    if(shell.classList.contains('theater'))return fallback(false);
    if(document.fullscreenElement===view){await document.exitFullscreen().catch(()=>{});return;}
    try{await view.requestFullscreen()}
    catch{if(!controller.signal.aborted&&(!dialog||dialog.open))fallback(true)}
  },opts);
  document.addEventListener('fullscreenchange',update,opts);
  document.addEventListener('keydown',e=>{
    if(!shell.classList.contains('theater'))return;
    if(e.key==='Escape'){
      e.preventDefault();e.stopImmediatePropagation();fallback(false);
    }else if(e.key==='Tab'){
      const items=[...view.querySelectorAll('button,input,select,a[href]')].filter(el=>!el.disabled&&el.offsetHeight);
      const i=items.indexOf(document.activeElement);
      if(i<0||e.shiftKey&&i===0||!e.shiftKey&&i===items.length-1){
        e.preventDefault();items[e.shiftKey?items.length-1:0]?.focus();
      }
    }
  },{...opts,capture:true});
  update();
  return ()=>{controller.abort();shell.classList.remove('theater')};
}

// Anchor the panel to its trigger, flipping vertically when the preferred
// side is too short. The panel itself can scroll on a short screen.
export function panelPosition(anchor,panel,viewport){
  const pad=8,gap=6;
  const above=anchor.top-gap-pad,below=viewport.height-anchor.bottom-gap-pad;
  const up=below<panel.height&&above>below;
  const maxHeight=Math.max(0,up?above:below);
  const top=up?anchor.top-gap-Math.min(maxHeight,panel.height):anchor.bottom+gap;
  const left=Math.max(pad,Math.min(viewport.width-panel.width-pad,anchor.right-panel.width));
  return {top,left,maxHeight};
}
