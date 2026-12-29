import {icon} from './icons.js';
import {DIRECTOR_RATIOS} from './mv-director-domain.js';
import {looks,filmDirection} from './mv-creation-path.js';
import {filmKinds,workflowSteps,teamRoles,musicProfile,prepareScript,selectDirection,startWorkflow,availableTakes,activeTake,updateShot,filmAssets,changeAsset,workflowText,movieCaptions} from './mv-workflow-domain.js';
import {assembleMovie} from './mv-workflow-media.js';

export function createWorkflow(ui){
  const {$,$$,state,render,checkpoint,remember,say,button,mark,esc,pic,mediaUrl,srcFor,imageFor,
    waveBars,precise,stamp,open,dismiss,note,play,stop,track,canProduce}=ui;
  const n2=i=>String(i+1).padStart(2,'0');
  const action=(key,glyph,text,cls='',i,attrs='')=>button('wf-'+key,glyph,text,cls,(i===undefined?'':'data-i="'+i+'" ')+attrs);
  const lit=v=>'aria-pressed="'+!!v+'"';
  const idx=(name,i)=>`data-${name}="${i}"`;
  let showDirections=false;
  let draft,song,f,scroll=0,active=0,inset=-1,shotIndex=0,reference='',temp='',composition=null,result=null;
  const clipUrls=new Map();
  const refresh=()=>{({song,d:draft}=state());f=startWorkflow(draft);};
  const agent=index=>{
    const r=teamRoles[index];
    return `<div class="wf-agent a${index}" title="${r.job} · ${r.name}"><span>${index?icon(r.glyph):mark}</span><em>${r.job}</em><strong>${r.name}</strong></div>`;
  };
  const closeVideo=()=>$$('video').forEach(v=>v.pause());
  const ratioOptions=()=>`<div class="wf-options">${DIRECTOR_RATIOS.map(r=>{
    const [w,h]=r.split(':').map(Number),scale=26/Math.max(w,h);
    return `<button data-act="wf-ratio" data-ratio="${r}" ${lit(r===draft.ratio)}><i style="width:${Math.round(w*scale)}px;height:${Math.round(h*scale)}px"></i>${r}</button>`;
  }).join('')}</div>`;
  const flag=(glyph,label)=>`<span class="wf-flag">${icon(glyph)}${esc(label)}</span>`;
  const title=()=>f.title||song.title;
  function filterBar(view){
    return `<nav class="view-mode" aria-label="创作视图">${button('workflow','layers','序曲','',lit(view==='workflow'))+button('canvas-view','canvas','画布','',lit(view==='canvas'))}</nav>`;
  }
  function header(){
    return `<header class="wf-header"><div>${button('back','back','回到创作首页','ico')}<span class="wf-brand">${mark}</span><button class="wf-title" data-act="wf-title" aria-label="项目名称" title="重命名"><b>${esc(title())}</b>${icon('edit')}</button></div>
      ${filterBar('workflow')}<div>${button('undo','undo','撤销','ico',ui.undoable()?'':'disabled')}
      ${button('history','history','项目历史','ico')}${action('settings','settings','制作设置','ico')}
      ${action('export','download','导出','tool')}${canProduce?button('exit','close','退出创作','ico'):''}</div></header>`;
  }
  function rail(){
    return `<nav class="wf-index" aria-label="创作步骤">${workflowSteps.map((label,i)=>`<button data-act="wf-go" data-i="${i}" ${i>f.step?'disabled':''} aria-current="${active===i?'step':'false'}">
      <span>${i<f.step?icon('check'):n2(i)}</span>${label}</button>`).join('')}</nav>`;
  }
  function shortDirection(text){
    const first=(text||'').split(/[。！？\n]/)[0];
    if(first.length<=34)return first;
    const stop=first.slice(0,35).lastIndexOf('，');
    return stop>9?first.slice(0,stop):first;
  }
  function songBar(){
    const cover=srcFor('shot-1')||srcFor('scene-1')||pic(draft.look||looks[draft.kind]);
    const tags=musicProfile(song,draft.range);
    const brief=tags.filter(t=>!t.includes('歌词')).slice(0,5);
    return `<section class="wf-song" aria-label="选段播放器">
      <picture><source media="(max-width:620px)" srcset="${esc(srcFor('scene-1')||cover)}"><img class="wf-cover" src="${esc(cover)}" alt=""></picture>
      <div class="wf-audio">
        <div class="wf-player-head">
          ${button('listen','play','播放','ico wf-play')}
          <div class="wf-track-name"><div><b>${esc(song.title)}</b>${button('library','refresh','换歌','ico')}</div>
            <div class="wf-profile" title="${esc(tags.join('　'))}">${brief.map(t=>'<span>'+esc(t)+'</span>').join('')}</div>
          </div>
        </div>
        <div class="wf-wave-line"><time>${stamp(draft.range.start)}</time>
          <div class="wf-track"><div data-wave>${waveBars(song)}</div><input type="range" aria-label="音乐定位" min="${draft.range.start}" max="${draft.range.end}" step=".01" value="${draft.range.start}" class="wf-scrub"></div>
          <time>${stamp(draft.range.end)}</time>
        </div>
      </div>
      ${button('trim','cut','选段','tool')}
    </section>`;
  }
  function stage(i,body){
    const role=[0,0,1,2,2][i];
    const head=i===0?`<div class="wf-kinds" role="group" aria-label="创意模式">${[0,2,1].map(k=>action('kind',['clapper','mic','spark'][k],filmKinds[k],'',k,lit(k===draft.kind))).join('')}</div>`:`<h2>${workflowSteps[i]}</h2>`;
    return `<section class="wf-step" id="wf-${i}" aria-label="${workflowSteps[i]}">${i===0?songBar():''}<div class="wf-top">${head}${agent(role)}</div>${body}</section>`;
  }
  function styleGrid(all=false){
    const visible=looks.slice(0,4);
    if(draft.look&&!visible.some(l=>l.id===draft.look.id))visible[3]=draft.look;
    return `<div class="wf-styles">${[null,...(all?looks:visible)].map(l=>{
      const i=looks.findIndex(o=>o.id===l?.id)+1;
      const selected=draft.look?.id===l?.id;
      const image=l?pic(l):srcFor('shot-3')||srcFor('shot-1')||pic(looks[0]);
      return `<button data-act="wf-look" data-i="${i}" aria-pressed="${selected}">
        <img src="${esc(image)}" alt=""><span>${l?'':icon('spark')}${l?.title||'自动'}</span>${selected?'<i>'+icon('check')+'</i>':''}</button>`;
    }).join('')}</div>`;
  }
  function blueprint(){
    const intro=draft.idea||draft.direction||'';
    const label=!draft.shots.length?'生成脚本':f.dirty?'更新脚本':'查看脚本';
    return stage(0,`<div class="wf-label"><h2>视觉风格</h2>${action('styles','grid','查看全部','plain')}</div>
      ${styleGrid()}
      <div class="wf-idea">
        <textarea rows="2" aria-label="创意要求" maxlength="800" placeholder="想拍怎样的画面？">${esc(intro)}</textarea>
        ${draft.refs.length?`<div class="wf-refs">${draft.refs.map((x,i)=>`<button data-act="wf-unref" data-i="${i}" title="移除参考图"><img src="${esc(x)}" alt="参考图 ${i+1}">${icon('close')}</button>`).join('')}</div>`:''}
        <div class="wf-prompt-actions">
          ${button('image','image','参考图','plain',draft.refs.length>=3?'disabled':'')}
          ${action('character','users','人物与场景','plain')}
          <i></i><button class="plain wf-format" data-act="wf-format" aria-label="画幅 ${esc(draft.ratio)}" title="画幅">${icon('crop')}${esc(draft.ratio)}${icon('chevron')}</button>
          <span class="push"></span>${action('script','arrow-right',label,'primary advance')}
        </div>
      </div>`);
  }
  function foot(i,label){
    return `<div class="wf-bottom"><span class="push"></span>${action('next','arrow-right',label,'primary advance',i)}</div>`;
  }
  function script(){
    const clips=draft.shots.map((s,i)=>{
      const time=(s.start-draft.range.start).toFixed(1)+' – '+(s.end-draft.range.start).toFixed(1)+'s';
      return `<article class="wf-row-shot" data-row="${i}">
        <button class="wf-listen" data-act="wf-listen" data-i="${i}" aria-label="试听第 ${i+1} 镜" title="试听">
          <img src="${esc(imageFor(s,i))}" alt=""><span>${icon('play')}${icon('pause')}</span>
        </button>
        <div class="wf-cue"><time>${time}</time><b>${esc(s.section||s.move)}</b></div>
        <div class="wf-lyric">${esc(s.lyric||'—')}</div>
        <button class="wf-edit-txt" data-act="wf-edit" data-i="${i}" title="${esc(s.description)}"><span>${esc(shortDirection(s.description))}</span></button>
        ${action(s.locked?'lock':'edit',s.locked?'lock':'edit',s.locked?'解锁第 '+(i+1)+' 镜':'编辑第 '+(i+1)+' 镜','ico',i)}
      </article>`;
    }).join('');
    return stage(1,`${draft.direction?`<p class="wf-logline">${esc(draft.direction)}</p>`:''}
      <div class="wf-list">${clips}</div>
      <div class="wf-bottom"><div class="wf-elements">${filmAssets(song,draft).map((a,i)=>`<button data-act="wf-asset" data-key="${a.id}" title="${esc(a.name)}"><img src="${esc(assetImage(a,i))}" alt=""><span>${esc(a.name)}</span></button>`).join('')}</div>
      ${action('next','arrow-right','准备素材','primary advance',2)}</div>`);
  }
  const assetImage=(a,i)=>a.photo||draft.refs[i]||srcFor(a.image)||pic(draft.look||looks[draft.kind],a.isScene?1:0);
  function visuals(){
    const list=filmAssets(song,draft);
    return stage(2,`<div class="wf-gallery wf-assets">${list.map((a,i)=>`<button class="wf-art" data-act="wf-asset" data-key="${a.id}" aria-label="编辑${esc(a.name)}" title="${esc(a.description)}">
      <img src="${esc(assetImage(a,i))}" alt=""><span>${esc(a.name)}</span><i>${icon('edit')}</i></button>`).join('')}</div>
      ${foot(3,'制作故事板')}`);
  }
  function frameFor(s,i){
    const item=activeTake(song,s),file=clipUrls.get(s.localVideo);
    const image=imageFor(s,i);
    if(s.localVideo&&!file)return {image,missing:true,end:s.end};
    if(file)return {image,video:file.url,offset:0,rate:file.duration/s.duration,end:s.end};
    if(item)return {image,video:mediaUrl(item.url),offset:item.offset,end:s.end};
    if(!s.still&&s.asset&&song.shotVideos?.[s.asset]&&song.plan?.shots?.some(o=>o.id===s.asset&&o.start===s.start&&o.end===s.end))
      return {image,video:mediaUrl(song.shotVideos[s.asset]),offset:0,end:s.end};
    return {image,end:s.end};
  }
  function story(){
    const frames=draft.shots.map(frameFor);
    const count=frames.filter(x=>x.video).length;
    return stage(3,`<div class="wf-label"><span>${draft.shots.length} 镜　${draft.range.duration.toFixed(2)}s</span>
      <div>${action('directions','book','分镜词','plain',undefined,lit(showDirections))}${action('captions','captions','歌词','plain',undefined,lit(f.captions))}${button('preview','play','预演','plain')}</div></div>
      <div class="wf-gallery">${draft.shots.map((s,i)=>{
        const take=activeTake(song,s),key=frames[i].missing?'重新导入':clipUrls.has(s.localVideo)?'本地视频':take?'版本 '+(take.index+1):frames[i].video?'原片':'静帧';
        return `<article class="wf-shot">
          <div class="wf-still">
            <button class="wf-art" data-act="wf-watch" data-i="${i}" aria-label="预览镜头 ${n2(i)}">
              <img src="${esc(frames[i].image)}" alt=""><i>${icon('play')}</i><small>${s.duration.toFixed(2)}s</small>
            </button>
            ${action('lock',s.locked?'lock':'unlock',(s.locked?'解锁':'锁定')+'镜头 '+n2(i),'ico',i,lit(s.locked))}
          </div>
          <footer><b>镜头 ${n2(i)}</b>
            <button data-act="wf-takes" data-i="${i}" class="wf-versions" aria-label="镜头 ${n2(i)} 的版本" title="切换版本">${key}${icon('chevron')}</button>
            <span class="push"></span>${action('edit','edit','修改','ico',i,s.locked?'disabled':'')+action('upload','upload','导入视频','ico',i,s.locked?'disabled':'')}
          </footer>
          ${showDirections?`<p>${esc(s.description)}</p>`:''}
        </article>`;
      }).join('')}</div>
      <div class="wf-bottom">${count<frames.length?flag('film',count+' 段视频 · '+(frames.length-count)+' 张静帧'):'<span class="push"></span>'}
      ${action('assemble','clapper',composition?'取消合成':ready()?'查看成片':'合成视频','primary')}</div>
      ${composition?'<progress value="'+composition.percent+'" max="100"></progress>':''}`);
  }
  function signature(){
    const inputs=draft.shots.map((s,i)=>[s.id,s.description,s.lyric,s.start,s.end,s.asset,s.take,s.localVideo,s.still,frameFor(s,i).video||imageFor(s,i)]);
    return JSON.stringify([song.id,draft.ratio,f.captions,f.quality,inputs]);
  }
  const ready=()=>result&&result.signature===signature();
  function output(){
    const aspect=DIRECTOR_RATIOS.includes(draft.ratio)?draft.ratio.replace(':','/'):'16/9';
    return stage(4,`<video class="wf-movie" style="aspect-ratio:${aspect}" src="${esc(result.url)}" controls playsinline preload="metadata"></video>
      <div class="wf-bottom"><b>${esc(title())}　${draft.ratio}</b><div>${action('next','edit','调整镜头','plain',3)}${action('save-video','download','下载视频','primary')}</div></div>`);
  }
  function follow(){
    const container=$('.wf-scroll');if(!container)return;
    scroll=container.scrollTop;
    const bound=container.getBoundingClientRect();
    const current=$$('.wf-step').filter(c=>c.getBoundingClientRect().top<bound.top+Math.min(235,bound.height*.38)).at(-1);
    active=scroll+container.clientHeight>=container.scrollHeight-4?f.step:Number(current?.id.slice(3)||0);
    inset=$('#wf-'+active).getBoundingClientRect().top-bound.top;
    $$('.wf-index button').forEach((b,i)=>b.setAttribute('aria-current',i===active?'step':'false'));
  }
  function go(i){
    const el=$('#wf-'+i);if(!el)return;
    const v=$('.wf-scroll');const top=i===0?0:el.getBoundingClientRect().top-v.getBoundingClientRect().top+v.scrollTop+1;
    v.scrollTo({top,behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'});
  }
  function show(){
    refresh();
    if(f.step===4&&!ready())f.step=3;
    active=Math.min(active,f.step);
    $('main').innerHTML=`<div class="wf">${header()}${rail()}<div class="wf-scroll"><div class="wf-content">
      ${blueprint()}${f.step>=1?script():''}${f.step>=2?visuals():''}${f.step>=3?story():''}${f.step>=4?output():''}
      </div></div><input type="file" hidden id="wf-poster" accept="image/png,image/webp,image/jpeg">
      <input type="file" id="wf-video" hidden accept="video/*"></div>`;
    // A script can shrink by several rows while the canvas is open.
    // Restore the visible stage, independent of the height of earlier steps.
    const v=$('.wf-scroll');
    v.scrollTop=active?$('#wf-'+active).getBoundingClientRect().top-v.getBoundingClientRect().top-inset:scroll;
    v.onscroll=follow;follow();
    $('.wf-scrub').oninput=e=>{const t=Number(e.target.value);if(!track.paused)track.currentTime=t;tick(t);};
    $('.wf-scrub').onchange=e=>play(song,draft.range,Math.min(draft.range.end-.05,Number(e.target.value)));
    const field=$('.wf-idea textarea');
    field.oninput=()=>{
      draft.idea=field.value;draft.direction=field.value;f.dirty=!!draft.shots.length;
      if(f.dirty){
        const next=$('[data-act="wf-script"]');
        next.lastChild.textContent=next.title='更新脚本';next.setAttribute('aria-label',next.title);
      }
      remember();
    };
    $('#wf-poster').onchange=e=>readPoster(e.target.files[0]).catch(err=>note(err.message));
    $('#wf-video').onchange=e=>readVideo(e.target.files[0]).catch(err=>note(err.message));
  }
  function tick(time){
    const scrub=$('.wf-scrub');if(!scrub||!song)return;
    const pct=100*(time-draft.range.start)/draft.range.duration;
    scrub.value=time;$('.wf-track').style.setProperty('--progress',Math.max(0,Math.min(100,pct))+'%');
    $('.wf-wave-line time').textContent=stamp(Math.max(draft.range.start,Math.min(time,draft.range.end)));
    $$('.wf-row-shot').forEach((r,i)=>r.classList.toggle('audition',!track.paused&&time>=draft.shots[i].start&&time<draft.shots[i].end));
  }
  function formField(label,name,value,limit=80,multi=false){
    return `<label>${label}${multi?`<textarea rows="4" name="${name}" maxlength="${limit}">${esc(value)}</textarea>`:`<input name="${name}" maxlength="${limit}" value="${esc(value)}">`}</label>`;
  }
  const value=k=>$('.sheet [name="'+k+'"]').value.trim();
  const saveBar=(key,text='保存')=>`<footer><span class="push"></span>${action(key,'check',text,'primary')}</footer>`;
  function editShot(i){
    const shot=draft.shots[i];shotIndex=i;
    if(shot.locked)return note('这镜已锁定');
    open('wf-edit','镜头 '+n2(i),`<div class="wf-edit-detail"><img src="${esc(imageFor(shot,i))}" alt=""><div class="wf-edit-fields"><div class="wf-inline">${formField('音乐结构','section',shot.section||shot.move)}${formField('歌词','lyric',shot.lyric,250,true)}</div>
      ${formField('画面描述','description',shot.description,600,true)}
      <div class="wf-inline">${formField('场景','scene',shot.scene||draft.place)}${formField('角色','cast',shot.cast||draft.subject)}</div>
      </div></div>${saveBar('save-shot','保存')}`);
  }
  function editAsset(key){
    const list=filmAssets(song,draft),i=list.findIndex(a=>a.id===key),a=list[i];
    reference=key;temp=a.photo;
    open('wf-asset',a.isScene?'场景设定':'角色设定',`<div class="wf-edit-detail"><button class="wf-change" data-act="wf-poster"><img src="${esc(assetImage(a,i))}" alt="素材预览"><span>${icon('upload')}替换图片</span></button>
      <div class="wf-edit-fields">${formField('名称','name',a.name,36)}${formField('描述','description',a.description,600,true)}</div></div>
      <footer>${a.history.length?action('asset-history','history','历史','tool'):''}<span class="push"></span>${action('save-asset','check','保存','primary')}</footer>`);
  }
  async function readPoster(file){
    if(!file)return;
    if(file.size>10e6||!/^image\/(jpeg|png|webp)$/.test(file.type))throw Error('请选择 10 MB 内的图片');
    const bitmap=await createImageBitmap(file);
    const c=document.createElement('canvas'),scale=Math.min(1,960/Math.max(bitmap.width,bitmap.height));
    c.width=bitmap.width*scale;c.height=bitmap.height*scale;c.getContext('2d').drawImage(bitmap,0,0,c.width,c.height);
    bitmap.close();temp=c.toDataURL('image/jpeg',.83);
    if($('.wf-change img'))$('.wf-change img').src=temp;
  }
  async function readVideo(file){
    if(!file)return;
    const target=draft,i=shotIndex,video=document.createElement('video'),url=URL.createObjectURL(file);
    try{
      const length=await new Promise((resolve,reject)=>{
        video.onloadedmetadata=()=>resolve(video.duration);
        video.onerror=()=>reject(Error('无法读取视频'));video.preload='metadata';video.src=url;
      });
      const ratio=length/target.shots[i].duration;
      if(!video.videoWidth||!Number.isFinite(length)||ratio<.1||ratio>10)throw Error('请选时长接近分镜的视频');
      if(state().d!==target)throw Error('工程已切换，请重选视频');
      const id='import-'+Date.now();
      checkpoint();updateShot(target,i,{localVideo:id,still:false});clipUrls.set(id,{duration:length,url});
      render();note('已替换镜头 '+n2(i)+'，导入视频仅当前页面可用');
    }catch(err){URL.revokeObjectURL(url);throw err;}
  }
  function versions(i){
    const s=draft.shots[i];shotIndex=i;
    const items=availableTakes(song,s),current=activeTake(song,s);
    const cards=items.map(t=>`<button data-act="wf-pick" data-i="${t.index}" ${lit(t.index===current?.index&&!clipUrls.has(s.localVideo))} ${s.locked?'disabled':''}>
      ${t.image?`<img src="${esc(mediaUrl(t.image))}" alt="">`:''}<span>版本 ${t.index+1}</span>${icon('check')}</button>`).join('');
    open('wf-takes','镜头 '+n2(i)+' 的版本',`<div class="wf-takes">${cards}
      <button data-act="wf-pick" data-i="-1" ${lit(!frameFor(s,i).video)} ${s.locked?'disabled':''}>${icon('image')}使用静帧${icon('check')}</button></div>
      <footer>${s.locked?'已锁定':action('upload','upload','导入视频','tool',i)}<span class="push"></span>${action('watch','play','播放当前版本','primary',i)}</footer>`);
  }
  function watch(i){
    const shot=draft.shots[i],frame=frameFor(shot,i);
    open('wf-watch','镜头 '+n2(i),`<div class="wf-watch">${frame.video?
      `<video muted playsinline src="${esc(frame.video)}"></video>`:`<img src="${esc(frame.image)}" alt="">`}</div>
      <p>${esc(shot.description)}</p><footer>${action('watch','restart','重播','tool',i)}<span class="push"></span>${action('takes','history','切换版本','tool',i)}</footer>`);
    const v=$('.wf-watch video');
    if(v){
      v.currentTime=frame.offset;v.playbackRate=frame.rate||1;
      v.ontimeupdate=()=>{if(v.currentTime>=frame.offset+shot.duration*(frame.rate||1))v.pause();};
      v.play().catch(()=>{if(v.isConnected)note('这段素材不能播放');});
    }
    void play(song,shot);
  }
  function download(data,filename){
    const link=document.createElement('a'),isBlob=typeof data!=='string';
    link.download=filename;link.href=isBlob?URL.createObjectURL(data):data;link.click();
    if(isBlob)setTimeout(()=>URL.revokeObjectURL(link.href),5000);
  }
  function exportSheet(){
    open('wf-export','导出',`<div class="wf-exports">
      ${action('download-text','book','创意脚本 · TXT','tool',undefined,draft.shots.length?'':'disabled')}
      ${action('download-json','layers','工程数据 · JSON','tool')}
      ${ready()?action('save-video','film','最终视频','tool'):''}
      ${canProduce&&draft.shots.length?button('handoff','arrow-right','进入制作','tool'):''}</div>`);
  }
  function cancel(){composition?.controller.abort();}
  async function assemble(){
    if(composition){cancel();return;}
    if(ready())return go(4);
    if(f.dirty){go(0);return note('创意蓝图已调整，请先更新脚本');}
    const missing=draft.shots.findIndex((s,i)=>frameFor(s,i).missing);
    if(missing>=0)return note('请重新导入第 '+(missing+1)+' 镜视频，或选择其他版本');
    const controller=new AbortController(),token=signature(),target=draft;
    composition={controller,percent:0};stop();closeVideo();render(false);
    try{
      const blob=await assembleMovie({frames:draft.shots.map(frameFor),source:mediaUrl(song.source.url),range:draft.range,
        ratio:draft.ratio,quality:f.quality,lyrics:f.captions?movieCaptions(song,draft):[],signal:controller.signal,
        progress:pct=>{
          if(!composition)return;
          composition.percent=pct;const el=$('.wf-bottom + progress');
          if(el)el.value=pct;
          const b=$('[data-act=wf-assemble]');if(b)b.lastChild.textContent='取消合成  '+pct+'%';
        }});
      if(controller.signal.aborted||state().d!==target||signature()!==token)return note('分镜已变动，请重新合成');
      if(result)URL.revokeObjectURL(result.url);
      result={url:URL.createObjectURL(blob),ext:blob.type.includes('mp4')?'mp4':'webm',signature:token};
      f.step=4;say('已合成视频。');
    }finally{
      composition=null;
      if(state().d===target){render(false);if(ready())go(4);}
    }
  }
  function beforeSwitch(){
    closeVideo();
    follow();
  }
  function reset(){cancel();showDirections=false;active=0;scroll=0;inset=-1;}
  function release(){
    cancel();if(result)URL.revokeObjectURL(result.url);
    for(const item of clipUrls.values())URL.revokeObjectURL(item.url);
  }
  function lock(i){
    const shot=draft.shots[i];
    if(!shot.locked)shot.frozen=imageFor(shot,i);else delete shot.frozen;
    shot.locked=!shot.locked;
    say('第 '+(i+1)+' 镜已'+(shot.locked?'锁定。':'解锁。'),'',shot.id);
  }
  function redraw(i){
    dismiss();render(false);if(i!==undefined)go(i);
  }
  async function act(b){
    const a=b.dataset.act.slice(3),i=Number(b.dataset.i);
    if(a==='go')return go(i);
    if(a==='export')return exportSheet();
    if(a==='title')return open('wf-title','项目名称',formField('名称','title',title())+saveBar('rename'));
    if(a==='rename'){
      const name=value('title');if(!name)throw Error('请填写项目名称');
      checkpoint();f.title=name;return redraw();
    }
    if(a==='format')return open('wf-format','画幅',ratioOptions());
    if(a==='ratio'){
      if(!DIRECTOR_RATIOS.includes(b.dataset.ratio))return;
      checkpoint();draft.ratio=b.dataset.ratio;render(false);
      if($('.sheet').open&&$('.sheet').dataset.type==='wf-format')return dismiss();
      if($('.sheet').open)return act($('[data-act=wf-settings]'));
      return;
    }
    if(a==='kind'||a==='look'){
      checkpoint();
      selectDirection(draft,a==='kind'?i:draft.kind,a==='kind'?draft.look:looks[i-1]||null);
      redraw();return;
    }
    if(a==='settings'){
      return open('wf-settings','制作设置',`<h3>画幅</h3>${ratioOptions()}
        <h3>合成</h3><div class="wf-exports">
        ${action('captions','captions',f.captions?'歌词字幕已开启':'歌词字幕已关闭','tool',undefined,lit(f.captions))}
        ${action('quality','film',f.quality===1080?'清晰度 · 1080p':'清晰度 · 720p','tool')}
        </div><div class="wf-unlinked">图像与视频模型<span>待接入</span></div>`);
    }
    if(a==='quality'){checkpoint();f.quality=f.quality===1080?720:1080;render(false);return act($('[data-act=wf-settings]'));}
    if(a==='styles')return open('wf-styles','视觉风格',styleGrid(true));
    if(a==='unref'){checkpoint();draft.refs.splice(i,1);f.dirty=!!draft.shots.length;render(false);return;}
    if(a==='character'){
      const art=filmDirection(song,draft);
      return open('wf-cast','人物与场景',formField('角色','subject',draft.subject||art.subject)+formField('场景','place',draft.place||art.place)+saveBar('save-cast'));
    }
    if(a==='save-cast'){
      const subject=value('subject'),place=value('place');
      if(!subject||!place)throw Error('请补充人物和场景');
      checkpoint();draft.subject=subject;draft.place=place;f.customArt=true;f.dirty=!!draft.shots.length;return redraw();
    }
    if(a==='script'){
      if(!draft.shots.length||f.dirty){
        checkpoint();prepareScript(song,draft);
        say('创意脚本已就绪，共 '+draft.shots.length+' 镜。','查看拍法|'+filmKinds[draft.kind]+' / '+(draft.look?.title||'自动'),'brief');
        render(false);
      }
      return go(1);
    }
    if(a==='next'){
      if(f.dirty){go(0);return note('请先更新创意脚本');}
      if(i>f.step){
        checkpoint();f.step=i;
        say(i===2?'人物和场景已整理到画布。':'故事板已按音乐顺序排列。',i===2?'视觉设计师 · Nova|人物与场景':'故事导演 · Sage|故事板与选版',i===2?'cast':'shot-1');
        render(false);
      }
      return go(i);
    }
    if(a==='listen'){
      if(!track.paused&&$('.wf-row-shot.audition')?.dataset.row===String(i)){stop();return;}
      return play(song,draft.shots[i]);
    }
    if(a==='edit')return editShot(i);
    if(a==='save-shot'){
      const fields=Object.fromEntries(['section','scene','cast','description','lyric'].map(k=>[k,value(k)]));
      checkpoint();updateShot(draft,shotIndex,fields);
      say('已更新第 '+(shotIndex+1)+' 镜的脚本。','','shot-'+(shotIndex+1));
      return redraw();
    }
    if(a==='asset')return editAsset(b.dataset.key);
    if(a==='poster')return $('#wf-poster').click();
    if(a==='save-asset'){
      checkpoint();changeAsset(song,draft,reference,value('name'),value('description'),temp);
      return redraw();
    }
    if(a==='asset-history'){
      const list=filmAssets(song,draft).find(x=>x.id===reference).history;
      return open('wf-versions','素材历史',`<div class="wf-exports">${list.map((v,k)=>action('restore','history',v.name+' · '+v.description.slice(0,20),'tool',k)).join('')}</div>`);
    }
    if(a==='restore'){
      const v=filmAssets(song,draft).find(x=>x.id===reference).history[i];
      checkpoint();changeAsset(song,draft,reference,v.name,v.description,v.photo);return redraw();
    }
    if(a==='lock'){checkpoint();lock(i);render(false);return;}
    if(a==='directions'){showDirections=!showDirections;render(false);return;}
    if(a==='captions'){checkpoint();f.captions=!f.captions;render(false);
      if($('.sheet').open)return act($('[data-act=wf-settings]'));return;}
    if(a==='watch')return watch(i);
    if(a==='takes')return versions(i);
    if(a==='pick'){
      checkpoint();updateShot(draft,shotIndex,{take:i<0?undefined:i,still:i<0,localVideo:null});
      return redraw();
    }
    if(a==='upload'){
      if(draft.shots[i].locked)throw Error('先解锁这一镜');
      if($('.sheet').open)dismiss();shotIndex=i;return $('#wf-video').click();
    }
    if(a==='assemble')return assemble();
    if(a==='save-video'&&ready())return download(result.url,title()+'.'+result.ext);
    if(a==='download-text')return download(new Blob([workflowText(draft)],{type:'text/plain;charset=utf-8'}),title()+'-脚本.txt');
    if(a==='download-json')return download(new Blob([JSON.stringify({title:title(),song:song.title,draft},null,2)],{type:'application/json'}),title()+'-工程.json');
  }
  return {show,filterBar,act,tick,beforeSwitch,reset,release,cancel};
}
