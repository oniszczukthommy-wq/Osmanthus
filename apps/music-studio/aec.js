// AEC landing composer. Bind to the existing workbench and audio controls.
(() => {
'use strict'
const host=document.getElementById('os-mix-28')
if(!host)return
const hero=host.querySelector('.rs-hero'), root=document.createElement('section')
root.id='aec'
const $=s=>root.querySelector(s), $$=s=>Array.from(root.querySelectorAll(s))
const find=s=>host.querySelector(s)
const input=find('#rs-suno-idea')
const icon=(n,s=18,c='')=>`<i data-lucide="${n}" width="${s}" height="${s}" class="${c}"></i>`
const mark=(size=32)=>`<svg width="${size}" height="${size}" viewBox="0 0 40 40" fill="currentColor" class="mark" aria-hidden="true"><g transform="translate(5,0) skewX(-14)"><rect x="1" y="15" width="6.5" height="15" rx="3.25"/><rect x="10.8" y="6" width="6.5" height="31" rx="3.25"/><rect x="20.6" y="3" width="6.5" height="27" rx="3.25"/><rect x="30.4" y="9" width="6.5" height="14" rx="3.25"/></g></svg>`
// Preserve the original nine choices for existing drafts. Only catalogued
// recordings have a play control. A selected genre is independent of audition.
const genres=[
 ['华语流行','chinese-pop'],['说唱'],['放克'],['独立民谣'],['流行摇滚','pop-rock'],
 ['电子','electronic-dance'],['公路民谣'],['R&B','chinese-rnb'],['爵士','jazz-lounge'],
 ['温柔抒情','heartfelt-ballad'],['城市民谣','urban-folk'],['都市夜行','city-pop'],
 ['Lo-fi','lofi'],['梦境流行','dream-pop'],['独立流行','indie-pop'],['新中式','chinese-style'],
 ['电影叙事','cinematic'],['阳光原声','bright-acoustic'],['合成器','synth-pop'],['静谧钢琴','gentle-piano']
]
const styles=genres.map(g=>g[0])
let team
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const brand=()=>`<button class="brand" data-act="home">${mark(32)}<b>桂花音乐</b></button>`
const btn=(name,ic,action,cls='',s=17)=>`<button type="button" class="uiBtn ${cls}" data-act="${action}">${ic?icon(ic,s):''}${name}</button>`
const ball=(name,action,ic,s=18,cls='')=>`<button type="button" class="uiBall ${cls}" title="${name}" aria-label="${name}" data-act="${action}">${ic==='play'?`<span data-playing data-size="${s}"></span>`:icon(ic,s)}</button>`
const coverIndex=id=>({10:3,11:2,14:1})[id]??id
const art=(id,cls='',html='')=>coverIndex(id)>=9?`<div class="uiArt sleeveArt ${cls}" style="background-image:url('/assets/style-covers/${genres[id][1]}.webp')">${html}</div>`:`<div class="uiArt ${id===0?"firstCover":""} ${cls}" style="--sx:${[.35,50,99.65][coverIndex(id)%3]}%;--sy:${[.35,50,99.65][Math.floor(coverIndex(id)/3)]}%">${html}</div>`
const avatar=()=>`<button data-act="profile" aria-label="创作偏好" title="创作偏好">${art(4,'uiAvatar')}</button>`
let aStyle=styles[0],aVoice='女声',advanced=false,tempo=0,tones=new Set()
const arrangement=['电钢琴','木吉他','合成器','鼓组','弦乐','贝斯']
const order=[7,8,10,11,0,4,14,5,6,16,15,18,12,19,3,9,13,1,2,17]
const wrap=n=>(n+order.length)%order.length
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const homeScroll=()=>find('[data-studio-home]')
const library=()=>find('[data-style-library]')
const scrollToMaker=()=>homeScroll().scrollTo({top:0,behavior:reduced.matches?'instant':'smooth'})
let dragging=false,armedAudio=null
function render(){
 const opt=(ic,k,label)=>btn(`<span data-${k}>${label}</span>${icon('chevron-down',14)}`,ic,k,'senderOption',16)
 root.innerHTML=`<div class="stageArt" aria-hidden="true"></div>
 <header class="navWrap shell">
  ${brand()}
  <nav class="navMenu"><button aria-current="page" data-act="home">创作首页</button><button data-act="library">我的作品</button><button data-act="ideas">灵感曲库</button><button data-act="drafts">我的草稿</button><button data-act="staff">音频转谱</button></nav>
  <div class="topActions uiRow">${ball('搜索作品','search','search',20)}${ball('工作台','help','layout-grid',20,'helpBtn')}<i></i>${btn('写新歌','plus','new','newSong',18)}${avatar()}${ball('导航菜单','menu','menu',22,'hamburger')}</div>
 </header>
 <div class="shell maker">
 <section class="musicStage">
  <h1>今天想写<br>什么歌？</h1>
  <div class="rack" role="group" aria-label="左右滑动选择曲风，点中间唱片试听">
   ${ball('上一种曲风','prevStyle','chevron-left',21,'navPrev')}
   <div class="sleeves">${order.map(id=>`<button class="sleeve" data-disc="${id}" aria-label="${styles[id]}">
     <div class="jacket"><div class="vinyl"><i></i></div>${art(id)}${genres[id][1]?`<span class="sleeveListen">${icon("play",16)}${icon("pause",16)}</span>`:""}</div>
     <span class="caption">${styles[id]}</span>
    </button>`).join('')}</div>
   ${ball('下一种曲风','nextStyle','chevron-right',21,'navNext')}
  </div>
 </section>
 <section class="composer">
  <div class="lineTop uiMeta">
   <div class="modeSwitch uiRow"><button data-act="simple" aria-pressed="true">灵感写歌</button><button data-act="advanced" aria-pressed="false">自定义</button></div>
   <div class="utils uiRow">${btn('换个灵感','dices','random','',16)}<i></i>${btn('存草稿','bookmark','save','',16)}</div>
  </div>
  <div class="inputBox">
   <label for="rs-suno-idea" class="advOnly">歌曲描述</label>
   <div id="idea"></div>
   <div class="promptFoot"><small id="idea-count"></small>${ball('清空描述','clearIdea','x',14)}</div>
   <div class="advOnly lyricsPanel">
    <div class="uiMeta"><label for="lines">歌词</label><div class="uiRow">${btn('歌词搭档','sparkles','coLyrics','',15)}${ball('展开歌词编辑器','lyrics','maximize-2',16)}</div></div>
    <textarea id="lines" maxlength="5000" data-lyric placeholder="写下歌词…" spellcheck="false"></textarea>

   </div>
   <div class="advOnly arrangements">
    <div class="uiMeta"><label>编曲偏好</label><div class="uiRow">${btn('试编曲','audio-lines','coProduce','',15)}${btn('<span class="bpmValue">自动速度</span>'+icon('chevron-down',14),'gauge','speed','',16)}</div></div>
    <div class="toneBtns">${arrangement.map((n,i)=>`<button data-layer="${i}" aria-pressed="false">${n}</button>`).join('')}</div>
   </div>
   <div class="entryActions uiMeta">
     <div class="uiRow settings">${opt('disc-3','style',aStyle)+opt('mic-vocal','voice',aVoice)+btn('<span class="refLabel">参考音频</span>','audio-lines','ref','',16)+btn('<span class="addText">加歌词</span>','pen-line','lyrics','lyricLink',16)}</div>
     ${btn('生成歌曲','audio-lines','make','solid generate',20)}
   </div>
  </div>
 </section>
 <section class="friends" aria-label="创作搭档"></section>
 </div>
 <dialog aria-labelledby="aec-caption" id="aec-popup"></dialog>
 <div id="aec-note" role="status"></div><div class="os-announcement" id="rack-announcement" aria-live="polite"></div>`
 hero.before(root)
 window.OsmanthusMusic?.mount($('.utils'))
 $('[data-act=random]').title='换个灵感'
 $('[data-act=save]').title='存草稿'
 $('#idea').replaceWith(input)
 const tools=document.createElement('div')
 tools.className='aec-quick'
 const keyButton=find('[data-rs="idea"]')
 keyButton.append('智能灵感')
 const studioLink=find('.rs-inputtools [data-studio-nav=create]')
 studioLink.append('创作工作区')
 tools.append(find('.os-ideas'),keyButton,find('.rs-inputtools .gh-launch'),studioLink)
 hero.prepend(tools)
 const mv=document.createElement('button')
 mv.type='button'
 mv.title='MV 工作台'
 mv.innerHTML=icon('film')+'<span>MV 工作台</span>'
 mv.onclick=()=>location.assign('/mv/')
 find('.studio-sidebar-nav').append(mv)
 const back=document.createElement('button')
 back.type='button'
 back.className='aec-back'
 back.innerHTML=icon('arrow-up',16)+'返回创作'
 back.onclick=()=>{scrollToMaker();input.focus({preventScroll:true})}
 const addBack=()=>{const heading=find('.os-shelf-actions');if(heading&&!back.isConnected){heading.append(back);icons()}}
 host.addEventListener('osmanthus:styles',()=>queueMicrotask(addBack))
 queueMicrotask(addBack)
 const old=find('.rs-hero .os-sleeve')
 old.hidden=true
 const refreshNav=()=>{
   const home=host.classList.contains('is-home')
   if(!home&&box.open)close(true)
   if(!home&&lastHome)team?.hide()
   if(home&&!lastHome)find('[data-studio-home]').scrollTo({top:0})
   lastHome=home
 }
 let lastHome=true
 new MutationObserver(refreshNav).observe(host,{attributes:true,attributeFilter:['class']})
 wireSleeves()
}
function syncDeck(){
 const s=order.indexOf(styles.indexOf(aStyle))
 for(const node of $$('.sleeve')){
   const i=+node.dataset.disc,offset=wrap(order.indexOf(i)-s+10)-10,d=Math.min(4,Math.abs(offset))
   node.dataset.pos=offset;node.tabIndex=d===0?0:-1
   node.setAttribute('aria-pressed',d===0?'true':'false')
   const playing=genres[i][1]&&genres[i][1]===armedAudio
   node.classList.toggle('samplePlaying',!!playing)
   node.title=d?'选择'+styles[i]:genres[i][1]?(playing?'暂停':'试听')+styles[i]:'选择其他曲风'
   node.setAttribute('aria-label',node.title)
   node.style.zIndex=String(6-d)
   node.style.setProperty('--x',(Math.sign(offset)*[0,.855,1.57,2.16,2.5][d]*100)+'%')
   node.style.setProperty('--y',[0,7.5,14,22,25][d]+'%')
   node.style.setProperty('--s',[1,.864,.76,.63,.5][d])
   node.style.setProperty('--r',(Math.sign(offset)*[0,8,14,19,23][d])+'deg')
   node.style.setProperty('--ry',(-offset*8)+'deg')
   node.style.setProperty('--shift',d===0?'-13%':'0%')
   node.inert=d===4
 }
}
function selectDisc(i){
 if(!genres[i]||i===styles.indexOf(aStyle))return
 aStyle=styles[i];persist()
 $('[data-style]').textContent=aStyle
 syncAudition()
 team?.sync()
 $('#rack-announcement').textContent='已选 '+aStyle
 syncDeck()
}
function slide(dir){selectDisc(order[wrap(order.indexOf(styles.indexOf(aStyle))+dir)])}
function preview(i){
 const sample=genres[i][1]
 if(!sample)return act('style')
 if(!library()?.previewStyle?.(sample))notify('样曲暂未就绪')
}
function wireSleeves(){
 const deck=$('.sleeves')
 let down=null,step=0,lockUntil=0,wheel=0
 function release(e){
   if(!down||down.id!==e.pointerId)return
   if(e.type==='pointerup'&&dragging&&Math.abs(e.clientX-down.x)>step*.35)slide(e.clientX<down.x?1:-1)
   down=null
   deck.classList.remove('scrubbing')
   deck.style.removeProperty('--drag')
 }
 deck.onpointerdown=e=>{
   if(e.button!==0||!e.isPrimary)return
   step=Math.max(36,deck.clientWidth*.145)
   down={x:e.clientX,y:e.clientY,id:e.pointerId};dragging=false
 }
 deck.onpointermove=e=>{
   if(!down||down.id!==e.pointerId)return
   let dx=e.clientX-down.x
   if(!dragging){
     if(Math.abs(dx)<7||Math.abs(dx)<Math.abs(e.clientY-down.y))return
     dragging=true
     deck.setPointerCapture(e.pointerId)
     deck.classList.add('scrubbing')
   }
   while(Math.abs(dx)>=step){
     const dir=Math.sign(dx)
     slide(-dir);down.x+=dir*step;dx-=dir*step
   }
   if(!reduced.matches)deck.style.setProperty('--drag',(dx*.66)+'px')
 }
 deck.onpointerleave=e=>{if(!deck.hasPointerCapture(e.pointerId))release(e)}
 deck.onpointerup=deck.onpointercancel=deck.onlostpointercapture=release
 deck.onclick=e=>{
   if(dragging&&e.detail){dragging=false;return}
   const button=e.target.closest('[data-disc]');if(!button)return
   const id=+button.dataset.disc
   if(styles[id]===aStyle)preview(id)
   else selectDisc(id)
 }
 deck.addEventListener('wheel',e=>{
   if(e.ctrlKey||Math.abs(e.deltaX)<=Math.abs(e.deltaY))return
   e.preventDefault()
   if(e.timeStamp<lockUntil)return
   if(Math.sign(wheel)!==Math.sign(e.deltaX))wheel=0
   wheel+=e.deltaX
   if(Math.abs(wheel)>32){slide(Math.sign(wheel));lockUntil=e.timeStamp+310;wheel=0}
 },{passive:false})
 deck.onkeydown=e=>{
   if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
   e.preventDefault()
   if(e.key==='Home'||e.key==='End')selectDisc(e.key==='Home'?0:order.at(-1))
   else slide(e.key==='ArrowRight'?1:-1)
   deck.querySelector('[data-pos="0"]').focus({preventScroll:true})
 }

 const layers=$('.toneBtns')
 layers.onclick=e=>{const b=e.target.closest('[data-layer]');if(!b)return
  const label=arrangement[+b.dataset.layer]
  if(tones.has(label))tones.delete(label);else tones.add(label)
  team?.sync()
  b.setAttribute('aria-pressed',tones.has(label))
 }
}

render()
const box=$('#aec-popup'), lines=$('#lines')
const voices=['女声','男声','男女对唱','自动','纯音乐']
const studio=()=>window.osmanthusStudio
const icons=()=>window.lucide?.createIcons({attrs:{'stroke-width':1.8}})
const reference=()=>find('.reference-track')
const ali=()=>window.OsmanthusMusic?.fields().provider==='bailian'
const attached=()=>!!reference()?.querySelector('[data-remove]:not([hidden])')
let dismissTimer,returnReference=null,lastChoice=0,backup=null
const notify=(text,undo)=>{
 const n=$('#aec-note')
 clearTimeout(dismissTimer)
 n.textContent=text
 if(undo){
   const b=document.createElement('button')
   b.textContent='撤销';b.onclick=()=>{n.textContent='';undo()};n.append(b)
 }
 dismissTimer=setTimeout(()=>n.textContent='',undo?6000:3000)
}
const dispatch=field=>field.dispatchEvent(new Event('input',{bubbles:true}))
const key='osmanthus:composer:v1', listKey='osmanthus:songbook:v1'
const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}}
const write=(key,v)=>{try{localStorage.setItem(key,JSON.stringify(v));return true}catch{notify('浏览器未能保存，请先复制歌词。');return false}}
let lastSaved=''
function updateCount(){
 team?.sync()
 if($('#aec-note button'))$('#aec-note').textContent=''
 const count=$('#idea-count')
 count.textContent=input.value.length>1800?input.value.length+' / '+input.maxLength:''
 count.classList.toggle('nearLimit',input.value.length>1800)
 $('.promptFoot').hidden=!input.value
 updateSaved()
}
function updateSaved(){
 const saved=lastSaved&&JSON.stringify(capture())===lastSaved
 const button=$('[data-act=save]')
 button.classList.toggle('stored',!!saved)
 button.lastChild.textContent=saved?'已保存':'存草稿'
 button.title='存到我的草稿  ⌘ / Ctrl + S'
}
function setIdea(text){
 const old=input.value
 input.value=text;dispatch(input)
 input.focus({preventScroll:true})
 if(old!==text)notify('',()=>{
   if(input.value!==text)return
   input.value=old;dispatch(input);input.focus({preventScroll:true})
 })
}
const selection=()=>({style:aStyle,voice:aVoice,advanced,tempo,tones:[...tones],lines:lines.value})
const snapshot=()=>({...selection(),music:window.OsmanthusMusic?.fields(),sheet:team?.sheet()})
const capture=()=>({...snapshot(),idea:input.value})
function persist(){write(key,snapshot());updateSaved()}
function restore(d,replaceText=false){
 team?.restore(d.sheet)
 aStyle=styles.includes(d.style)?d.style:styles[0]
 aVoice=voices.includes(d.voice)?d.voice:voices[0]
 advanced=!!d.advanced
 tempo=Number.isInteger(d.tempo)&&d.tempo>=50&&d.tempo<=200?d.tempo:0
 tones=new Set(arrangement.filter(n=>Array.isArray(d.tones)&&d.tones.includes(n)))
 lines.value=typeof d.lines==='string'?d.lines.slice(0,5000):''
 if(replaceText){
   input.value=String(d.idea||'').slice(0,input.maxLength)
   dispatch(input)
   reference()?.querySelector('[data-remove]')?.click()
   persist()
 }
 if(d.music)window.OsmanthusMusic?.restore(d.music)
 refresh()
}
function refresh(){
 const instrumental=aVoice==='纯音乐'
 root.classList.toggle('advanced',advanced)
 root.classList.toggle('instrument',instrumental)
 $('[data-act=advanced]').setAttribute('aria-pressed',advanced)
 $('[data-act=simple]').setAttribute('aria-pressed',!advanced)
 $('[data-style]').textContent=aStyle
 $('[data-voice]').textContent=aVoice
 const refCount=Number(reference()?.dataset.count||0)
 $('.refLabel').textContent=refCount>1?'参考 ×'+refCount:refCount?'参考曲':'参考音频'
 $('[data-act=ref]').classList.toggle('attached',attached())
 $('[data-act=ref]').disabled=instrumental&&!ali()&&!attached()
 $('[data-act=ref]').title=instrumental&&!ali()?'音潮参考曲仅支持人声歌曲':'选取或试听本地音频'
 $('.addText').textContent=lines.value.trim()?'歌词':'加歌词'
 $('.lyricLink').classList.toggle('attached',!!lines.value.trim())
 $('.bpmValue').textContent=tempo?tempo+' BPM':'自动速度'
 $$('.toneBtns button').forEach(b=>b.setAttribute('aria-pressed',tones.has(b.textContent)))
 syncAudition()
 const create=$('.generate')
 const recovery=find('#studio-home-pending-creation:not([hidden])')
 const busy=!recovery&&find('[data-rs="create"]').disabled
 create.disabled=busy
 create.setAttribute('aria-busy',busy)
 create.lastChild.textContent=recovery?'检查上次任务':busy?'处理中…':instrumental?'生成纯音乐':'生成歌曲'
 create.title=recovery?'查看上次未完成的创作请求':instrumental||(ali()&&!lines.value.trim())?'生成前会再次确认':'核对歌词'
 syncDeck()
 team?.sync()
}
let anchor=null,escapeLyrics=false
// Store the return action rather than a detached DOM node. Rebuild on back
// so draft dates and the current model stay accurate.
const parents=[]
function backToParent(){
 const prior=parents.pop()
 if(!prior)return false
 prior.open()
 box.querySelector('[data-act="'+prior.action+'"]')?.focus({preventScroll:true})
 return true
}
function close(force=false){
 if(!force&&box.open&&parents.length&&backToParent())return
 parents.length=0
 if(!force&&box.open&&$('#editLyrics')&&$('#editLyrics').value!==lines.value){
   if(escapeLyrics){box.querySelector('.aec-foot [data-resume]')?.click();return}
   if(!escapeLyrics){
     escapeLyrics=true
     $('#aec-caption').textContent='保留这次修改吗？'
     const cancel=box.querySelector('.aec-foot [data-act=close]')
     cancel.textContent='放弃修改'
     cancel.dataset.act='discard'
     cancel.classList.add('discard')
     const resume=document.createElement('button')
     resume.className='uiBtn';resume.dataset.resume='';resume.textContent='继续编辑'
     resume.onclick=()=>{resume.remove();escapeLyrics=false;cancel.textContent='取消';cancel.dataset.act='close';cancel.classList.remove('discard');$('#aec-caption').textContent='编辑歌词';$('#editLyrics').focus()}
     cancel.after(resume);resume.focus()
   }
   return
 }
 if(returnReference){
   const section=reference()
   section.querySelectorAll('audio').forEach(audio=>audio.pause())
   returnReference.replaceWith(section)
   returnReference=null
 }
 if(box.open)box.close()
 if(anchor)anchor.setAttribute('aria-expanded','false')
 box.replaceChildren()
 anchor=null;escapeLyrics=false
 refresh()
}
function position(){
 if(!box.open)return
 const narrow=matchMedia('(max-width:700px)').matches
 box.classList.toggle('pinned',!!anchor&&!narrow)
 box.style.removeProperty('left');box.style.removeProperty('top')
 if(narrow||!anchor)return
 const r=anchor.getBoundingClientRect(),w=box.offsetWidth,h=box.offsetHeight
 const below=innerHeight-r.bottom>h+18
 const y=below?r.bottom+11:r.top-h-11
 box.style.left=Math.max(12,Math.min(innerWidth-w-12,r.left+r.width*.5-w*.5<12?r.left:r.left+r.width*.5-w*.5))+'px'
 box.style.top=Math.max(12,Math.min(innerHeight-h-12,y))+'px'
}
window.addEventListener('resize',position)
function show(title,body,actions='',kind='',origin=null){
 if(anchor)anchor.setAttribute('aria-expanded','false')
 anchor=origin
 if(anchor)anchor.setAttribute('aria-expanded','true')
 box.dataset.kind=kind
 const previous=parents.at(-1)
 box.innerHTML=`<header>${previous?ball('返回'+previous.title,'back','arrow-left',19):''}<h2 id="aec-caption">${title}</h2>${ball('关闭','dismiss','x',19)}</header><div class="aec-body">${body}</div>${actions?`<div class="aec-foot">${actions}</div>`:''}`
 if(!box.open)box.showModal()
 icons()
 position()
 box.scrollTop=0
 box.querySelector('[aria-pressed=true],.tool-grid button,.aec-foot [data-act=close]')?.focus({preventScroll:true})
}
box.oncancel=e=>{e.preventDefault();close()}
box.onclick=e=>{if(e.target===box){const r=box.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()}}
const primary=(t,a)=>btn(t,({store:'bookmark',saveSwitch:'save',append:'list-plus',instrumental:'audio-lines'})[a]||'check',a,'primary')
function voiceMenu(){
 show('人声',`<div class="voice-options">${voices.map((name,i)=>`<button data-act="sing-${i}" aria-pressed="${name===aVoice}">
 <span class="voice-icon">${icon(['mic-vocal','mic','users-round','wand-sparkles','piano'][i],18)}</span>
 <span>${name}</span>${name===aVoice?icon('check',17):''}</button>`).join('')}</div>`,'','voices',$('[data-act=voice]'))
}
function styleMenu(){
 const rows=order.filter(i=>genres[i][1])
 show('选择曲风',`<div class="cover-choices">${rows.map(i=>`<button data-act="pick-${i}" aria-pressed="${aStyle===styles[i]}">${art(i)}<span>${styles[i]}</span></button>`).join('')}</div>
 <div class="otherStyles">${order.filter(i=>!genres[i][1]).map(i=>`<button data-act="pick-${i}" aria-pressed="${aStyle===styles[i]}">${icon('disc-3',16)}${styles[i]}</button>`).join('')}</div>`,btn('灵感曲库','headphones','ideas'),'styles',$('[data-act=style]'))
}
function speedMenu(){
 show('歌曲速度',`<div class="tempoBar">${ball('减一拍','slower','minus')}<div><input type="number" id="bpmNumber" min="50" max="200" aria-label="输入速度" value="${tempo||96}"> BPM</div>${ball('加一拍','faster','plus')}</div>
 <input id="tempo" min="50" max="200" type="range" value="${tempo||96}" aria-label="每分钟拍数">
 <div class="tempoMarks"><span>50</span><span>125</span><span>200</span></div>
 <div class="tempoChoices">${[72,96,120,140].map(n=>`<button data-act="bpm-${n}">${n}</button>`).join('')}</div>
 <button type="button" class="tapTempo">${icon('audio-lines')}<span>点按测拍</span></button>
 `,btn('自动速度','','auto')+primary('采用速度','set'),'tempo',$('[data-act=speed]'))
 const range=$('#tempo'),number=$('#bpmNumber')
 let taps=[]
 const update=(n,tapping=false)=>{
   if(!tapping){taps=[];$('.tapTempo span').textContent='点按测拍'}
   range.value=String(Math.round(n))
   number.value=range.value
   range.style.setProperty('--fill',(Number(range.value)-50)/1.5+'%')
   $$('.tempoChoices button').forEach(b=>b.setAttribute('aria-pressed',b.textContent===range.value))
 }
 update(range.value)
 number.onchange=()=>update(+number.value||+range.value)
 number.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();number.blur();act('set')}}
 range.oninput=()=>update(+range.value)
 $('.tempoBar').onclick=e=>{
   const button=e.target.closest('button')
   if(button)update(+range.value+(button.dataset.act==='faster'?1:-1))
 }
 $('.tempoChoices').onclick=e=>{if(e.target.closest('button'))update(+e.target.textContent)}
 $('.tapTempo').onclick=()=>{
   const now=performance.now(),delta=now-taps.at(-1)
   if(delta<220)return
   if(delta>1450)taps=[]
   taps.push(now)
   if(taps.length>7)taps.shift()
   if(taps.length>1)update(60000*(taps.length-1)/(now-taps[0]),true)
   $('.tapTempo span').textContent=taps.length<2?'再点一下':'继续跟拍'
 }
}
function lyricsEditor(){
 show('编辑歌词',`<div class="song-parts">${['主歌','副歌','桥段','尾声'].map(t=>`<button type="button">${icon('plus',14)}${t}</button>`).join('')}</div>
 <textarea id="editLyrics" maxlength="5000" placeholder="写下歌词…" aria-label="编辑歌词"></textarea><small id="lineCount"></small>`,btn('取消','','close')+primary('采用歌词','accept'),'lyrics')
 const field=$('#editLyrics')
 field.value=lines.value
 field.oninput=()=>{$('#lineCount').textContent=field.value.length>4500?field.value.length+' / 5000':''}
 field.oninput()
 $('.song-parts').onclick=e=>{
  const b=e.target.closest('button')
  if(!b)return
  const pos=field.selectionStart
  const add=(pos>0&&field.value[pos-1]!=='\n'?'\n':'')+'['+b.textContent+']\n'
  if(field.value.length+add.length>5000){$('#lineCount').textContent='已达字数上限';return}
  field.focus()
  field.setRangeText(add,pos,pos,'end')
  field.oninput()
 }
 field.focus()
}
function openReference(warning=''){
 const section=reference()
 if(box.open&&!returnReference)close()
 if(!section){notify('工作台正在加载');return}
 if(returnReference)return
 show('参考音频',`<button class="refDrop">${icon('file-audio-2',36)}<b>添加参考音频</b><small>${ali()?'MP3 / WAV　10–600 秒　最多 3 段':'MP3 / WAV　最大 10 MB'}</small></button>
 <div id="refMount"></div><p class="refHint" role="alert">${warning}</p>`,primary('完成','close'),'reference')
 returnReference=document.createComment('reference track')
 section.before(returnReference)
 $('#refMount').append(section)
 const drop=$('.refDrop')
 drop.onclick=()=>section.querySelector('[data-pick]').click()
 const active=()=>{drop.hidden=attached();box.classList.toggle('hasRef',attached())}
 active()
 box.querySelector('.aec-body').addEventListener('click',()=>queueMicrotask(active))
 box.querySelector('.aec-body').addEventListener('change',()=>{
  active()
  $('.refHint').textContent=''
 })
 ;(attached()?section.querySelector('[data-pick]:not([hidden]), [data-remove]'):drop).focus()
}
function dropAudio(e){
 const file=e.dataTransfer.files[0]
 if(!file)return
 if(aVoice==='纯音乐'&&!ali()){notify('仅人声歌曲支持参考音频，请先选择人声。');return}
 if(!returnReference)openReference()
 if(!returnReference)return
 const section=reference()
 const alert=$('.refHint')
 if(!ali()&&(e.dataTransfer.files.length!==1||!/\.(mp3|wav)$/i.test(file.name)||file.size>10*1024*1024||!file.size||file.name.length>240)){
   alert.textContent='请拖入单个 MP3 或 WAV，最大 10 MB。';return
 }
 const dt=new DataTransfer()
 for(const item of e.dataTransfer.files)dt.items.add(item)
 const field=section.querySelector('[type=file]')
 field.files=dt.files
 field.dispatchEvent(new Event('change',{bubbles:true}))
}
for(const zone of [$('.inputBox'),box]){
 const accepts=e=>e.dataTransfer?.types.includes('Files')&&(zone!==box||!!returnReference)
 zone.addEventListener('dragover',e=>{if(accepts(e)){e.preventDefault();zone.classList.add('fileOver')}})
 zone.addEventListener('dragleave',e=>{if(!zone.contains(e.relatedTarget))zone.classList.remove('fileOver')})
 zone.addEventListener('drop',e=>{zone.classList.remove('fileOver');if(accepts(e)){e.preventDefault();dropAudio(e)}})
}

