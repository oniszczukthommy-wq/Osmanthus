import {createWorkflow} from './mv-workflow.js';
import {startWorkflow,workflowText,activeTake,movieCaptions,prepareScript,teamRoles} from './mv-workflow-domain.js';
import {icon} from './icons.js';
import {DIRECTOR_RATIOS,timedLyrics} from './mv-director-domain.js';
import {looks,routes,preferredRoute,creationRange,newCreation,cueText,filmDirection,cutToMusic,shotInstruction,reviewCuts,applyNotes,creationText} from './mv-creation-path.js';

const escapeText=value=>String(value??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const stamp=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(Math.floor(t%60)).padStart(2,'0');
const precise=t=>stamp(t)+'.'+String(Math.floor((t+.00001)*100)%100).padStart(2,'0');
const pic=(look,i=0)=>{
  const sequence={
    'city-pop':['city-pop','urban-folk','city-pop'],
    'pop-rock':['pop-rock','electronic-dance','synth-pop'],
    'dream-pop':['dream-pop','synth-pop','dream-pop'],
    cinematic:['cinematic','urban-folk','cinematic'],
    'urban-folk':['urban-folk','city-pop','urban-folk'],
    'synth-pop':['synth-pop','dream-pop','electronic-dance'],
    'electronic-dance':['electronic-dance','pop-rock','synth-pop']
  }[look.id];
  return './assets/mv-looks/'+sequence[i%sequence.length]+'.webp';
};
const button=(act,glyph,label,cls='',attr='')=>`<button type="button" data-act="${act}" class="${cls}" title="${escapeText(label)}" aria-label="${escapeText(label)}" ${attr}>${glyph?icon(glyph):''}${cls.split(' ').includes('ico')?'':escapeText(label)}</button>`;
const tag=(id,v)=>`data-${id}="${escapeText(v)}"`;
const mark='<span class="mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
const cap=(v,min,max)=>Math.min(max,Math.max(min,v));
const slug=(s,r)=>s.title+'  '+stamp(r.start)+' – '+stamp(r.end);
function bars(values,count=70,a=0,b=1,progress=false){
  const sample=values?.slice(Math.floor(values.length*a),Math.ceil(values.length*b))||[];
  if(!sample.length)return '<span class="flat"></span>';
  const group=sample.length/count;
  const peaks=Array.from({length:count},(_,i)=>Math.max(.005,...sample.slice(Math.floor(i*group),Math.ceil((i+1)*group))));
  const max=Math.max(...peaks);
  const rectangles=peaks.map((peak,i)=>{
    const h=6+91*Math.pow(peak/max,1.65);
    return `<rect x="${i*4}" y="${(100-h)/2}" width="2.3" height="${h}" rx="1.1" fill="currentColor"/>`;
  }).join('');
  const shapes=progress?'<g class="unplayed">'+rectangles+'</g><g class="played">'+rectangles+'</g>':rectangles;
  return `<svg preserveAspectRatio="none" viewBox="0 0 ${count*4} 100" aria-hidden="true">${shapes}</svg>`;
}
async function decodeWave(song,url){
  if(song.waveform?.length)return;
  if(!window.AudioContext)throw Error('当前浏览器无法解析音频');
  const ctx=new AudioContext({sampleRate:11025});
  try{
    const response=await fetch(url);
    if(!response.ok)throw Error('未取到音频');
    const buf=await ctx.decodeAudioData(await response.arrayBuffer());
    const samples=buf.getChannelData(0),size=Math.ceil(samples.length/900);
    const peaks=[];
    for(let i=0;i<samples.length;i+=size){
      let sum=0;
      for(let j=i;j<Math.min(i+size,samples.length);j++)sum+=samples[j]**2;
      peaks.push(Math.sqrt(sum/size));
    }
    song.waveform=peaks;
  }finally{await ctx.close();}
}

export function createCreationRoom({state,api,localUrl=x=>x,archive,handoff,standalone=false}){
  const wrap=document.getElementById('mv-creation');
  const host=document.createElement('div');
  wrap.append(host);
  const shadow=host.attachShadow({mode:'open'});
  const $=s=>shadow.querySelector(s);
  const $$=s=>[...shadow.querySelectorAll(s)];
  const sheet=document.getElementById('creation-theme');
  shadow.innerHTML=(sheet?sheet.innerHTML:'<link rel="stylesheet" href="./mv-creation.css"><link rel="stylesheet" href="./mv-workflow.css">')+`
    <main></main><dialog aria-labelledby="sheet-title" class="sheet"></dialog>
    <input type="file" id="add-song" hidden accept="audio/*">
    <input type="file" id="add-image" hidden accept="image/jpeg,image/png,image/webp" multiple>
    <div class="toast" role="status" hidden></div>`;
  const main=$('main'),modal=$('.sheet'),track=new Audio();
  let view='workflow',canvasScroll,canvasWidth,waitingForSong=false;
  let song,d,origin,files=[],catalog=[],pending,trim,modalType='',rangeEnd=0,sel='',choice=0,writing='',mobile='talk';
  const small=()=>window.matchMedia('(max-width:790px)').matches;
  let transform={x:0,y:0,z:1},hand=small(),undo=[],noticeTimer,working=false,cards=[],ephemeral=[],scheduled=0;
  const isHome=()=>d.stage==='start';
  const url=s=>localUrl(s.source.url);
  const srcFor=id=>song?.previews?.[id]?.url?localUrl(song.previews[id].url):'';
  const key=s=>'osmanthus:mv:conversation:v2:'+(s?.id||'empty');
  const stored=s=>{try{return JSON.parse(localStorage.getItem(key(s)));}catch{return null;}};
  const note=text=>{
    const node=$('.toast');node.textContent=text;node.hidden=false;clearTimeout(noticeTimer);
    if(modal.open)modal.append(node);else shadow.append(node);
    noticeTimer=setTimeout(()=>node.hidden=true,2900);
  };
  const say=(text,task='',artifact='')=>d.log.push({text,task,artifact,workflow:view==='workflow'});
  const me=text=>d.log.push({me:true,text});
  const remember=()=>{
    if(isHome()||song?.localFile)return;
    try{localStorage.setItem(key(song),JSON.stringify(d));}
    catch{note('浏览器空间不足，请导出分镜');}
  };
  const checkpoint=()=>{
    undo.push({song,d:structuredClone(d)});if(undo.length>18)undo.shift();
  };
  const flow=createWorkflow({$, $$, state:()=>({song,d}),render,checkpoint,remember,say,button,mark,esc:escapeText,pic,mediaUrl:localUrl,srcFor,imageFor,
    waveBars,precise,stamp,open:sheetOpen,dismiss,note,play,stop,track,canProduce:!!handoff,undoable:()=>undo.length>0});
  function enterWorkflow(){
    if(!song)return;
    if(isHome()){
      d.idea=writing.trim()||d.idea;
      writing='';
    }
    startWorkflow(d);
    if(!d.log.length){
      d.log.push({me:true,text:d.idea||'为这首歌做一支 MV',artifact:'song',workflow:true});
      const cue=cueText(song,d.range);
      say(cue?'这段从「'+cue.split('，')[0]+'」开始。':'先定一个拍法。','选取音乐|'+slug(song,d.range));
    }
    choice=d.kind;
  }
  function changeView(next){
    if(next===view)return;
    if(next==='workflow'&&!song&&!isHome()){waitingForSong=true;return chooseMusic();}
    flow.beforeSwitch();stop();
    if(view==='canvas'){canvasScroll=$('.log')?.scrollTop;canvasWidth=main.clientWidth;}
    view=next;
    if(!isHome()){
      if(view==='workflow')enterWorkflow();
      else if(d.stage==='route')choice=d.kind||0;
    }
    if(view==='canvas'&&small()&&canvasScroll==null&&d.shots.length)mobile='board';
    render(canvasScroll==null||canvasWidth!==main.clientWidth);
    if(view==='canvas'&&$('.log')&&canvasScroll!=null)$('.log').scrollTop=canvasScroll;
  }
  function resetSelection(){sel='';choice=0;writing='';}
  function start(s,r,ratio,autoOpen=false){
    flow.reset();canvasScroll=undefined;waitingForSong=false;
    song=s;d=(autoOpen&&s&&stored(s))||newCreation(song,r,ratio||song?.ratio);undo=[];resetSelection();mobile='talk';
    if(autoOpen&&song)enterWorkflow();
    if(song)void wave(song);
    render();
  }
  async function wave(s){
    try{
      await decodeWave(s,url(s));
      if(s===song||s===pending)$$('[data-wave]').forEach(el=>{
        const full=el.dataset.wave==='full';
        if(full?s===pending:s===song)el.innerHTML=waveBars(s,full);
      });
    }catch{if(pending===s&&modalType==='trim')note('波形暂不可用，仍可试听选段');}
  }
  function waveBars(s,full=false){
    const a=full?0:d.range.start/s.source.duration,b=full?1:d.range.end/s.source.duration;
    const progress=!full&&view==='workflow'&&!isHome();
    return bars(s.waveform,full?182:progress?108:66,a,b,progress);
  }
  function stop(){
    track.pause();rangeEnd=0;
    $$('.audition').forEach(x=>x.classList.remove('audition'));
    $$('.node.current').forEach(node=>node.classList.remove('current'));
    $$('.wave-sm').forEach(node=>node.style.removeProperty('--played'));
    $$('[data-act="listen"],[data-act="preview-play"]').forEach(x=>x.innerHTML=icon('play'));
  }
  function playState(){
    const playing=!track.paused;
    $$('[data-act="listen"],[data-act="preview-play"]').forEach(x=>{
      x.innerHTML=icon(playing?'pause':'play');
      x.title=playing?'暂停':'播放';x.setAttribute('aria-label',x.title);
    });
  }
  async function play(s,r,seek=r.start){
    stop();
    const location=new URL(url(s),document.baseURI).href;
    if(track.src!==location)track.src=location;
    rangeEnd=r.end;track.currentTime=seek;
    try{await track.play();}catch(e){if(e.name!=='AbortError')note('音乐无法播放，请重新选择');}
  }
  track.onplay=track.onpause=playState;
  track.addEventListener('pause',()=>$('.wf-watch video')?.pause());
  shadow.addEventListener('play',e=>{if(e.target.matches('.wf-movie'))stop();},true);
  track.onended=stop;
  track.ontimeupdate=()=>{
    const t=track.currentTime;
    if(!rangeEnd)return;
    if(view==='workflow'&&!modal.open)flow.tick(t);
    if(t>=rangeEnd){if(modalType==='preview')$('#seek').value=rangeEnd;stop();return;}
    if(modalType==='trim')$('.needle').style.left=100*t/pending.source.duration+'%';
    if(modalType==='preview')showFrame(t);
    if(song&&d.range&&!modal.open){
      $$('.node[data-id^="shot-"]').forEach(node=>{
        const cut=d.shots.find(c=>c.id===node.dataset.id);
        node.classList.toggle('current',!!cut&&t>=cut.start&&t<cut.end);
      });
      $$('.wave-sm').forEach(x=>x.style.setProperty('--played',cap(100*(t-d.range.start)/d.range.duration,0,100)+'%'));
    }
  };
  function clip(){
    if(!song)return button('library','music','选择音乐','music-pick');
    return `<div class="song-chip">${button('listen','play','播放','ico disc')}
      <button type="button" data-act="trim" class="song-cut" title="截取音乐"><strong>${escapeText(song.title)}</strong>
      <small>${precise(d.range.start)} – ${precise(d.range.end)}</small></button>
      <span data-wave class="wave-sm">${waveBars(song)}</span>
      ${button('trim','cut','截取音乐','ico')+button('remove','close','移除音乐','ico')}</div>`;
  }
  function posters(all=false){
    return `<div class="posters">${looks.slice(0,all?looks.length:4).map((l,i)=>`<button type="button" data-act="look" data-n="${i}" aria-pressed="${d.look?.id===l.id}">
      <img src="${pic(l)}" alt=""><span>${l.title}</span><b>${icon(d.look?.id===l.id?'check':'arrow-up')}</b></button>`).join('')}</div>`;
  }
  const refs=()=>d.refs.map((x,i)=>`<button data-act="ref-remove" data-n="${i}" class="thumb" title="移除参考图" aria-label="移除参考图 ${i+1}"><img src="${escapeText(x)}" alt="">${icon('close')}</button>`).join('');
  function compose(home){
    const target=cards.find(x=>x.id===sel);
    const mode=d.mode==='manual'?'手动':'自动';
    const compact=home?'tool':'ico';
    const tools=home?button('image','image','参考图',compact)+button('start-art','users',d.subject?'人物与场景':'人物',compact):button('attach','plus','上传',compact)+button('templates','layers','模板',compact);
    return `<section class="compose ${home?'hero-input':''}">
      ${home?`<div class="attachments">${clip()}${refs()}${d.look?button('unlook','close',d.look.title,'soft'):''}</div>`:
      target?`<div class="quote">${button('deselect','close',target.title,'soft')}</div>`:''}
      <textarea rows="2" maxlength="1200" aria-label="创作要求" placeholder="${home?'写下你的 MV 创意':sel?'想怎么改？':'说说你的想法'}">${escapeText(writing)}</textarea>
      <footer>${tools}
      ${button('prefs','settings','设置',compact)}
      ${home&&view==='workflow'?'':`<button data-act="mode" class="tool mode" aria-label="${mode}模式">${icon(d.mode==='manual'?'hand':'spark')}${mode}${icon('chevron')}</button>`}
      <span class="push"></span>${button('send','arrow-up','发送','ico go',canSend()?'':'disabled')}</footer></section>`;
  }
  const canSend=()=>!!(writing.trim()||(isHome()&&(song||d.look||d.refs.length||d.subject)));
  function homePage(){
    const saved=stored(song);
    return `<div class="home">
      <aside class="rail"><div class="wordmark">${mark}桂花音乐</div>
        ${button('new','plus','新项目','new')}
        ${button('home','film','音乐视频','picked')+button('library','music','选择音乐')+button('templates','layers','模板')}
        <hr>${button('history','history','项目历史')}
        ${saved?button('resume','arrow-right',song?.title||'继续构思','recent'):''}
        <span class="push"></span>${standalone?'':button('exit','back','返回工作台')}</aside>
      <section class="landing">
        <header>${flow.filterBar(view)}<div class="small-logo">${mark}桂花音乐</div><span class="push"></span>
          ${saved?button('resume','restart','继续创作','tool'):''}
          ${button('history','history','项目历史','ico')+(!standalone?button('exit','close','退出创作','ico'):'')}</header>
        <div class="intro"><h1>想拍怎样的 MV<span>？</span></h1>
          ${compose(true)}
          ${view==='canvas'?`<div class="shortcuts">${button('start-talk','book','先聊创意')}</div>`:''}
          <div class="shelf"><h2>视觉风格</h2>${button('templates','arrow-right','浏览模板','ico')}</div>
          ${posters()}
        </div></section></div>`;
  }
  function question(){
    const art=d.stage==='art';
    if(d.stage==='music')return `<p>想用哪首歌来排镜头？</p>${button('library','music','选择音乐','primary')}`;
    if(d.stage==='cut')return `<div class="actions">${button('preview','play','播放分镜','primary mobile-preview')+button('review','scan',d.review?'再检查一次':'检查分镜','tool')}</div>`;
    if(d.stage==='review'){
      const items=d.review||[];
      const ready=items.some(x=>x.fix&&!d.shots.find(s=>s.id===x.id)?.locked);
      return `<div class="notes">${items.map(x=>`<button data-act="find" data-id="${x.id}"><b>${x.id.split('-')[1].padStart(2,'0')}</b>${escapeText(x.msg)}${icon('arrow-right')}</button>`).join('')}</div>
        <div class="actions">${ready?button('apply','check','采用建议并复查','primary'):''}${button('preview','play','播放分镜',ready?'tool':'primary')+button('review','scan','复查','tool')}</div>`;
    }
    let options=art?['照这个方向排分镜','调整人物和场景','换个视觉风格']:routes;
    if(d.stage==='source')options=['用已有的歌','先聊片子的方向','从人物和场景开始','照着参考图做'];
    return `<div class="ask"><p>${art?'人物和场景合适吗？':d.stage==='source'?'想从哪里开始？':'这支 MV，想怎么拍？'}</p>
      <div role="radiogroup">${options.map((o,i)=>`<button role="radio" aria-checked="${choice===i}" data-act="choose" data-n="${i}"><i></i>${o}</button>`).join('')}</div>
      <footer><span class="push"></span>${button('confirm','','确认','primary')}</footer></div>`;
  }
  function messages(log,full=false){
    return log.map((m,i)=>{
      const card=cards.find(c=>c.id===m.artifact);
      const by=!m.me&&(i===0||log[i-1].me);
      const who=card?.edit==='shot'?teamRoles[2]:card&&['subject','place'].includes(card.edit)?teamRoles[1]:teamRoles[0];
      const [heading,body]=(m.task||'').split('|');
      return `<div class="line ${m.me?'mine':'reply'}">
        ${by?`<strong class="by">${who===teamRoles[0]?mark:icon(who.glyph)}${who.name}</strong>`:''}
        ${m.text?card&&!m.me&&!full&&!m.task?button('find','arrow-right',m.text,'focus-message',tag('id',m.artifact)):`<p>${escapeText(m.text)}</p>`:''}
        ${m.task?`<details><summary>${icon('check')}${escapeText(heading)}${icon('chevron')}</summary><div>${escapeText(body||'')}</div></details>`:''}
        ${card&&(full||!m.me&&(m.task||!m.text))?button('find',m.artifact==='song'?'music':'canvas',card.title,'artifact',tag('id',m.artifact)):''}
      </div>`;
    }).join('');
  }
  function team(){
    const roles=[['创意脚本','brief'],['视觉素材','cast'],['故事板','shot-1']];
    return `<section class="crew-list"><header><h2>导演组</h2><span class="push"></span>${button('collaboration','history','协作记录','ico')}</header>
      ${roles.map(([label,target],i)=>{
        const role=teamRoles[i];
        return `<button type="button" data-act="crew-focus" data-id="${target}" title="${role.job} · ${label}">
          <span class="wf-agent a${i}"><span>${i?icon(role.glyph):mark}</span><strong>${role.name}</strong></span>
          <span class="push"></span>${label}${icon('arrow-right')}</button>`;
      }).join('')}</section>`;
  }
  function thread(){
    const showTeam=!!(d.workflow&&d.shots.length);
    const log=showTeam?d.log.filter((m,i)=>!m.workflow&&!(m.me&&m.artifact==='song')&&
      !(!m.me&&/^第 \d+ 镜已(锁定|解锁)。$/.test(m.text)&&!d.log[i-1]?.me)&&
      !/^(选取音乐|查看拍法|视觉设计师 · Nova|故事导演 · Sage)\|/.test(m.task||'')):d.log;
    if(showTeam&&!log.length&&d.idea)log.push({me:true,text:d.idea});
    return `<div class="chat" aria-label="创作对话">
      ${showTeam?team():''}
      <div class="log">${messages(log)}
        <div class="turn">${question()}</div></div>
      <div class="write">${compose(false)}</div></div>`;
  }
  function imageFor(shot,i){
    if(shot.locked&&shot.frozen&&!shot.frozen.startsWith('blob:'))return shot.frozen;
    const version=activeTake(song,shot);
    if(version?.image&&shot.take!==undefined)return localUrl(version.image);
    const src=d.refs.length&&d.refs[i%d.refs.length];
    return src||(shot.asset&&srcFor(shot.asset))||pic(d.look||looks[d.kind]||looks[0],i);
  }
  function buildCards(){
    const list=[];
    const add=(id,title,x,y,w,h,content,edit='')=>list.push({id,title,x,y,w,h,content,edit});
    const material=(path,alt)=>`<img draggable="false" src="${escapeText(path)}" alt="${escapeText(alt)}">`;
    const image=(path,alt)=>`<div class="media">${material(path,alt)}</div>`;
    const desc=t=>`<div class="desc">${escapeText(t)}</div>`;
    const theme=d.look||looks[d.kind]||looks[0],artwork=pic(theme);
    const hasArt=!!d.subject;
    const ref=i=>d.refs[i]||d.refs[0];
    if(song)add('song',song.title,0,0,342,130,`<div class="audio-node">
      ${button('listen','play','播放','ico disc')}<div><strong>${escapeText(song.title)}</strong>
      <small>${precise(d.range.start)} – ${precise(d.range.end)}</small></div>${button('trim','cut','截取音乐','ico')}</div>
      <div class="wave-sm" data-wave>${waveBars(song)}</div>`);
    add('brief','创意方向',0,song?192:0,342,hasArt?163:186,`<div class="brief"><b>${escapeText(d.look?.title||routes[d.kind]||'创意草稿')}<span>${d.ratio}</span></b>${desc(d.direction||d.idea||cueText(song,d.range)||'从一句话开始')}</div>`,'direction');
    if(hasArt){
      const art=d.workflow?.assets||{};
      const person=art['character-1']?.photo||ref(0)||(d.original&&srcFor('character-1'))||artwork;
      const other=art['character-2']?.photo||!d.refs.length&&d.original&&srcFor('character-2');
      add('cast','角色',422,0,300,164,`<div class="media">${material(person,d.subject)}${other?material(other,d.subject):''}</div>`+desc(d.subject),'subject');
      add('place','场景',422,218,300,164,image(art['scene-1']?.photo||ref(1)||(d.original&&srcFor('scene-1'))||pic(theme,1),d.place)+desc(d.place),'place');
    }
    d.refs.forEach((ref,i)=>add('ref-'+i,'参考图 '+(i+1),hasArt?820:422,i*225,250,164,image(ref,'参考图')));
    d.shots.forEach((shot,i)=>{
      const label='镜头 '+String(i+1).padStart(2,'0');
      const src=imageFor(shot,i);
      const top=`<div class="media shot-image" title="${escapeText(shot.description)}">${material(src,label)}</div>`;
      const cols=[2,4].includes(d.shots.length)?2:3;
      const width=cols===2?344:230;
      add(shot.id,label,(width+28)*(i%cols),452+Math.floor(i/cols)*252,width,188,top+desc(shot.edited?shot.description:shot.lyric||shot.description),'shot');
    });
    d.notes.forEach((n,i)=>add(n.id,'便签 '+(i+1),830,Math.max(0,d.refs.length)*225+i*170,245,108,desc(n.text),'note'));
    if(small()){
      let next=0;
      for(const c of list){
        if(c.id==='cast'||c.id==='place'){
          c.x=c.id==='place'?177:0;c.y=next;c.w=165;
          if(c.id==='place')next+=c.h+54;
        }else{
          c.x=0;c.y=next;c.w=342;next+=c.h+54;
        }
      }
    }
    return list.map(c=>({...c,...d.coords[(small()?'m-':'')+c.id]}));
  }
  function wires(){
    const arr=[];
    const path=(a,b,vertical=false)=>{
      const u=cards.find(x=>x.id===a),v=cards.find(x=>x.id===b);
      if(!u||!v)return;
      const x=u.x+u.w/(vertical?2:1),y=u.y+u.h/(vertical?1:2);
      const endX=v.x+(vertical?v.w/2:0),endY=v.y+(vertical?0:v.h/2);
      const k=vertical?(endY+y)/2:(endX+x)/2;
      arr.push(`<path d="M${x} ${y} C ${vertical?x:k} ${vertical?k:y} ${vertical?endX:k} ${vertical?k:endY} ${endX} ${endY}"/>`);
    };
    if(small()){
      for(let i=1;i<cards.length;i++){
        const id=cards[i].id,prev=cards[i-1].id;
        path(id==='place'?'brief':prev,id,true);
        if(prev==='place')path('cast',id,true);
      }
      return arr.join('');
    }
    path('song','brief',true);path('brief','cast');path('brief','place');
    if(d.shots.length){
      path('brief','shot-1',true);path('place','shot-'+Math.min(d.shots.length===4?2:3,d.shots.length),true);
      for(let i=1;i<d.shots.length;i++)if(cards.find(c=>c.id==='shot-'+i).y===cards.find(c=>c.id==='shot-'+(i+1)).y)path('shot-'+i,'shot-'+(i+1));
    }
    return arr.join('');
  }
  function node(c){
    const shot=d.shots.find(s=>s.id===c.id);
    return `<article class="node ${c.id===sel?'selected':''}" data-id="${c.id}" tabindex="0" aria-label="${escapeText(c.title)}" style="width:${c.w}px;height:${c.h}px;left:${c.x}px;top:${c.y}px">
      <div class="node-title">${shot?.locked?icon('lock'):''}${escapeText(c.title)}
        ${shot?`<span>${shot.duration.toFixed(1)} s</span>`:''}</div>
      <div class="paper">${c.content}</div></article>`;
  }
  function contextTools(){
    const c=cards.find(x=>x.id===sel);
    if(!c)return '';
    const shot=d.shots.find(s=>s.id===sel);
    return `<div class="context">${c.edit?button('edit','edit','编辑','ico'):''}${button('mention','arrow-down','引用到对话','ico')}
      ${shot?button('single','play','试听这镜','ico')+button('lock',shot.locked?'unlock':'lock',shot.locked?'解锁':'锁定','ico'):''}
      ${c.edit==='note'||sel.startsWith('ref-')?button('delete','trash','删除','ico'):''}${button('deselect','close','取消选择','ico')}</div>`;
  }
  function canvas(){
    return `<section class="canvas" aria-label="创意画布">
      <div class="space"><div class="world"><svg class="lines" width="1" height="1" aria-hidden="true">${wires()}</svg>${cards.map(node).join('')}</div></div>
      <div class="float">${contextTools()}</div>
      <div class="tools">
        <div>${button('pointer','pointer','选择','ico',`aria-pressed="${!hand}"`)+button('hand','hand','拖动画布','ico',`aria-pressed="${hand}"`)}<i></i>
        ${button('image','image','添加图片','ico')+button('note','text','添加便签','ico')+button('library','music','更换音乐','ico')+button('organize','grid','自动排列','ico')}</div>
        <div>${button('minus','minus','缩小','ico')}<button class="percent" data-act="fit" title="适应画布">100%</button>${button('plus','plus','放大','ico')+button('fit','scan','适应画布','ico')}</div>
      </div></section>`;
  }
  function render(fit=true){
    if(isHome()){cards=[];main.innerHTML=homePage();playState();return;}
    if(view==='workflow'&&song){
      cards=[];flow.show();remember();playState();return;
    }
    cards=buildCards();
    const made=d.shots.length>0;
    main.innerHTML=`<div class="studio" data-page="${mobile}">
      <header class="bar"><div class="project">${button('back','back','回到创作首页','ico')}<span class="wf-brand">${mark}</span>
        <strong>${escapeText(d.workflow?.title||song?.title||'新建 MV')}</strong>${button('history','history','项目历史','ico')}
        ${button('undo','undo','撤销','ico',undo.length?'':'disabled')}</div>
        <nav class="switch">${button('talk','','对话')+button('board','','镜头')}</nav>
        ${flow.filterBar('canvas')}<span class="push"></span>
        ${made?button('preview','play','播放分镜','tool preview')+button('download','download','导出分镜','ico'):''}
        ${made&&handoff?button('handoff','arrow-right','进入制作','primary'):''}
      </header>${thread()}${canvas()}</div>`;
    remember();playState();
    const log=$('.log');log.scrollTop=log.scrollHeight;
    if(fit)fitCards();else placeCards();
  }
  function placeCards(){
    if(!$('.world'))return;
    const {x,y,z}=transform;
    $('.world').style.transform=`translate(${x}px,${y}px) scale(${z})`;
    $('.space').style.backgroundPosition=`${x}px ${y}px`;
    $('.space').style.backgroundSize=`${Math.max(z*21,13)}px ${Math.max(z*21,13)}px`;
    $('.space').classList.toggle('hand',hand);
    $('.percent').textContent=Math.round(z*100)+'%';
  }
  function fitCards(list=cards,overview=false){
    const area=$('.space');if(!area||!area.clientWidth||!list.length)return;
    const left=Math.min(...list.map(c=>c.x)),top=Math.min(...list.map(c=>c.y))-30;
    const w=Math.max(...list.map(c=>c.x+c.w))-left,h=Math.max(...list.map(c=>c.y+c.h))-top;
    const avail=area.clientHeight-82;
    if(small()&&!overview&&list===cards){
      const z=Math.min(1.25,(area.clientWidth-44)/342);
      const focus=cards.find(c=>c.id===sel)||cards.find(c=>c.id==='shot-1')||cards[0];
      const y=cap(76-focus.y*z,Math.min(54,avail-(top+h)*z),54);
      transform={x:(area.clientWidth-342*z)/2,y,z};placeCards();return;
    }
    const z=cap(Math.min((area.clientWidth-62)/w,(avail-44)/h),.12,list.length===1?1.45:1.12);
    transform={x:(area.clientWidth-w*z)/2-left*z,y:(avail-h*z)/2-top*z+8,z};placeCards();
  }
  function scale(k,x,y){
    const t=transform,c=$('.space');
    x??=c.clientWidth/2;y??=c.clientHeight/2;
    const z=cap(t.z*k,.15,2.8);
    transform={x:x-(x-t.x)*z/t.z,y:y-(y-t.y)*z/t.z,z};placeCards();
  }
  function select(id,focus=false){
    const c=cards.find(c=>c.id===id);
    sel=c?.id||'';
    $$('.node').forEach(n=>n.classList.toggle('selected',n.dataset.id===sel));
    $('.float').innerHTML=contextTools();$('.write').innerHTML=compose(false);
    if(focus&&c){mobile='board';$('.studio').dataset.page=mobile;fitCards([c]);}
  }
  function sheetOpen(type,title,html){
    stop();modalType=type;
    shadow.append($('.toast'));$('.toast').hidden=true;
    modal.dataset.type=type;modal.innerHTML=`<header><h2 id="sheet-title">${escapeText(title)}</h2><span class="push"></span>${button('dismiss','close','关闭','ico')}</header>${html}`;
    if(!modal.open)modal.showModal();
  }
  function dismiss(){
    stop();waitingForSong=false;modalType='';modal.querySelector('video')?.pause();
    shadow.append($('.toast'));$('.toast').hidden=true;
    modal.close();modal.innerHTML='';
  }
  const done=(label='确定',act='done')=>`<footer><span class="push"></span>${button(act,'',label,'primary')}</footer>`;
  async function chooseMusic(){
    catalog=[...files];
    if(origin&&!catalog.some(o=>o.id===origin.id))catalog.push(origin);
    if(api){
      try{
        const {sessions}=await api('/api/mv-director');
        for(const s of sessions)if(!catalog.some(x=>x.id===s.id)&&s.source?.duration>=3)catalog.push(s);
      }catch{note('暂时读不到作品，可上传音乐');}
    }
    sheetOpen('library','选择音乐',`<div class="actions">${button('upload','upload','上传音乐','tool')}<input class="search" type="search" placeholder="搜索歌曲" aria-label="搜索歌曲"></div>
      <div class="songs">${catalog.map((s,i)=>`<button data-act="song" data-n="${i}">${icon('music')}<strong>${escapeText(s.title)}</strong><small>${stamp(s.source.duration)}</small>${icon('arrow-right')}</button>`).join('')}</div>`);
  }
  function openTrim(s){
    pending=s;trim=s.id===song?.id?{...d.range}:newCreation(s).range;
    const len=s.source.duration;
    sheetOpen('trim','截取音乐',`<div class="trim-name">${button('listen','play','播放','ico disc')}<strong>${escapeText(s.title)}</strong><span class="push"></span>${button('library','music','换歌','tool')}</div>
      <div class="timeline" data-trim><div data-wave="full">${waveBars(s,true)}</div><div class="band"><i data-edge="a"></i><i data-edge="b"></i></div><i class="needle"></i></div>
      <div class="ticks"><span>00:00</span><span>${stamp(len/2)}</span><span>${stamp(len)}</span></div>
      <div class="numbers"><input aria-label="开始秒数" type="number" min="0" max="${len-3}" step=".01" id="from">—<input aria-label="结束秒数" id="to" type="number" max="${len}" step=".01" min="3"><span>秒</span><span class="push"></span>
      ${[15,30,60].filter(n=>n<=len).map(n=>button('span','',n+'s','tool',tag('n',n))).join('')}</div>
      <footer><strong id="duration"></strong><span class="push"></span>${button('accept-trim','','下一步','primary')}</footer>`);
    refreshTrim();void wave(s);
  }
  function refreshTrim(){
    const len=pending.source.duration;
    $('.band').style.left=100*trim.start/len+'%';$('.band').style.width=100*trim.duration/len+'%';
    $('.needle').style.left=100*trim.start/len+'%';
    $('#from').value=trim.start;$('#to').value=trim.end;
    $('#duration').textContent='已选 '+trim.duration.toFixed(2)+' 秒';
    $$('[data-act="span"]').forEach(x=>x.setAttribute('aria-pressed',String(Number(x.dataset.n)===trim.duration)));
  }
  function acceptTrim(){
    const was=d.stage;
    if(d.shots.length&&(pending.id!==song?.id||trim.start!==d.range.start||trim.end!==d.range.end)){
      sheetOpen('reclip','为新片段重新排镜？','<p>镜头将重新排列，创意和参考图保留。</p>'+done('重新排镜','reclip'));return;
    }
    if(d.shots.length){dismiss();return;}
    installClip(was);
  }
  function installClip(was){
    const switchOnPick=waitingForSong;
    dismiss();
    if(switchOnPick)view='workflow';
    if(!isHome())checkpoint();
    const switched=song?.id!==pending.id;
    song=pending;d.range=trim;
    if(switched&&d.original)d.original=false;
    if(view==='workflow'){
      const hadShots=!!d.shots.length;
      if(switched&&d.workflow){d.workflow.assets={};delete d.workflow.title;}
      if(switched||hadShots){d.shots=[];d.review=null;d.stage=was==='start'?'start':'route';}
      enterWorkflow();
      if(hadShots)cut();
      flow.reset();resetSelection();choice=d.kind;render();return;
    }
    if(!isHome()){
      me('用这段音乐');say('选好了 '+trim.duration.toFixed(2)+' 秒。','选取音乐|'+slug(song,trim),'song');
      if(was==='music'||d.shots.length||d.mode==='auto'){
        if(!d.subject)direct();
        cut();
      }else if(was==='source')d.stage='route';
    }
    resetSelection();if(d.stage==='route')choice=preferredRoute(d.idea);render();
  }
  function preferences(){
    sheetOpen('prefs','偏好设置',`<h3>画幅</h3><div class="actions">${DIRECTOR_RATIOS.map(r=>button('ratio','',r,'tool',tag('ratio',r)+` aria-pressed="${d.ratio===r}"`)).join('')}</div>
      ${view==='workflow'?'':'<h3>协作方式</h3>'+modeOptions()}`);
  }
  const modeOptions=()=>`<div class="options">${[['manual','逐步确认'],['auto','自动排镜']].map(([v,t])=>
    `<button data-act="setmode" data-value="${v}" aria-pressed="${d.mode===v}"><b>${t}</b>${d.mode===v?icon('check'):''}</button>`).join('')}</div>`;
  const field=(label,k,value)=>`<label>${label}<textarea name="${k}" maxlength="600" rows="3">${escapeText(value)}</textarea></label>`;
  function editCard(id){
    const c=cards.find(x=>x.id===id);
    if(!c?.edit)return;
    const shot=d.shots.find(s=>s.id===id);
    if(shot?.locked)return note('先解锁这镜再修改');
    const text=shot?.description??d.notes.find(x=>x.id===id)?.text??d[c.edit];
    sheetOpen('edit',c.title,field('内容','text',text)+done('保存','save-edit'));
    $('textarea[name=text]').focus();
  }
  function editArt(){
    sheetOpen('art','人物和场景',field('主角','subject',d.subject)+field('场景','place',d.place)+done('更新画布','save-art'));
  }
  function historyView(n=(song||origin)?.outputs?.length-1){
    const s=song||origin,versions=s?.outputs||[],past=versions[n];
    sheetOpen('history','项目历史',`<div class="actions">${stored(s)?button('resume','restart','继续草稿','tool'):''}${archive&&s?.id===origin?.id&&s?button('archive','film','审片与版本对照','tool'):''}</div>
      ${past?`<video src="${escapeText(localUrl(past.url))}" controls playsinline preload="metadata"></video>
      <div class="actions">${versions.map((v,i)=>button('version','','成片 '+(i+1),'tool',tag('n',i)+` aria-pressed="${i===n}"`)).join('')}</div>`:stored(s)?'':'<p>还没有成片。</p>'}`);
  }
  function showFrame(t){
    const i=d.shots.findIndex(c=>t>=c.start&&t<c.end);
    if(i<0)return;
    const frame=$('.frame');
    if(frame.dataset.i!==String(i)){
      frame.dataset.i=i;
      const shot=d.shots[i];
      frame.querySelector('img').src=imageFor(shot,i);
      $('#direction').textContent=String(i+1).padStart(2,'0')+'   '+shot.description;
      $$('[data-act="jump"]').forEach((b,j)=>b.setAttribute('aria-pressed',String(j===i)));
    }
    frame.querySelector('span').textContent=d.workflow?.captions===false?'':movieCaptions(song,d).find(l=>l.start<=t&&l.end>t)?.text||'';
    $('#time').textContent=stamp(t-d.range.start)+' / '+stamp(d.range.duration);
    $('#seek').value=t;
  }
  function playBoard(){
    sheetOpen('preview','分镜预演',`<div class="frame" style="aspect-ratio:${d.ratio.replace(':','/')}"><img alt="参考画面"><span></span></div><p id="direction"></p>
      <footer>${button('preview-play','pause','暂停','ico disc')}<input aria-label="播放进度" id="seek" type="range" min="${d.range.start}" max="${d.range.end}" step=".01"><small id="time"></small></footer>
      <div class="cuts">${d.shots.map((s,i)=>button('jump','',String(i+1).padStart(2,'0'),'tool',tag('n',i))).join('')}</div>`);
    showFrame(d.range.start);void play(song,d.range);
  }
  function direct(){
    const direction=filmDirection(song,d);
    if(d.workflow?.customArt){direction.subject=d.subject;direction.place=d.place;}
    Object.assign(d,direction);d.stage='art';choice=0;
    const visual=d.original&&song.plan.summary?song.plan.summary:d.place+'。'+(d.look||looks[d.kind]).motion+'。';
    say(visual,'整理画面设定|编剧 · '+routes[d.kind]+'\n美术 · '+d.subject+' / '+d.place,'place');
  }
  function cut(){
    if(!song){d.stage='music';return;}
    if(view==='workflow'){
      prepareScript(song,d);d.workflow.step=3;
    }else{
      d.shots=cutToMusic(song,d);d.review=null;d.stage='cut';
      if(d.workflow){d.workflow.step=3;d.workflow.dirty=false;}
    }
    const beats=d.shots.filter(x=>x.musicCue).length;
    const info=beats?d.shots[0].musicCue.bpm+' BPM，按重拍和乐句切镜。':d.shots.some(s=>s.lyric)?'按歌词分句切镜。':'按选段时长切镜。';
    say('排好了 '+d.shots.length+' 镜。'+(d.original||d.refs.length?'用已有画面配歌预演。':'先用风格图配歌预演。'),
      '查看分镜依据|剪辑 · '+info+'\n分镜 · '+d.shots.map(x=>precise(x.start)).join(' / '),'shot-1');
  }
  function begin(from=''){
    stop();
    if(view==='workflow'&&song){
      enterWorkflow();render();
      if(from==='从角色开始')$('[data-act=wf-character]').click();
      return;
    }
    if(view==='workflow'){waitingForSong=true;return chooseMusic();}
    const input=writing.trim();
    d.idea=input;d.stage='route';
    d.log.push({me:true,text:input||from||(d.look?d.look.title:'为这首歌做一支 MV'),artifact:song?'song':''});
    if(d.mode==='auto'||d.look||from==='从角色开始'){
      direct();
      if(d.mode==='auto')cut();
      else if(from==='从角色开始'&&!d.look){editArt();}
    }else if(!song&&!from){d.stage='source';say('可以先说画面，音乐晚点再选。');}
    else{
      const cue=cueText(song,d.range);
      say(cue?'这段从「'+cue.split('，')[0]+'」开始。':'先定一个方向，细节随时能改。',
        song?'已读取音乐片段|'+slug(song,d.range)+(cue?'\n'+cue:''):'');
    }
    resetSelection();if(d.stage==='route')choice=preferredRoute(d.idea);render();
  }
  function confirm(){
    checkpoint();
    if(d.stage==='route'){
      d.kind=choice;me(routes[choice]);direct();
    }else if(d.stage==='art'){
      if(choice===1)return editArt();
      if(choice===2)return sheetOpen('templates','选择视觉风格',posters(true));
      me('就这样，排分镜');cut();
    }else if(d.stage==='source'){
      if(choice===0)return chooseMusic();
      if(choice===3)return $('#add-image').click();
      if(choice===2){direct();editArt();}else{d.stage='route';me('先聊片子的方向');say('好，等画面定下来再加音乐。');}
    }
    resetSelection();render();
  }
  function inspectCuts(){
    d.review=reviewCuts(d.shots,d.range);d.stage='review';
    const n=d.review.length;
    say(n?'有 '+n+' 处值得再看。':'切点完整，分镜无重复。','本地分镜检查|检查选段覆盖、相邻分镜词和已知重拍。未分析成片画面。');
  }
  function changeCard(text){
    const c=cards.find(x=>x.id===sel);
    if(d.shots.length&&/第\s*[0-9一二三四五六七八九十两]+\s*个?(?:镜|幅|段)/.test(text))sel='';
    if(sel&&c?.edit==='note')d.notes.find(x=>x.id===sel).text=text;
    else if(sel&&c?.edit&&c.edit!=='shot'){
      d[c.edit]=text;if(c.edit==='direction')d.idea=text;
      if(c.edit==='subject'||c.edit==='place'){
        d.original=false;
        if(d.workflow)d.workflow.customArt=true;
        for(const shot of d.shots)if(!shot.locked)shot[c.edit==='subject'?'cast':'scene']='';
      }
    }else{
      const edit=shotInstruction(text,sel,d.shots);
      if(edit.error){say(edit.error);return;}
      const i=d.shots.findIndex(s=>s.id===edit.id),shot=d.shots[i];
      if(edit.changes.locked)shot.frozen=imageFor(shot,i);
      if(edit.changes.locked===false)delete shot.frozen;
      Object.assign(shot,edit.changes);
      sel=edit.id;say(edit.reply,'',edit.id);
      d.review=null;d.stage='cut';return;
    }
    say('已更新'+c.title+'。','',sel);
  }
  function send(){
    if(isHome())return begin();
    const text=writing.trim();if(!text)return;
    checkpoint();me(text);writing='';
    if(d.shots.length&&/^(复查|复审|检查分镜|审片)$/.test(text))inspectCuts();
    else if(d.shots.length&&/^(播放|播放分镜|预演|预览)$/.test(text)){render(false);return playBoard();}
    else if(d.stage==='art'&&/^(确认|排分镜|继续|开始|就这样|确定)[。！!]*$/.test(text))cut();
    else if(d.shots.length||cards.find(x=>x.id===sel)?.edit)changeCard(text);
    else{
      d.direction=d.idea=text;
      if(d.stage==='source')d.stage='route';
      if(d.stage==='route'&&/表演|演唱|现场|叙事|故事|剧情|抽象|视觉/.test(text)){
        d.kind=/表演|演唱|现场/.test(text)?1:/抽象|视觉/.test(text)?2:0;direct();
      }else say('已写进创意方向。','', 'brief');
    }
    render(false);
  }
  async function act(b){
    const {act:a,n,id}=b.dataset;
    if(a==='workflow'||a==='canvas-view')return changeView(a==='workflow'?'workflow':'canvas');
    if(a.startsWith('wf-'))return flow.act(b);
    if(a==='dismiss')return dismiss();
    if(a==='exit'){stop();wrap.close();return;}
    if(a==='new'||a==='home'){stop();return start(a==='home'?origin:null);}
    if(a==='back'){stop();remember();start(song,d.range,d.ratio);return;}
    if(a==='undo'&&undo.length){
      const prev=undo.pop();stop();song=prev.song;d=prev.d;resetSelection();
      if(!song&&!isHome())view='canvas';
      render();return;
    }
    if(a==='resume'){
      const s=stored(song)?song:origin,saved=stored(s);
      if(!saved)return note('没有可继续的草稿');
      dismiss();song=s;d=saved;undo=[];resetSelection();if(song)void wave(song);render();return;
    }
    if(a==='history'||a==='version')return historyView(n===undefined?undefined:Number(n));
    if(a==='archive'){dismiss();return archive();}
    if(a==='send')return send();
    if(a==='start-talk')return begin('先聊创意');
    if(a==='start-art'){
      if(view==='workflow'&&!song){
        sheetOpen('home-cast','人物与场景',field('人物','subject',d.subject)+field('场景','place',d.place)+done('保存','home-cast-save'));
        return;
      }
      return begin('从角色开始');
    }
    if(a==='home-cast-save'){
      const subject=$('[name="subject"]').value.trim(),place=$('[name="place"]').value.trim();
      if(!subject||!place)return note('请补充人物和场景');
      d.subject=subject;d.place=place;startWorkflow(d);d.workflow.customArt=true;d.stage='start';dismiss();render();return;
    }
    if(a==='library')return chooseMusic();
    if(a==='song')return openTrim(catalog[Number(n)]);
    if(a==='remove'){stop();song=null;d.range=null;return render();}
    if(a==='trim')return openTrim(song);
    if(a==='accept-trim')return acceptTrim();
    if(a==='reclip')return installClip(d.stage);
    if(a==='span'){stop();trim=creationRange(pending,trim.start,Number(n));refreshTrim();return;}
    if(a==='listen'){
      if(!track.paused)return stop();
      return modalType==='trim'?play(pending,trim):play(song,d.range);
    }
    if(a==='attach')return sheetOpen('attach','添加素材','<div class="actions">'+button('library','music','音乐','tool')+button('image','image','参考图','tool')+'</div>');
    if(a==='upload'||a==='image')return $(a==='upload'?'#add-song':'#add-image').click();
    if(a==='templates')return sheetOpen('templates','选择视觉风格',posters(true));
    if(a==='unlook'){d.look=null;d.kind=null;render();return;}
    if(a==='look'){
      if(!isHome())checkpoint();
      dismiss();d.look=looks[Number(n)];d.kind=d.look.kind;
      if(!isHome()){
        me('用「'+d.look.title+'」的风格');
        if(d.shots.length){
          const old=d.shots;
          Object.assign(d,filmDirection(song,d));
          d.shots=cutToMusic(song,d).map((s,i)=>old[i]?.locked||old[i]?.edited?old[i]:s);
          d.review=null;d.stage='cut';say('风格已更新，保留已锁定和手改的镜头。');
        }else direct();
      }
      return render();
    }
    if(a==='mode')return sheetOpen('mode','协作方式',modeOptions());
    if(a==='prefs')return preferences();
    if(a==='ratio'){if(!isHome())checkpoint();d.ratio=b.dataset.ratio;render(false);preferences();return;}
    if(a==='setmode'){
      if(!isHome())checkpoint();
      d.mode=b.dataset.value;dismiss();
      if(d.mode==='auto'&&!isHome()&&!d.shots.length){if(!d.subject)direct();cut();}
      render();return;
    }
    if(a==='confirm')return confirm();
    if(a==='choose'){
      choice=Number(n);$$('[role=radio]').forEach(btn=>btn.setAttribute('aria-checked',String(b===btn)));return;
    }
    if(a==='talk'||a==='board'){mobile=a;$('.studio').dataset.page=a;if(a==='board')fitCards();else $('.log').scrollTop=$('.log').scrollHeight;return;}
    if(a==='pointer'||a==='hand'){hand=a==='hand';render(false);return;}
    if(a==='plus'||a==='minus')return scale(a==='plus'?1.2:1/1.2);
    if(a==='fit')return fitCards(cards,true);
    if(a==='organize'){checkpoint();d.coords={};return render();}
    if(a==='collaboration')return sheetOpen('collaboration','协作记录',messages(d.log,true));
    if(a==='crew-focus'){
      const group=cards.filter(c=>id==='cast'?['cast','place'].includes(c.id):id==='shot-1'?c.edit==='shot':c.id===id);
      if(!group.length)return;
      if(sel===group[0].id&&$('.studio').dataset.page==='board'){select('');fitCards();return;}
      select(group[0].id,true);
      if(!small()&&group.length>1)fitCards(group);
      return;
    }
    if(a==='find'){if(modal.open)dismiss();return select(id,true);}
    if(a==='deselect')return select('');
    if(a==='mention'){mobile='talk';$('.studio').dataset.page=mobile;$('.compose textarea').focus();return;}
    if(a==='note')return sheetOpen('note','添加便签',field('内容','text','')+done('放到画布','save-note'));
    if(a==='ref-remove'){d.refs.splice(Number(n),1);return render();}
    if(a==='delete'){
      checkpoint();
      if(sel.startsWith('ref-'))d.refs.splice(Number(sel.slice(4)),1);
      else d.notes=d.notes.filter(x=>x.id!==sel);
      sel='';return render();
    }
    if(a==='edit')return editCard(sel);
    if(a==='save-edit'||a==='save-note'){
      const text=$('textarea[name=text]').value.trim();if(!text)return note('请填写内容');
      checkpoint();
      if(a==='save-note'){sel='note-'+Date.now();d.notes.push({id:sel,text});}
      else{
        const cut=d.shots.find(c=>c.id===sel);
        if(cut){cut.description=text;cut.edited=true;d.review=null;d.stage='cut';}
        else changeCard(text);
      }
      dismiss();return render(a==='save-note');
    }
    if(a==='save-art'){
      const subject=$('textarea[name=subject]').value.trim(),place=$('textarea[name=place]').value.trim();
      if(!subject||!place)return note('请写下人物和场景');
      checkpoint();d.subject=subject;d.place=place;
      d.original=false;d.direction=d.idea||subject+'，'+place;
      me(subject+' / '+place);say('人物和场景已更新。','','cast');dismiss();choice=0;return render();
    }
    if(a==='lock'){checkpoint();changeCard(d.shots.find(s=>s.id===sel).locked?'解锁':'锁定');render(false);return;}
    if(a==='single')return play(song,d.shots.find(x=>x.id===sel));
    if(a==='review'){checkpoint();me('检查分镜');inspectCuts();render(false);return;}
    if(a==='apply'){
      checkpoint();me('采用建议并复查');
      const revised=applyNotes(d.shots,d.review);
      const changes=revised.flatMap((s,i)=>s===d.shots[i]?[]:['第 '+(i+1)+' 镜']);
      say('更新了'+changes.join('、')+'。','查看修改|分镜 · 只改建议对应的画面描述。\n剪辑 · 保留原切点和已锁定镜头。');
      d.shots=revised;inspectCuts();render(false);return;
    }
    if(a==='preview')return playBoard();
    if(a==='preview-play'){
      if(!track.paused){track.pause();return;}
      const pos=Number($('#seek').value);return play(song,d.range,pos>d.range.end-.25?d.range.start:pos);
    }
    if(a==='jump'){const t=d.shots[Number(n)].start;showFrame(t);return play(song,d.range,t);}
    if(a==='download'){
      const link=document.createElement('a');link.download=song.title+'-分镜.txt';
      link.href=URL.createObjectURL(new Blob([creationText(song,d)],{type:'text/plain;charset=utf-8'}));
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);return;
    }
    if(a==='handoff'){
      if(working)return;
      if(modal.open)dismiss();
      working=true;b.disabled=true;stop();remember();
      try{await handoff(song,d,d.workflow?workflowText(d):creationText(song,d));wrap.close();}
      finally{b.disabled=false;working=false;}
    }
  }
  shadow.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(b?.dataset.act)void act(b).catch(err=>note(err.message));
    else if(e.target===modal){
      const r=modal.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismiss();
    }
  });
  shadow.addEventListener('input',e=>{
    const t=e.target;
    if(t.matches('.compose textarea')){writing=t.value;$('.go').disabled=!canSend();}
    if(t.matches('.search'))$$('.songs button').forEach(x=>x.hidden=!x.textContent.toLowerCase().includes(t.value.trim().toLowerCase()));
    if(t.id==='seek'){showFrame(Number(t.value));track.currentTime=Number(t.value);}
  });
  shadow.addEventListener('keydown',e=>{
    if(e.isComposing)return;
    if(e.key==='Enter'&&!e.shiftKey&&e.target.matches('.compose textarea')){
      e.preventDefault();if(canSend())$('.go').click();
    }else if(e.key==='Enter'&&e.target.matches('.node')){select(e.target.dataset.id);editCard(sel);}
    else if(e.key==='Escape'&&!modal.open&&sel){e.preventDefault();select('');}
  });
  shadow.addEventListener('change',async e=>{
    const t=e.target;
    if(t.id==='from'||t.id==='to'){
      stop();
      const end=cap(Number($('#to').value),3,pending.source.duration);
      const start=cap(Number($('#from').value),0,pending.source.duration-3);
      trim=t.id==='to'?creationRange(pending,cap(trim.start,Math.max(end-60,0),end-3),Math.min(60,end-trim.start)):
        creationRange(pending,start,trim.end-start);
      refreshTrim();
    }
    if(!['add-image','add-song'].includes(t.id)||!t.files?.length)return;
    const items=[...t.files],file=items[0];t.value='';
    try{
      if(t.id==='add-song'){
        if(file.size>80e6)throw Error('音乐请控制在 80 MB 内');
        const src=URL.createObjectURL(file);ephemeral.push(src);
        const duration=await new Promise((resolve,reject)=>{
          const a=new Audio();a.onloadedmetadata=()=>resolve(a.duration);a.onerror=()=>reject(Error('音乐格式不支持'));a.src=src;
        });
        if(!Number.isFinite(duration)||duration<3||duration>1200)throw Error('请选择 3 秒至 20 分钟的音频');
        const s={id:'file-'+Date.now(),localFile:file,title:file.name.replace(/\.[^.]+$/,''),source:{duration,url:src},lyrics:[]};
        files.push(s);openTrim(s);
      }else{
        if(items.length+d.refs.length>3)throw Error('最多添加 3 张参考图');
        const imgs=await Promise.all(items.map(async img=>{
          if(!/^image\/(jpeg|png|webp)$/.test(img.type)||img.size>10e6)throw Error('请选择 10 MB 内的 JPG、PNG 或 WebP 图片');
          const bitmap=await createImageBitmap(img),canvas=document.createElement('canvas');
          const k=Math.min(1,960/Math.max(bitmap.width,bitmap.height));
          canvas.width=bitmap.width*k;canvas.height=bitmap.height*k;
          canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
          bitmap.close();return canvas.toDataURL('image/jpeg',.82);
        }));
        dismiss();if(!isHome())checkpoint();d.refs.push(...imgs);if(view==='workflow'&&d.workflow&&d.shots.length)d.workflow.dirty=true;
        if(d.stage==='source'){d.stage='route';say('参考图已放到画布。','','ref-0');}
        render();
      }
    }catch(err){note(err.message);}
  });
  let drag=null;
  shadow.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('button'))return;
    const timeline=e.target.closest('[data-trim]');
    const space=e.target.closest('.space');
    if(!space&&!timeline)return;
    const node=e.target.closest('.node');
    const c=!hand&&cards.find(x=>x.id===node?.dataset.id);
    drag={x:e.clientX,y:e.clientY,origin:c?{x:c.x,y:c.y}:{...transform},c,timeline,node,edge:e.target.dataset.edge,
      clip:trim,target:timeline||space,pid:e.pointerId,moved:false};
    if(timeline)stop();
    drag.target.setPointerCapture(e.pointerId);
  });
  shadow.addEventListener('pointermove',e=>{
    if(!drag||drag.pid!==e.pointerId)return;
    const q=drag,dx=e.clientX-q.x,dy=e.clientY-q.y;
    if(!q.moved&&Math.abs(dx)+Math.abs(dy)<4)return;
    q.moved=true;
    if(q.timeline){
      const dt=dx*pending.source.duration/q.timeline.clientWidth,r=q.clip;
      const start=q.edge==='a'?cap(r.start+dt,Math.max(r.end-60,0),r.end-3):q.edge==='b'?r.start:r.start+dt;
      const len=q.edge==='b'?cap(r.duration+dt,3,Math.min(60,pending.source.duration-r.start)):q.edge==='a'?r.end-start:r.duration;
      trim=creationRange(pending,start,len);refreshTrim();return;
    }
    if(q.c){
      q.c.x=q.origin.x+dx/transform.z;q.c.y=q.origin.y+dy/transform.z;
      q.node.style.left=q.c.x+'px';q.node.style.top=q.c.y+'px';$('.lines').innerHTML=wires();
    }else{transform.x=q.origin.x+dx;transform.y=q.origin.y+dy;placeCards();}
  });
  function drop(e){
    if(!drag||drag.pid!==e.pointerId)return;
    const q=drag;drag=null;
    if(q.timeline){
      if(!q.moved&&!q.edge){const r=q.timeline.getBoundingClientRect();trim=creationRange(pending,(e.clientX-r.left)*pending.source.duration/r.width-trim.duration/2,trim.duration);refreshTrim();}
      return;
    }
    if(q.c&&q.moved){d.coords[(small()?'m-':'')+q.c.id]={x:q.c.x,y:q.c.y};remember();}
    if(q.c||!q.moved)select(q.node?.dataset.id||'');
  }
  shadow.addEventListener('pointerup',drop);shadow.addEventListener('pointercancel',drop);
  shadow.addEventListener('dblclick',e=>{
    if(!e.target.closest('.space')||e.target.closest('button'))return;
    if(sel)editCard(sel);else $('[data-act="note"]').click();
  });
  shadow.addEventListener('wheel',e=>{
    const area=e.target.closest('.space');if(!area)return;
    e.preventDefault();const r=area.getBoundingClientRect();
    scale(Math.exp(-e.deltaY*.0018),e.clientX-r.left,e.clientY-r.top);
  },{passive:false});
  modal.oncancel=e=>{e.preventDefault();dismiss();};
  wrap.oncancel=e=>{if(standalone){e.preventDefault();if(!isHome())start(song,d.range,d.ratio);}};
  wrap.onclose=()=>{flow.cancel();stop();if(modal.open)dismiss();};
  window.matchMedia('(max-width:790px)').addEventListener('change',()=>{
    hand=small();
    if(wrap.open&&d&&!isHome())render();
  });
  window.addEventListener('resize',()=>{cancelAnimationFrame(scheduled);scheduled=requestAnimationFrame(()=>fitCards());});
  window.addEventListener('pagehide',e=>{if(!e.persisted){flow.release();ephemeral.forEach(u=>URL.revokeObjectURL(u));}});
  return {open(){
    const current=state();origin=current.session;
    if(!wrap.open)wrap.showModal();
    view='workflow';start(origin,current.selection,current.ratio,true);
  }};
}
