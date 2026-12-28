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
// Scene creation is instrumental. Keep the song library's vocal arrangements untouched.
const arrangements={
  lofi:['舒缓','松弛','留空间给对白','Lo-fi 慢拍，温暖电钢琴与柔和贝斯交替，加入轻微磁带颗粒。鼓点克制，短旋律之间留白。'],
  'gentle-piano':['舒缓','温柔','适合独白和空镜','静谧钢琴慢板，单音主题从疏朗的分解和弦中浮现。后段以柔弦托起旋律，再回到独奏收尾。'],
  'chinese-rnb':['中速','随性','适合边走边讲','松弛的 R&B，约 80 BPM。电钢琴奏出切分和弦，圆润贝斯衔接轻鼓机，干净吉他偶尔点出短句。'],
  'urban-folk':['中速','清新','适合沿途风景','城市民谣，约 84 BPM。木吉他从指弹过渡到扫弦，钢琴回应主题，手鼓轻轻带动节奏。'],
  cinematic:['中速','辽阔','适合远景和告别','电影感配乐，钢琴在低音弦乐上展开主题。弦乐逐层增厚，长弓与低鼓推至高潮，尾音缓慢消散。'],
  'city-pop':['中速','复古','跟着路灯切换镜头','复古 City Pop，跳跃贝斯与切分节奏吉他交织，电钢琴铺底，明亮合成器在转场处接过主旋律。'],
  'synth-pop':['轻快','霓虹','适合移动镜头','Synth-pop，脉冲贝斯与清脆电子鼓稳定推进。合成器琶音层层叠加，主旋律清晰，每八小节做一次短变化。'],
  'jazz-lounge':['中速','惬意','适合食物近景','轻爵士，电钢琴与低音提琴配合轻刷鼓。吉他在和弦间穿插短小即兴，保持温暖、从容的律动。'],
  'bright-acoustic':['轻快','明亮','适合自然互动','轻快原声流行，木吉他扫弦配合轻手鼓，明亮钢琴反复奏出上行主题，转场处以拨弦轻巧回应。'],
  'dream-pop':['舒缓','梦幻','适合回忆慢镜','梦境流行，柔和合成器铺底，带延迟的电吉他弹出舒展旋律。鼓点稀疏，后段逐渐拉宽声场，尾奏淡出。'],
  'electronic-dance':['轻快','动感','适合连续卡点','旋律电子舞曲，四拍底鼓与弹性电子贝斯咬合。合成器逐步抬升，重拍前短暂停顿，节奏落点清晰。'],
  'pop-rock':['轻快','热烈','适合冲刺和高潮','流行摇滚，明亮电吉他反复演奏短促动机，贝斯与鼓组逐步加密。短暂停顿后双吉他齐奏，有力收尾。'],
  'chinese-style':['中速','古韵','适合风物与古建','新中式配乐，古筝拨弦与竹笛交替呈现主题。钢琴与柔和弦乐衔接段落，打击乐点到为止，结尾保留余韵。']
};
export const SCENE_TRACKS=Object.entries(arrangements).map(([id,[pace,mood,hint,arrangement]])=>{
  const c=PREVIEW_CREDITS[id];
  const style={...STYLE_LIBRARY.find(s=>s.id===id),prompt:'纯音乐。'+arrangement};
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
    </div>
    <button aria-label="关闭场景曲库" data-close><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button></header>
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
    status.textContent=items.length?`${items.length} 段音乐　使用时请保留署名`:'没有这种组合，换个节奏试试。';
    list.innerHTML=items.map(t=>`<article data-scene-track="${t.id}"><div class="scene-meta">
      <button type="button" data-listen aria-pressed="false" aria-label="试听 ${t.title}" title="${t.hint}">
        <img loading="lazy" src="${t.cover}" alt=""><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5 20 12 7 19.5Z"/><path d="M8 5v14M16 5v14"/></svg>
      </button><div><b title="${t.title}">${t.title}</b><small>${t.artist}</small><span>${t.mood}　${t.pace}</span></div></div>
      <audio hidden title="${t.hint}" aria-label="播放进度 ${t.title}" preload="metadata" src="${t.url}" controls></audio>
      <div class="scene-actions"><button data-credit><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="3"/><path d="M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/></svg>复制署名</button>
      <button data-apply>${apply?'用于配乐':'用此风格创作'}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 18 6M7 6h11v11"/></svg></button></div></article>`).join('');
    list.scrollTop=0;
  }
  function reflect(audio){
    const card=audio.closest('[data-scene-track]');
    if(!card)return;
    const play=card.querySelector('[data-listen]');
    const active=!audio.paused&&!audio.ended;
    play.setAttribute('aria-pressed',String(active));
    play.setAttribute('aria-label',(active?'暂停 ':'试听 ')+card.querySelector('b').textContent);
    card.classList.toggle('is-playing',active);
  }
  dialog.addEventListener('play',e=>{
    onPlay?.();
    list.querySelectorAll('audio').forEach(a=>{
      if(a!==e.target)a.pause();
      a.hidden=a!==e.target;
    });
    reflect(e.target);
  },true);
  for(const event of ['pause','ended'])dialog.addEventListener(event,e=>reflect(e.target),true);
  dialog.addEventListener('error',e=>{if(e.target.tagName==='AUDIO')status.textContent='未能载入这段音乐，请检查本机样曲。'},true);
  q('select').onchange=draw;
  q('.scene-filters').addEventListener('keydown',e=>{
    if(!e.target.matches('button')||!['ArrowLeft','ArrowRight'].includes(e.key))return;
    const all=[...dialog.querySelectorAll('[data-scene]')];
    const next=all[(all.indexOf(e.target)+all.length+(e.key==='ArrowLeft'?-1:1))%all.length];
    e.preventDefault();next.focus();next.click();
  });
  dialog.addEventListener('close',()=>{stop();dialog.remove()});
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
  dialog.onclick=async e=>{
    const b=e.target.closest('button');if(!b||busy)return;
    if(b.hasAttribute('data-close'))return dialog.close();
    if(b.dataset.scene){
      current=b.dataset.scene;dialog.querySelectorAll('[data-scene]').forEach(s=>s.setAttribute('aria-pressed',String(b===s)));draw();return;
    }
    const t=SCENE_TRACKS.find(t=>t.id===b.closest('article')?.dataset.sceneTrack);if(!t)return;
    if(b.hasAttribute('data-listen')){
      const audio=b.closest('article').querySelector('audio');
      if(!audio.paused){audio.pause();return;}
      try{await audio.play();}
      catch(error){if(error.name!=='AbortError'&&audio.isConnected)status.textContent='样曲播放失败，请重试。';}
      return;
    }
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