function drafts(){
 const list=read(listKey,[])
 return Array.isArray(list)?list.filter(row=>row&&typeof row.idea==='string'&&typeof row.date==='number'): []
}
function save(){
 if(!input.value.trim()&&!lines.value.trim()){input.focus();notify('先写一点想法或歌词。');return false}
 const item={...capture(),date:Date.now()}
 const rest=drafts().filter(d=>JSON.stringify({...d,date:0})!==JSON.stringify({...item,date:0}))
 if(!write(listKey,[item,...rest]))return false
 lastSaved=JSON.stringify(capture());updateSaved()
 if(attached())notify('草稿不含参考音频')
 return true
}
let removed=null
function songbook(){
 const list=drafts()
 show('我的草稿',`${removed?btn('撤销删除','undo-2','undo'):''}
 ${list.map((d,i)=>`<div class="aec-item">${art(Math.max(0,styles.indexOf(d.style)))}<button class="load" aria-label="恢复草稿 ${i+1} ${esc((d.idea||d.lines||'无标题').trim().slice(0,24))}" data-act="load-${i}"><b>${esc(d.idea||d.lines||'无标题')}</b><small>${esc(d.style)}　${esc(d.voice)}　${new Date(d.date).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</small></button>${ball('删除草稿','delete-'+i,'trash-2')}</div>`).join('')||'<div class="aec-empty"><i data-lucide="notebook-pen" aria-hidden="true"></i>还没有草稿</div>'}`,btn('返回创作','','dismiss')+primary('保存当前内容','store'),'drafts')
}
const examples=['夏夜散步，电钢琴和吉他，副歌像晚风。','最后一班地铁开走了，两个人沿着高架桥一路唱到天亮。','写给搬家前的房间，第一段只留一把吉他，副歌再进鼓。','沿海公路，带一点切分的贝斯，间奏里想听见海浪。']
let randomUndo=null
function setAvatar(id){
 const n=Number.isInteger(id)&&id>=0&&id<9?id:4
 $('[data-act=profile]').innerHTML=art(n,'uiAvatar')
 root.dataset.avatar=n
}
function profile(){
 show('创作偏好',`<div class="aec-avatars" role="group" aria-label="选择头像">${Array.from({length:9},(_,i)=>`<button aria-label="封面 ${i+1}" aria-pressed="${+root.dataset.avatar===i}" data-act="avatar-${i}">${art(i)}</button>`).join('')}</div>
 `,btn('我的草稿','bookmark','drafts')+primary('完成','close'),'profile')
}
function toolsMenu(){
 const entries=[...host.querySelectorAll('.studio-sidebar-nav button:not([hidden])')].filter(b=>b.dataset.studioNav!=='home')
 const commands=entries.map((b,i)=>({id:'go-'+i,name:b.textContent.trim()||b.title,button:b}))
 const labels=['创作','制作','视听']
 const kit={
   '创作':['pen-line',0],'Studio':['sliders-horizontal',0],'作品库':['library',0],
   '场景曲库':['headphones',0],'MV 工作台':['clapperboard',2],'音轨分离':['split',1],
   '音频转谱':['file-music',1],'音乐可视化':['audio-lines',2],'视频配乐':['film',2],
   '分轨与音效':['audio-waveform',1],'修歌与短片':['scissors',2],'编曲与歌手':['mic-vocal',1]
 }
 const group=(c)=>kit[c.name]?.[1]??1
 const item=c=>`<button type="button" data-act="${c.id}">${icon(kit[c.name]?.[0]||'music-2',20)}<span>${esc(c.name)}</span></button>`
 show('工作台',`<div class="tool-grid">${labels.map((label,i)=>`<div class="tool-group" role="group" aria-label="${label}">${commands.filter(c=>group(c)===i).map(item).join('')}</div>`).join('')}</div>
  <div class="aec-shortcuts">${btn('我的草稿','bookmark','drafts')+btn('灵感曲库','disc-3','ideas')+btn('偏好','settings-2','profile')}</div>`,'','tools')
 for(const cmd of commands){
   const b=box.querySelector('[data-act="'+cmd.id+'"]')
   b.onclick=()=>{close(true);cmd.button.click()}
 }
}
function navigateOptions(event){
 if(!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(event.key)||event.altKey||event.ctrlKey||event.metaKey)return
 const group=event.target.closest('.tool-grid,.voice-options,.cover-choices,.otherStyles,.aec-avatars,.tempoChoices,.song-parts,.song-action-group,#studio-mv-path,.layerChoice,.editKinds')
 if(!group||!event.target.matches('button'))return
 const list=[...group.querySelectorAll('button:not([disabled])')].filter(item=>item.getClientRects().length)
 const index=list.indexOf(event.target)
 if(index<0)return
 const x=b=>b.getBoundingClientRect().left+b.offsetWidth/2
 const y=b=>b.getBoundingClientRect().top+b.offsetHeight/2
 const vertical=['ArrowDown','ArrowUp'].includes(event.key)
 const along=vertical?y:x,across=vertical?x:y
 const sign=['ArrowDown','ArrowRight'].includes(event.key)?1:-1
 const score=b=>Math.abs(across(b)-across(event.target))*3+Math.abs(along(b)-along(event.target))
 const next=event.key==='Home'?list[0]:event.key==='End'?list.at(-1):
   list.filter(b=>(along(b)-along(event.target))*sign>5).sort((a,b)=>score(a)-score(b))[0]
 if(next){event.preventDefault();next.focus()}
}
host.addEventListener('keydown',navigateOptions)
function start(){
 const instrumental=aVoice==='纯音乐'
 const lyrics=instrumental?'':lines.value.trim()
 const prompt=input.value.trim()
 if(prompt.length<3&&(!lyrics||prompt)){
   input.focus()
   notify(lyrics?'描述至少需要 3 个字，也可以清空描述直接用歌词。':instrumental?'请用至少 3 个字描述想听的音乐。':'请写至少 3 个字，或先加歌词。')
   return
 }
 if(!studio()){notify('正在连接工作台，请稍后重试。');return}
 if(attached()&&((instrumental&&!ali())||!reference().querySelector('[type=checkbox]').checked||reference().querySelector('.error'))){
   openReference(reference().querySelector('.error')?'':'请先授权使用参考音频');return
 }
 if(lyrics.length>3000&&attached()&&!ali()){notify('带参考曲时歌词最多 3000 字，请缩短歌词或移除音频。');return}
 if(instrumental&&!window.OsmanthusMusic){
   show('生成纯音乐',`<p>${esc(prompt)}</p><p>${esc([aStyle,...tones,tempo?tempo+' BPM':''].filter(Boolean).join(' · '))}</p><p>生成可能消耗额度。${lines.value.trim()?'本次不使用歌词。':''}</p>`,btn('返回编辑','','close')+primary('确认生成','instrumental'))
 }else submit()
}
function submit(){
 const instrumental=aVoice==='纯音乐'
 const lyrics=instrumental?'':lines.value.trim()
 const style=[aStyle,...tones,tempo?tempo+' BPM':''].filter(Boolean).join('，')
 persist()
 studio().startHome({prompt:input.value.trim()||'根据所填歌词创作歌曲',style,
     mode:lyrics?'advanced':'simple',instrumental,
     ...(instrumental||aVoice==='自动'?{}:{voice:aVoice}),...(lyrics?{lyrics}:{})})
}
function replace(song){
 if(input.value||lines.value||attached()||tones.size||tempo){
   if(song.date&&!attached()&&Object.entries(capture()).every(([k,v])=>JSON.stringify(song[k])===JSON.stringify(v))){close(true);input.focus();return}
   backup=song
   show(song.date?'打开草稿？':'开始写新歌？',`<p>${song.date?'打开草稿将替换当前内容。':'新歌会从空白描述开始。'}${attached()?'参考音频需要重新选择。':''}</p>`,btn('取消','','close')+btn(song.date?'直接切换':'直接新建','','replace','discard')+((input.value.trim()||lines.value.trim())?primary(song.date?'保存并切换':'保存并新建','saveSwitch'):''),'replace')
 }else{close();restore(song,true);input.focus()}
}
function act(action){
 const [cmd,value]=action.split('-')
 switch(cmd){
 case 'close':case 'back':close();break
 case 'dismiss':parents.length=0;close();break
 case 'simple':case 'advanced':advanced=cmd==='advanced';refresh();persist();if(advanced&&matchMedia('(max-width:700px)').matches) $('.composer').scrollIntoView({block:'start'});break
 case 'prevStyle':case 'nextStyle':slide(cmd==='nextStyle'?1:-1);break
 case 'style':styleMenu();break
 case 'pick':selectDisc(+value);close();break
 case 'voice':voiceMenu();break
 case 'sing':
   if(voices[+value]==='纯音乐'&&attached()&&!ali()){
     show('切换到纯音乐？','<p>切换后将移除参考音频，保留歌词。</p>',btn('取消','','close')+primary('移除音频并切换','detach'))
     break
   }
   aVoice=voices[+value];close();persist();break
 case 'detach':reference().querySelector('[data-remove]').click();aVoice='纯音乐';close();persist();break
 case 'ref':openReference();break
 case 'speed':speedMenu();break
 case 'auto':case 'set':tempo=cmd==='set'?Number($('#tempo').value):0;close();persist();break
 case 'lyrics':lyricsEditor();break
 case 'discard':close(true);break
 case 'accept':lines.value=$('#editLyrics').value;dispatch(lines);close(true);break
 case 'coLyrics':team.launch('director');break
 case 'coProduce':team.launch('producer');break
 case 'help':case 'menu':toolsMenu();break
 case 'profile':profile();break
 case 'avatar':setAvatar(+value);write('osmanthus:avatar:v1',+value);$$('.aec-avatars button').forEach((b,i)=>b.setAttribute('aria-pressed',i===+value));break
 case 'clearIdea':setIdea('');break
 case 'save':save();break
 case 'store':if(save()||(!input.value.trim()&&!lines.value.trim()))close(true);break
 case 'staff':window.OsmanthusStaff.open();break
 case 'drafts':removed=null;songbook();break
 case 'undo':if(removed&&write(listKey,[removed,...drafts()])){removed=null;songbook()}break
 case 'delete':{const data=drafts();removed=data.splice(+value,1)[0];if(write(listKey,data)){lastSaved='';updateSaved();songbook()}break}
 case 'load':{const d=drafts()[+value];if(d){
   if(input.value||lines.value||attached()||tones.size||tempo)parents.push({title:'我的草稿',open:songbook,action})
   replace(d)
 }else songbook();break}
 case 'new':replace({});break
 case 'saveSwitch':if((input.value||lines.value)&&!save())break
 // fall through
 case 'replace':close(true);restore(backup,true);input.focus();break
 case 'ideas':
   close(true)
   if(find('[data-style-library]'))find('[data-style-library]').scrollIntoView({block:'start'})
   else notify('曲库尚未就绪，请稍后重试。')
   break
 case 'home':find('[data-studio-home]').scrollTo({top:0});break
 case 'library':case 'search':find('.studio-sidebar-nav [data-studio-nav=library]').click();if(cmd==='search')find('[data-tl-search]').focus();break
 case 'random':
   if(input.value.trim()){
     randomUndo=input.value
     show('换个灵感',`<p>${esc(examples[lastChoice])}</p><p class="warning" role="alert"></p>`,btn('下一条','dices','another')+btn('替换','','swap')+primary('追加','append'))
   }else{setIdea(examples[lastChoice]);lastChoice=(lastChoice+1)%examples.length}
   break
 case 'another':lastChoice=(lastChoice+1)%examples.length;act('random');break
 case 'swap':case 'append':{
   const text=(cmd==='append'?randomUndo+'\n':'')+examples[lastChoice]
   if(text.length>input.maxLength){box.querySelector('p:last-child').textContent='内容超过 2000 字，请先精简。';break}
   lastChoice=(lastChoice+1)%examples.length;close();setIdea(text);break
 }
 case 'make':{const retry=find('#studio-home-pending-creation:not([hidden]) button');if(retry)retry.click();else start();break}
 case 'instrumental':close();submit();break
 }
}
root.addEventListener('click',e=>{
 const action=e.target.closest('[data-act]')?.dataset.act
 if(box.open&&box.contains(e.target)&&['profile','drafts'].includes(action)){
   if(box.dataset.kind==='tools')parents.push({title:'工作台',open:toolsMenu,action})
   else if(box.dataset.kind==='profile')parents.push({title:'创作偏好',open:profile,action})
 }
 if(action)act(action)
 if(e.target.closest('[data-layer]'))persist()
})
lines.addEventListener('input',()=>{refresh();persist()})
new MutationObserver(refresh).observe(find('[data-rs="create"]'),{attributes:true,attributeFilter:['disabled']})
const homeStatus=find('[data-rs-home-note]')
new MutationObserver(()=>{if(homeStatus.textContent&&homeStatus.dataset.error==='true')notify(homeStatus.textContent)}).observe(homeStatus,{childList:true})
function syncAudition(){
 const audition=find('.aec-audition')
 if(!audition)return
 const available=!!genres[styles.indexOf(aStyle)][1]
 const label=available?'试听'+aStyle:'灵感曲库'
 if(audition.title!==label){
   audition.title=label
   audition.querySelector('span').textContent=available?'试听曲风':'灵感曲库'
   find('.aec-track-name').textContent=aStyle
 }
}
function previewEmpty(){
 const selected=styles.indexOf(aStyle)
 if(genres[selected][1])preview(selected)
 else act('ideas')
}
const playerMount=new MutationObserver(()=>{
 const footer=find('#studio-player')
 if(!footer)return
 playerMount.disconnect()
 const audition=document.createElement('button')
 audition.type='button'
 audition.className='aec-audition'
 audition.innerHTML=icon('headphones')+'<span></span>'
 const currentStyle=document.createElement('strong')
 currentStyle.className='aec-track-name'
 footer.querySelector('.sp-now').append(currentStyle)
 audition.onclick=previewEmpty
 footer.append(audition)
 syncAudition()
 icons()
})
playerMount.observe(host,{childList:true})
host.addEventListener('osmanthus:choose-style',e=>{
 const id=genres.findIndex(g=>g[1]===e.detail.id)
 if(id<0)return
 e.preventDefault()
 library()?.stopPreview?.()
 selectDisc(id)
 scrollToMaker()
 input.focus({preventScroll:true})

})
host.addEventListener('osmanthus:preview-error',e=>notify(e.detail))
for(const event of ['play','pause','ended']){
 host.addEventListener(event,e=>{
   if(!e.target.matches('.style-library-audio'))return
   const key=e.target.closest('article')?.querySelector('[data-style-use]')?.dataset.styleUse
   if(event==='play'&&!e.target.paused)armedAudio=key
   else if(armedAudio===key)armedAudio=null
   syncDeck()
 },true)
}
input.addEventListener('input',()=>{team?.ideaChanged();updateCount()})
$('.modeSwitch').addEventListener('keydown',e=>{
 if(!['ArrowLeft','ArrowRight'].includes(e.key))return
 e.preventDefault()
 const next=advanced?'simple':'advanced'
 act(next);$('[data-act='+next+']').focus({preventScroll:true})
})
document.addEventListener('keydown',e=>{
 if(!host.classList.contains('is-home')||e.isComposing||e.defaultPrevented)return
 if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='s'){
   if(document.querySelector('dialog[open]')&&!$('#editLyrics'))return
   e.preventDefault()
   if($('#editLyrics'))act('accept')
   save()
 }
})
for(const name of ['voice','style','speed','lyrics','ref','drafts','profile','menu','help']){
 for(const button of $$('[data-act='+name+']'))button.setAttribute('aria-haspopup','dialog')
}
team=window.initAecEnsemble({
 root:$('.friends'), icons, icon, arrangement, persist, notify,
 state:()=>({...selection(),idea:input.value}),
 assistant:(role,anchor)=>window.OsmanthusBridge?.start(role,anchor),
 apply(patch){
   if(patch.lines!=null)lines.value=patch.lines
   if(patch.tempo!=null)tempo=patch.tempo
   if(patch.tones)tones=new Set(patch.tones)
   if(patch.advanced!=null)advanced=patch.advanced
   refresh();persist()
 },
 pauseMusic(){
   library()?.stopPreview?.()
   host.dispatchEvent(new Event('osmanthus:manual-playback'))
   if(window.osmanthusPlaybackState?.playing||window.osmanthusPlaybackState?.busy)studio()?.pausePlayback?.()
 }
})
setAvatar(read('osmanthus:avatar:v1',4))
window.addEventListener('osmanthus:music-model-change',()=>{refresh();persist()})
restore(read(key,{}))
updateCount()
window.addEventListener('load',updateCount,{once:true})
icons()
})()
