import {STYLE_LIBRARY, PREVIEW_CREDITS} from './style-library.js';

// Curated excerpt descriptions. Tempo labels describe the feel, not measured BPM.
const scenes={
  口播:['lofi','gentle-piano','chinese-rnb'],
  旅行:['urban-folk','cinematic','city-pop','synth-pop'],
  探店:['jazz-lounge','bright-acoustic','chinese-rnb','city-pop'],
  亲子:['bright-acoustic','gentle-piano','dream-pop','urban-folk'],
  运动:['electronic-dance','pop-rock','synth-pop'],
  毕业:['cinematic','dream-pop','gentle-piano','pop-rock'],
  国风:['chinese-style','gentle-piano','cinematic']
};
const colors={
  lofi:['舒缓','松弛','留空间给对白'], 'gentle-piano':['舒缓','温柔','适合独白和空镜'],
  'chinese-rnb':['中速','随性','适合边走边讲'], 'urban-folk':['中速','清新','适合沿途风景'],
  cinematic:['中速','辽阔','适合远景和告别'], 'city-pop':['中速','复古','跟着路灯切换镜头'],
  'synth-pop':['轻快','霓虹','适合移动镜头'], 'jazz-lounge':['中速','惬意','适合食物近景'],
  'bright-acoustic':['轻快','明亮','适合自然互动'], 'dream-pop':['舒缓','梦幻','适合回忆慢镜'],
  'electronic-dance':['轻快','动感','适合连续卡点'], 'pop-rock':['轻快','热烈','适合冲刺和高潮'],
  'chinese-style':['中速','古韵','适合风物与古建']
};
export const SCENE_TRACKS=Object.entries(colors).map(([id,[pace,mood,hint]])=>{
  const c=PREVIEW_CREDITS[id],style=STYLE_LIBRARY.find(s=>s.id===id);
  return {id,pace,mood,hint,style,scenes:Object.keys(scenes).filter(k=>scenes[k].includes(id)),
    title:c.title,artist:c.artist,url:`/style-previews/${id}.mp3`,cover:`/assets/style-covers/${id}.webp`,
    credit:`《${c.title}》 · ${c.artist} · ${c.license} · 已截取、调音量，成片可能另作剪辑。原曲 ${c.source} 授权 ${c.licenseUrl}`};
});
export function openScenes({apply,create,onPlay}={}){
  if(document.getElementById('scene-browser'))return;
  if(!document.querySelector('link[href="/scene-picker.css"]')){
    const sheet=document.createElement('link');sheet.rel='stylesheet';sheet.href='/scene-picker.css';document.head.append(sheet);
  }
  const dialog=document.createElement('dialog');
  dialog.id='scene-browser';dialog.setAttribute('aria-labelledby','scene-heading');
  dialog.innerHTML=`<header><div><h2 id="scene-heading">场景曲库</h2>
    <small>${apply?'先听片段，选中后直接试配当前画面。':'选择拍摄场景，试听音乐或用相同风格创作。'}</small></div>
    <button aria-label="关闭场景曲库" data-close>×</button></header>
    <div class="scene-filters">${['全部',...Object.keys(scenes)].map(k=>`<button data-scene="${k}" aria-pressed="${k==='全部'}">${k}</button>`).join('')}
    <select aria-label="节奏"><option value="">全部节奏</option><option>舒缓</option><option>中速</option><option>轻快</option></select></div>
    <div class="scene-list"></div><footer role="status"></footer>`;
  document.body.append(dialog);
  const q=s=>dialog.querySelector(s),list=q('.scene-list'),status=q('footer');
  let current='全部',busy=false;
  function stop(){list.querySelectorAll('audio').forEach(a=>a.pause())}
  function draw(){
    stop();
    const pace=q('select').value;
    const items=SCENE_TRACKS.filter(t=>(current==='全部'||t.scenes.includes(current))&&(!pace||t.pace===pace));
    status.textContent=items.length?`${items.length} 段音乐 · 节奏为编辑建议，使用时请保留署名。`:'没有这种组合，换个节奏试试。';
    list.innerHTML=items.map(t=>`<article data-scene-track="${t.id}"><div class="scene-meta">
      <img loading="lazy" src="${t.cover}" alt=""><div><b>${t.title}</b><small>${t.artist}</small><span>${t.mood} · ${t.pace}　${t.scenes.join(' / ')}</span></div></div>
      <p>${t.hint}</p><audio aria-label="试听 ${t.title}" preload="metadata" src="${t.url}" controls></audio>
      <div class="scene-actions"><button data-credit>复制署名</button>
      <button data-apply>${apply?'用于配乐':'用此风格创作'} ↗</button></div></article>`).join('');
    list.scrollTop=0;
  }
  dialog.addEventListener('play',e=>{onPlay?.();list.querySelectorAll('audio').forEach(a=>{if(a!==e.target)a.pause()})},true);
  dialog.addEventListener('error',e=>{if(e.target.tagName==='AUDIO')status.textContent='未能载入这段音乐，请检查本机样曲。'},true);
  q('select').onchange=draw;
  dialog.addEventListener('close',()=>{stop();dialog.remove()});
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
  dialog.onclick=async e=>{
    const b=e.target.closest('button');if(!b||busy)return;
    if(b.hasAttribute('data-close'))return dialog.close();
    if(b.dataset.scene){
      current=b.dataset.scene;dialog.querySelectorAll('[data-scene]').forEach(s=>s.setAttribute('aria-pressed',String(b===s)));draw();return;
    }
    const t=SCENE_TRACKS.find(t=>t.id===b.closest('article')?.dataset.sceneTrack);if(!t)return;
    busy=true;b.disabled=true;
    try{
      if(b.hasAttribute('data-credit')){await navigator.clipboard.writeText(t.credit);status.textContent='署名已复制，发布时请附上。';return}
      stop();status.textContent='正在载入…';
      if(apply)await apply(t);else await create(t,current==='全部'?t.scenes[0]:current);
      dialog.close();
    }catch(err){status.textContent=err.message||'载入失败，请重试。'}
    finally{busy=false;b.disabled=false}
  };
  draw();dialog.showModal();
}
