'use strict'
// The landing team edits the same composer. A review excerpt has a separate,
// immutable identity and must never be treated as the song being written.
window.initAecEnsemble = function({root, icon, icons, state, apply, persist, notify, assistant, arrangement, pauseMusic}) {
 const roles=['director','producer','critic','mv']
 const names=['创作总监','音乐制作人','作品评审','MV 导演']
 const tabs=['写词','编曲','听评','MV']
 const text=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const clock=s=>{
   const ms=Math.round(s*1000)
   const seconds=String(Math.floor(ms/1000)%60).padStart(2,'0')
   return Math.floor(ms/60000)+':'+seconds+(ms%1000?'.'+String(ms%1000).padStart(3,'0').replace(/0+$/,''):'')
 }
 const bars='<i class="sessionEQ" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></i>'
 const marks={accept:'check',setBand:'check',pass:'arrow-right',ask:'send',saveShots:'bookmark',toFilm:'clapperboard',
   revise:'audio-lines',sendEdit:'audio-lines',saveEdit:'bookmark',returnEdit:'arrow-left',refreshEdit:'refresh-cw',
   compareEdit:'headphones',toEditedFilm:'clapperboard',words:'arrow-left',template:'video',stay:'pen-line',
   arrangement:'sliders-horizontal',melody:'music-2',lyrics:'notebook-pen'}
 const button=(action,label,cls='',symbol=marks[action])=>`<button class="${cls}" type="button" data-team="${action}">${label}${symbol?icon(symbol,16):''}</button>`
 const control=(action,label,symbol)=>`<button type="button" class="roundKey" aria-label="${label}" title="${label}" data-team="${action}">${icon(symbol,17)}</button>`
 const query=s=>root.querySelector(s)
 const hooks=[
  ['把耳机分你一半','这座城就安静了一半'],
  ['每次末班车开走','我都多爱你一站'],
  ['你把夏天借给我','一借就是好多年'],
  ['有人在十七楼练琴','整条街都慢了半拍'],
  ['灯一盏一盏地亮','你一句一句地忘'],
  ['你在海的那一边','把日落又看了一遍']
 ]
 // Short local writing starters, never attributed to a model.
 const presets=[
  {name:'松弛律动',bpm:92,layers:[0,3,5],chords:['Fmaj7','Em7','Dm7','Cmaj7']},
  {name:'木吉他叙事',bpm:78,layers:[1,4],chords:['C','G','Am','F']},
  {name:'合成器律动',bpm:118,layers:[2,3,5],chords:['Am','F','C','G']},
  {name:'明亮流行',bpm:106,layers:[1,3,5],chords:['C','Am','F','G']}
 ]
 const hookText=()=>hooks[seed].join('\n')
 const lyricLines=s=>s.split('\n').map(t=>t.trim()).filter(t=>t&&!/^\[.*\]$/.test(t))
 const prefer=s=>/民谣|钢琴|抒情|原声|木吉他/.test(s)?1:/电子|合成器|舞曲/.test(s)?2:/摇滚|说唱|放克|电吉他/.test(s)?3:0
 let seed=0, syncKey='', preset=null, mode=0, previous='', last=null, sheet=null, handoff=null
 let stop=()=>{}, dirty=null, job=null, bandDraft=null, exampleChosen=false, watchTimer=null
 const revisions=new Map(), pendingShots=new Map()
 let lastEditor=null
 const keep=(map,key,value)=>{
   map.delete(key)
   map.set(key,value)
   if(map.size>48)map.delete(map.keys().next().value)
 }
 // A workbench review must stay on the current page, even when the homepage is hidden.
 const host=root.closest('#os-mix-28')
 const portal=document.createElement('div')
 portal.id='aec-session-host'
 host.append(portal)
 root.innerHTML=`<div class="lineTop uiMeta"><h2>创作搭档</h2>
  <div class="crewTabs" role="group" aria-label="搭档分工">${roles.map((role,i)=>`<button type="button" class="crewTab" data-slot="${i}" aria-label="${names[i]}" aria-pressed="${!i}">${tabs[i]}</button>`).join('')}</div>
 </div>
 <div class="crewStage" data-role="director">
   <div class="crewArt" aria-hidden="true">${roles.map(r=>`<div class="crewPhoto" data-artist="${r}"></div>`).join('')}</div>
   <div class="crewWords">
     <div class="byline">${bars}<span></span></div>
     <div class="leadLines"></div>
     <div class="crewActions"></div>
   </div>
 </div>
 <dialog id="sessionBox" aria-labelledby="sessionHeading"></dialog>`
 const stage=query('.crewStage'), box=query('#sessionBox')
 box.addEventListener('focusin',e=>{
   if(e.target.closest('.sessionBody')&&e.target.matches('input,textarea,select,button'))lastEditor=e.target
 })
 const $=s=>box.querySelector(s)
 const sheetLabel=scope=>[scope.title,scope.version&&scope.version+' 版',clock(scope.start)+' – '+clock(scope.end)].filter(Boolean).join(' · ')
 function ideaLine(idea){
   const text=idea.trim()
   if(text.length<=24)return text
   const quote=text.match(/[“「]([^”」]{2,26})[”」]/)?.[1]
   const title=text.match(/《([^》]{1,20})》/)?.[1]
   if(quote)return quote
   if(title)return '《'+title+'》'
   return text.split(/[。！？；\n]/).find(s=>s.trim())?.trim()||text
 }
 function sync(force=false){
   const s=state(),pure=s.voice==='纯音乐'
   const tab=query('[data-slot="0"]')
   tab.textContent=pure?'构思':'写词'
   const hint=prefer(s.style+' '+s.idea)
   if(previous!==hint){previous=hint;preset=hint}
   const p=presets[preset]
   const current=lyricLines(s.lines)
   const from=handoff&&((handoff.role==='producer'&&mode===1)||(handoff.role==='mv'&&mode===3))?handoff:null
   const label=from?from.title:mode===0?pure?ideaLine(s.idea)||'想从什么声音开始？':current.length?current.slice(0,2).join('\n'):!exampleChosen&&ideaLine(s.idea)||hookText()
    :mode===1?(s.tones.length?s.tones.slice(0,3):p.layers.map(n=>arrangement[n])).join(' · ')
    :mode===2?'哪一版更打动你？':current.length&&!pure?current[0]:'把歌拍成画面'
   const key=JSON.stringify([mode,label,from?.start,from?.end,from?.version,s.tempo,pure,current.length,last?.kind,preset,sheet?.title])
   if(!force&&syncKey===key)return
   syncKey=key
   stage.dataset.role=roles[mode]
   root.querySelectorAll('[data-slot]').forEach(b=>b.setAttribute('aria-pressed',Number(b.dataset.slot)===mode))
   const by=query('.byline span')
   by.textContent=names[mode]
   const lead=query('.leadLines')
   lead.textContent=label
   lead.classList.toggle('verse',mode===0&&!pure)
   if(from||mode===1){
     const sub=document.createElement('span')
     sub.textContent=from?[from.version&&from.version+' 版',clock(from.start)+' – '+clock(from.end)].filter(Boolean).join(' · '):(s.tempo||p.bpm)+' BPM'
     lead.append(sub)
   }
   const main=from?(mode===1?'继续改歌':savedPlan(from)?'查看分镜':'写分镜'):mode===0?(pure?'一起构思':current.length?'继续写词':'一起写副歌'):mode===1?(s.tones.length?'调整编曲':'试试编曲'):mode===2?'选歌对听':sheet?'查看分镜':'构思分镜'
   const swap=mode===0&&!pure&&!current.length&&!s.idea.trim()
   query('.crewActions').innerHTML=button('open',main,'sessionGo','arrow-up-right')+
    (swap?control('next','换一句示例','refresh-cw'):'')+
    (mode===1&&!from?button('pickEdit','改歌','sessionPlain'):'')+
    (mode===3&&!from&&clipPlans().length?control('past','已存片段分镜','history'):'')+
    (from?button('disconnect','回到新歌','sessionPlain'):mode===3?button('choose','选作品','sessionPlain'):mode===2?'':last?control('undo','撤销上一步','undo-2'):'')
   query('[data-team="open"]').setAttribute('aria-haspopup','dialog')
   icons()
 }
 function setMode(n,focus=false){
   mode=(n+roles.length)%roles.length
   sync(true)
   if(focus)query('[data-slot="'+mode+'"]').focus({preventScroll:true})
 }
 // A single transaction can be undone only while its edited fields still match.
 function commit(patch,kind){
   const before=state()
   const old=Object.fromEntries(Object.keys(patch).map(k=>[k,before[k]]))
   last={old,patch,kind}
   apply(patch)
 }
 function undo(){
   if(!last)return
   const {old,patch,kind}=last
   const now=state()
   last=null
   if(Object.keys(patch).some(k=>k!=='advanced'&&JSON.stringify(now[k])!==JSON.stringify(patch[k]))){
     notify('已保留你的新修改')
     sync(true);return
   }
   if(now.advanced!==patch.advanced)delete old.advanced
   apply(old);setMode(kind==='lyrics'?0:1)
 }
 function teardown(){
   stop();stop=()=>{}
   clearTimeout(watchTimer)
   if(job)job.abort()
   job=null;dirty=null
 }
 function hide(){
   teardown()
   if(box.open)box.close()
   box.replaceChildren()
   if(box.parentNode!==root)root.append(box)
 }
 function dismiss(){
   if(!dirty?.())return hide()
   const foot=$('footer')
   if($('.leaveCheck'))return $('[data-team="stay"]').click()
   if(!foot)return
   stop()
   foot.hidden=true
   foot.insertAdjacentHTML('afterend',`<footer class="leaveCheck"><strong>放弃修改？</strong>${button('drop','放弃','danger')+button('stay','继续编辑','mainAction')}</footer>`)
   icons()
   const resume=lastEditor?.isConnected?lastEditor:$('.sessionBody textarea,.sessionBody input,.sessionBody button')
   const reset=()=>{
     $('.leaveCheck').remove();foot.hidden=false
     ;(resume||$('[data-team="exit"]')).focus({preventScroll:true})
   }
   $('[data-team="stay"]').onclick=reset
   $('[data-team="drop"]').onclick=hide
   $('[data-team="stay"]').focus()
 }
 box.addEventListener('cancel',e=>{e.preventDefault();dismiss()})
 box.addEventListener('click',e=>{
   if(e.target===box){const r=box.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismiss()}
 })
 const route=(i,from)=>`<span class="collaborators">${[from,i].filter(k=>k!=null).map(k=>`<span class="crewPhoto" data-artist="${roles[k]}"></span>`).join('')}</span>`
 function panel(i,from,body,foot){
   teardown()
   setMode(i)
   if(!box.open)portal.append(box)
   box.dataset.artist=roles[i]
   box.innerHTML=`<header>${route(i,from)}<h2 id="sessionHeading">${from!=null?`<span>${names[from]}</span>${icon('arrow-right',16)}`:''}${names[i]}</h2>${control('exit','关闭','x')}</header>
    <div class="sessionBody">${body}<div class="crewError" role="status"></div></div>
    <footer>${foot}</footer>`
   $('[data-team="exit"]').onclick=dismiss
   icons()
   if(!box.open)box.showModal()
   else $('[data-team="exit"]').focus({preventScroll:true})
   $('.sessionBody').scrollTop=0
 }
 function error(message){
   const node=$('.crewError')
   if(!node)return
   node.textContent=message
   if(message)node.scrollIntoView({block:'nearest'})
 }
 const cite=(value,cls='')=>value?`<blockquote class="${cls}">${text(value)}</blockquote>`:''
 const ideaDetails=idea=>idea?`<details class="lyric-source"><summary>${icon('notebook-pen',17)}创作想法${icon('chevron-down',16)}</summary>${cite(idea)}</details>`:''
 const main=(action,str)=>button(action,str,'mainAction')
 const action=(name,fn)=>{const b=$('[data-team="'+name+'"]');if(b)b.onclick=fn}
 function returnTo(from,fn){
   const label=$('#sessionHeading>span')
   if(!label)return
   const prev=document.createElement('button')
   prev.type='button'
   prev.dataset.team='back'
   prev.title='返回'+names[from]
   prev.setAttribute('aria-label',prev.title)
   label.replaceWith(prev)
   prev.append(label)
   prev.onclick=fn
 }
 function write(){
   const s=state()
   if(s.voice==='纯音乐'){assistant('director',query('[data-team="open"]'));return}
   const existing=s.lines
   const showExample=!existing&&(!s.idea.trim()||exampleChosen)
   const initial=existing||(showExample?'[副歌]\n'+hookText():'')
   panel(0,null,`${ideaDetails(s.idea)}
      <div class="teamLine"><label for="hookEdit">歌词</label><div class="lyricTools">${button('structure','插入结构','quiet','list-plus')}${button('lyricSeed',existing?'加示例':showExample?'换个示例':'试用示例','quiet','refresh-cw')}</div></div>
      <div class="lyricPad">
       <div class="verseIndex" role="group" aria-label="定位歌词段落" hidden></div>
       <textarea id="hookEdit" maxlength="5000" rows="6" placeholder="写下副歌的第一句…" spellcheck="false"></textarea>
      </div>
      ${modelBar()}`,button('accept','采用歌词')+main('pass','采用并编曲'))
   const edit=$('#hookEdit')
   edit.value=initial
   let baseline=initial
   const verseIndex=$('.verseIndex')
   let stops=[],insertAt=-1
   function followSection(){
     const index=stops.findLastIndex(row=>row.index<=edit.selectionStart)
     if(insertAt!==-1&&insertAt!==index)insertAt=index
     Array.from(verseIndex.children).forEach((el,i)=>{
       if(i===index)el.setAttribute('aria-current','true')
       else el.removeAttribute('aria-current')
     })
   }
   function revealLine(pos,contextLines=1){
     // Match wrapped lines in the visible editor without its vertical padding.
     const mirror=edit.cloneNode()
     mirror.removeAttribute('id')
     mirror.setAttribute('aria-hidden','true')
     mirror.inert=true
     mirror.style.cssText='position:absolute;visibility:hidden;height:0;min-height:0;max-height:none;overflow:hidden;resize:none;padding-block:0;width:'+edit.clientWidth+'px'
     mirror.value=edit.value.slice(0,pos)+' '
     edit.after(mirror)
     const line=parseFloat(getComputedStyle(edit).lineHeight)
     edit.scrollTop=Math.max(0,mirror.scrollHeight-line*(contextLines+1))
     mirror.remove()
   }
   function indexSections(){
     stops=Array.from(edit.value.matchAll(/^\[([^\[\]\r\n]{1,30})\][ \t]*$/gm))
     verseIndex.hidden=stops.length<2
     verseIndex.replaceChildren()
     if(verseIndex.hidden)return
     stops.forEach((match,i)=>{
       const btn=document.createElement('button')
       btn.type='button'
       btn.textContent=match[1]
       btn.setAttribute('aria-label','定位第 '+(i+1)+' 段 '+match[1])
       btn.onclick=()=>{
         insertAt=i
         const pos=Math.min(edit.value.length,match.index+match[0].length+1)
         edit.focus({preventScroll:true})
         edit.setSelectionRange(pos,pos)
         revealLine(pos)
         followSection()
       }
       verseIndex.append(btn)
     })
     followSection()
   }
   for(const type of ['click','keyup','select','selectionchange'])edit.addEventListener(type,followSection)
   indexSections()
   dirty=()=>edit.value!==baseline
   action('structure',()=>{
     const outline='[主歌]\n\n[副歌]\n\n[主歌]\n\n[副歌]\n\n[桥段]\n\n[副歌]\n'
     const draft=showExample&&!dirty()?'':edit.value.trimEnd()
     const next=(draft?draft+'\n\n':'')+outline
     if(next.length>edit.maxLength)return error('超出歌词字数上限')
     edit.value=next
     edit.oninput()
     edit.focus()
     const pos=next.length-outline.length+5
     edit.setSelectionRange(pos,pos)
   })
   edit.oninput=()=>{
     insertAt=-1
     indexSections()
     error('')
     $('[data-team="lyricSeed"]').firstChild.textContent=existing||dirty()?'加示例':'换个示例'
   }
   action('lyricSeed',()=>{
     const replace=!existing&&!dirty()
     const section=insertAt
     for(let i=0;i<hooks.length;i++){
       seed=(seed+1)%hooks.length
       if(replace||!edit.value.includes(hookText()))break
     }
     const end=section>=0?stops[section+1]?.index??edit.value.length:edit.value.length
     const prefix=edit.value.slice(0,end).trimEnd()
     const suffix=edit.value.slice(end)
     const next=replace?'[副歌]\n'+hookText():prefix+'\n'+hookText()+(suffix?'\n\n'+suffix:'')
     if(next.length>5000)return error('超出歌词字数上限')
     edit.value=next
     if(replace){baseline=next;exampleChosen=true}
     edit.oninput()
     if(!replace){
       const cursor=prefix.length+1+hookText().length
       edit.focus({preventScroll:true})
       edit.setSelectionRange(cursor,cursor)
       revealLine(cursor,Math.max(1,Math.min(4,Math.floor(edit.clientHeight/parseFloat(getComputedStyle(edit).lineHeight))-2)))
       insertAt=section
       followSection()
     }
     sync()
   })
   function accept(next){
     if(!lyricLines(edit.value).length){error('先写一句歌词');edit.focus({preventScroll:true});return}
     if(state().lines!==existing||state().voice==='纯音乐')return error('原稿已变更，请重新打开')
     handoff=null
     if(edit.value!==existing)commit({lines:edit.value},'lyrics')
     if(next)produce(true)
     else{hide();setMode(1)}
   }
   action('accept',()=>accept(false))
   action('pass',()=>accept(true))
   ask('director','brief',()=>({field:'lyrics',text:edit.value,idea:s.idea,style:s.style,voice:s.voice,instrumental:false}),edit)
 }


 // A four-bar sketch lets the writer hear the tempo and instrumentation
 // before accepting the settings. This uses only Web Audio synthesis.
 const chords={Fmaj7:[41,57,60,64],Em7:[40,55,59,62],Dm7:[38,53,57,60],Cmaj7:[36,55,59,64],
   C:[36,55,60,64],G:[43,55,59,62],Am:[45,57,60,64],F:[41,53,57,60]}
 function keybed(name){
   const tones=new Set(chords[name].map(note=>note%12))
   const note=(pitch,x,black=false)=>`<rect x="${x}" y="0" width="${black?6:9}" height="${black?14:23}" rx="1.6" class="${black?'black ':''}${tones.has(pitch)?'sounding':''}"/>`
   const white=[0,2,4,5,7,9,11].map((pitch,i)=>note(pitch,i*10)).join('')
   const black=[[1,7],[3,17],[6,37],[8,47],[10,57]].map(([pitch,x])=>note(pitch,x,true)).join('')
   return `<svg class="keybed" viewBox="0 0 69 23" aria-hidden="true">${white+black}</svg>`
 }
 function playSketch(bpm,layers,progress,button,first=0){
   if(!layers.size)return error('先选一件乐器')
   if(!window.AudioContext)return error('当前浏览器不支持试听')
   pauseMusic()
   let ctx
   try{ctx=new AudioContext()}catch{return error('未能开启试听')}
   const out=ctx.createGain()
   out.gain.value=.34;out.connect(ctx.destination)
   const buses=arrangement.map((_,i)=>{
     const bus=ctx.createGain()
     bus.gain.value=layers.has(i)?1:0
     bus.connect(out)
     return bus
   })
   let bus
   const beat=60/bpm, start=ctx.currentTime+.08
   const noise=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*.16),ctx.sampleRate)
   const data=noise.getChannelData(0)
   for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1
   function tone(t,n,d,vol,type='sine',a=.009){
     const o=ctx.createOscillator(),g=ctx.createGain(),at=start+t*beat
     o.type=type;o.frequency.value=440*2**((n-69)/12)
     g.gain.setValueAtTime(0,at);g.gain.linearRampToValueAtTime(vol,at+a)
     g.gain.exponentialRampToValueAtTime(.0001,at+a+d*beat)
     o.connect(g).connect(bus);o.start(at);o.stop(at+a+d*beat+.01)
   }
   function drum(t,kick,snare){
     const at=start+t*beat,g=ctx.createGain()
     const o=kick?ctx.createOscillator():ctx.createBufferSource()
     if(kick){
       o.frequency.setValueAtTime(142,at);o.frequency.exponentialRampToValueAtTime(44,at+.09)
       o.connect(g)
     }else{
       const filter=ctx.createBiquadFilter()
       o.buffer=noise;filter.type='highpass';filter.frequency.value=snare?1400:7200
       o.connect(filter).connect(g)
     }
     const d=kick ? .26 : snare ? .15 : .055
     g.gain.setValueAtTime(kick ? .56 : snare ? .25 : .12,at)
     g.gain.exponentialRampToValueAtTime(.0001,at+d)
     g.connect(bus);o.start(at);o.stop(at+d+.01)
   }
   progress.forEach((chord,i)=>{
     const pos=i*4, notes=chords[chord], top=notes.slice(1)
     for(const [layer,channel] of buses.entries()){
       bus=channel
       if(layer===0){
         for(const step of [0,1.5,2.5])top.forEach((n,j)=>{
           tone(pos+step+j*.013,n,2.25,.21)
           tone(pos+step+j*.013,n+12,.59,.056)
         })
       }else if(layer===1){
         ;[0,1,2,1,3,2,1,2].forEach((idx,j)=>tone(pos+j*.5,notes[idx],1.35,.25,'triangle'))
       }else if(layer===2){
         ;[0,2,1,0,1,2,1,2].forEach((idx,j)=>tone(pos+j*.5,top[idx]+(j===3?12:0),1.09,.18,'triangle',.035))
       }else if(layer===3){
         for(let j=0;j<8;j++){
           drum(pos+j*.5,false,false)
           if(j===0||j===5)drum(pos+j*.5,true,false)
           if(j===2||j===6)drum(pos+j*.5,false,true)
         }
       }else if(layer===4){
         top.forEach(n=>{tone(pos,n,5,.12,'triangle',.28);tone(pos,n+.08,5,.08,'triangle',.3)})
       }else if(layer===5){
         ;[0,1.5,2,3.5].forEach((step,j)=>tone(pos+step,notes[0]+(j===3?7:0),1.56,.46))
       }
     }
   })
   const flags=[...box.querySelectorAll('.chord')]
   const preview=$('.previewBeat')
   preview.setAttribute('aria-pressed','true')
   preview.querySelector('span').textContent='停止'
   box.classList.add('playingSketch')
   let last=-1
   const timer=setInterval(()=>{
     const elapsed=Math.floor((ctx.currentTime-start)/beat)
     if(elapsed<0||last===elapsed)return
     if(elapsed>=progress.length*4){finish();return}
     last=elapsed
     const index=first+Math.floor(elapsed/4)
     flags.forEach((f,i)=>{
       f.classList.toggle('active',i===index)
       f.setAttribute('aria-pressed',i===index)
       if(i===index)f.style.setProperty('--beat',((elapsed%4)+1)*25+'%')
       else f.style.removeProperty('--beat')
     })
   },32)
   function finish(){
     if(stop!==finish)return
     clearInterval(timer);stop=()=>{}
     ctx.close().catch(()=>{})
     flags.forEach(f=>{f.classList.remove('active');f.removeAttribute('style');f.setAttribute('aria-pressed','false')})
     box.classList.remove('playingSketch')
     preview.setAttribute('aria-pressed','false')
     preview.querySelector('span').textContent='试听节奏'
   }
   finish.layer=(i,on)=>buses[i].gain.setTargetAtTime(on?1:0,ctx.currentTime,.015)
   finish.trigger=button
   stop=finish
   ctx.resume().catch(()=>{if(stop===finish){finish();error('未能开启试听')}})
 }
 function produce(fromDirector=false){
   const s=state(), pure=s.voice==='纯音乐'
   const draftKey=JSON.stringify([s.style,s.tempo,s.tones,s.voice,s.idea])
   const draft=bandDraft?.key===draftKey?bandDraft:null
   let band=draft?.preset??preset
   const source=!pure&&s.lines.trim()?lyricLines(s.lines).slice(0,3).join('\n'):s.idea
   const p=presets[band], selected=arrangement.map((n,i)=>s.tones.includes(n)?i:-1).filter(i=>i!==-1)
   let instruments=new Set(draft?draft.layers:selected.length?selected:p.layers)
   panel(1,fromDirector?0:null,`${source&&source===s.idea?ideaDetails(source):cite(source)}
    <div class="teamLine presetLine"><strong>${text(s.style||'编曲')}</strong>${button('resetBand','换组编曲','quiet','shuffle')}</div>
    <div class="sketch">
     <div class="chords" role="group" aria-label="和弦试听"></div>
     <div class="teamLine"><button type="button" class="previewBeat" data-team="preview" aria-pressed="false">${icon('play',14)}${icon('square',12)}<span>试听节奏</span></button>
     <input aria-label="编曲速度" type="range" min="50" max="200" value="${s.tempo||p.bpm}">
     <div class="tempoTrim">${control('slower','降低速度','minus')}<output></output>${control('faster','提升速度','plus')}</div></div>
    </div>
    <div class="layerChoice" role="group" aria-label="乐器声部">${arrangement.map((item,i)=>button('layer'+i,item,'',['piano','guitar','audio-waveform','drum','music-4','cable'][i])).join('')}</div>
    ${modelBar()}`,button('words',pure?'返回构思':'回到歌词')+main('setBand','采用编曲'))
   const range=$('input[type=range]'), preview=$('.previewBeat')
   if(draft)range.value=draft.bpm
   const signature=()=>JSON.stringify([band,+range.value,[...instruments].sort()])
   const initial=signature()
   dirty=()=>signature()!==initial
   const tempo=()=>{
     $('output').textContent=range.value+' BPM'
     range.setAttribute('aria-valuetext',range.value+' BPM')
     range.style.setProperty('--fill',((+range.value-50)/150)*100+'%')
     $('[data-team="slower"]').disabled=range.value===range.min
     $('[data-team="faster"]').disabled=range.value===range.max
   }
   const layers=()=>{
     $('.layerChoice').querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-pressed',instruments.has(i)))
     box.querySelectorAll('.chord,.previewBeat,[data-team="setBand"]').forEach(b=>b.disabled=!instruments.size)
     error(instruments.size?'':'先选一件乐器')
   }
   const paint=()=>{
     stop()
     $('.chords').innerHTML=presets[band].chords.map((n,i)=>
       `<button type="button" class="chord" aria-label="试听第 ${i+1} 小节 ${n}" aria-pressed="false" title="试听 ${n}"><b>${n}</b>${keybed(n)}</button>`
     ).join('')
     box.querySelectorAll('.chord').forEach((key,i)=>{
       key.onclick=()=>{
         const same=stop.trigger===key
         stop()
         if(!same)playSketch(+range.value,instruments,[presets[band].chords[i]],key,i)
       }
     })
     layers();tempo()
   }
   arrangement.forEach((_,i)=>action('layer'+i,()=>{
     if(instruments.has(i))instruments.delete(i);else instruments.add(i)
     if(!instruments.size)stop()
     else stop.layer?.(i,instruments.has(i))
     layers()
   }))
   range.oninput=()=>{stop();tempo()}
   action('slower',()=>{range.stepDown();range.oninput()})
   action('faster',()=>{range.stepUp();range.oninput()})
   action('preview',()=>{
     if(preview.getAttribute('aria-pressed')==='true')stop()
     else playSketch(+range.value,instruments,presets[band].chords,preview)
   })
   action('resetBand',()=>{
     band=(band+1)%presets.length
     range.value=presets[band].bpm
     instruments=new Set(presets[band].layers)
     paint()
   })
   action('words',()=>{
     bandDraft={key:draftKey,layers:[...instruments],bpm:+range.value,preset:band}
     if(pure)hide()
     write()
   })
   action('setBand',()=>{
     if(!instruments.size)return error('先选一件乐器')
     const now=state()
     if(['style','tempo','tones','lines','voice'].some(k=>JSON.stringify(now[k])!==JSON.stringify(s[k])))return error('歌曲设置已变化，请重新打开')
     bandDraft=null
     preset=band
     commit({advanced:true,tempo:Number(range.value),tones:[...instruments].map(i=>arrangement[i])},'band')
     hide();setMode(1)
     if(matchMedia('(max-width:1000px)').matches)root.closest('#aec').querySelector('.arrangements').scrollIntoView({block:'center'})
   })
   paint()
   ask('producer','style',()=>({field:'style',lyrics:pure?'':s.lines,idea:s.idea,style:s.style,voice:s.voice,tempo:+range.value,tones:[...instruments].map(i=>arrangement[i])}))
 }
 function modelBar(){
   if(typeof window.OsmanthusProvider?.request!=='function')return ''
   return `<div class="teamAsk"><input aria-label="提问" maxlength="600" placeholder="说说想改的地方…">${button('ask','发送','quiet')}<div role="status" class="teamReply"></div></div>`
 }
 function ask(role,intent,context,field){
   const reply=$('.teamReply')
   if(!reply)return
   const msg=$('.teamAsk input'),send=$('[data-team="ask"]')
   const reset=()=>{if(job)job.abort();job=null;send.innerHTML='发送'+icon('send',16);icons();reply.removeAttribute('aria-busy');reply.replaceChildren()}
   action('ask',async()=>{
     if(job)return reset()
     if(!msg.value.trim()){msg.focus();return}
     const initial=JSON.stringify(context())
     const valid=()=>initial===JSON.stringify(context())
     const part=job=new AbortController()
     send.textContent='取消';reply.textContent='';reply.setAttribute('aria-busy','true')
     try{
       const result=await window.OsmanthusProvider.request({role,intent,context:{page:'home',...JSON.parse(initial)},message:msg.value.trim()},{signal:part.signal})
       if(part.signal.aborted)return
       if(!valid()){reset();return}
       if(!result?.summary||typeof result.summary!=='string')throw Error()
       reply.textContent=result.summary
       const draft=result.proposal?.changes?.text
       if(field&&result.proposal?.kind==='draft'&&typeof draft==='string'&&draft.trim()&&draft.length<=field.maxLength){
         const use=document.createElement('button')
         use.type='button';use.textContent='放入草稿'
         use.onclick=()=>{if(valid()){field.value=draft;field.dispatchEvent(new Event('input'))}reset()}
         reply.append(use)
       }
     }catch{if(!part.signal.aborted)reply.textContent='暂时没有收到回复'}
     finally{if(part===job){job=null;send.innerHTML='发送'+icon('send',16);icons();reply.removeAttribute('aria-busy')}}
   })
   msg.oninput=reset
   msg.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter'){e.preventDefault();send.click()}}
 }


 const readable=scope=>[sheetLabel(scope),scope.note,scope.edit!==scope.note&&scope.edit].filter(Boolean).join('\n')
 const storageId=scope=>'osmanthus:film:v1:'+JSON.stringify([scope.id,scope.version,scope.start,scope.end])
 const changeKey=scope=>JSON.stringify([storageId(scope),scope.goal,scope.duration,scope.goal==='editor'&&scope.note])
 function savedPlan(scope){
   if(!scope)return sheet
   try{return JSON.parse(localStorage.getItem(storageId(scope)))}catch{return null}
 }
 function clipPlans(){
   const entries=[]
   try{
     for(const k of Object.keys(localStorage)){
       if(!k.startsWith('osmanthus:film:v1:'))continue
       const item=JSON.parse(localStorage.getItem(k))
       if(item?.scope?.id&&k===storageId(item.scope)&&Array.isArray(item.scenes))entries.push(item)
     }
   }catch{/* Current draft is still editable without persistent storage. */}
   return entries.sort((a,b)=>(b.saved||0)-(a.saved||0))
 }
 function past(){
   const entries=clipPlans()
   panel(3,null,`<div class="teamLine">已存片段分镜</div><div class="clipPlans">${entries.map((v,i)=>button('clip'+i,text(sheetLabel(v.scope)),'','chevron-right')).join('')}</div>`,button('dismiss','关闭'))
   entries.forEach((v,i)=>action('clip'+i,()=>{
     handoff={...v.scope,role:'mv'}
     storyboard(handoff,handoff.from??null)
   }))
   action('dismiss',hide)
 }
 function download(lines){
   const url=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'}))
   const link=document.createElement('a')
   link.href=url;link.download='桂花音乐-创作笔记.txt';link.click()
   setTimeout(()=>URL.revokeObjectURL(url),1000)
 }
 function clipPlayer(scope){
   if(!scope)return
   const parent=$('.songContext')
   const block=document.createElement('div')
   block.className='clipPlay'
   block.innerHTML=`<button type="button" data-team="listenCut">${icon('play',14)}${icon('square',13)}<span>试听片段</span></button><div role="status" class="cutStatus"></div>`
   parent.after(block)
   icons()
   const b=block.querySelector('button'),status=block.querySelector('.cutStatus')
   const frames=[...box.querySelectorAll('.sequence label')]
   const mark=t=>{
     const on=t!==null
     const rail=$('.editRail')
     if(rail){
       rail.classList.toggle('monitoring',on)
       if(on)rail.style.setProperty('--cursor',100*t/scope.duration+'%')
     }
     b.setAttribute('aria-pressed',on)
     b.querySelector('span').textContent=on?'停止':'试听片段'
     const frame=on?Math.min(frames.length-1,Math.floor((t-scope.start)*frames.length/(scope.end-scope.start))):-1
     frames.forEach((l,i)=>l.classList.toggle('onAir',frame===i))
     if(on)status.textContent=clock(Math.floor(t))+' / '+clock(scope.end)
     else status.textContent=''
   }
   mark(null)
   b.onclick=()=>{
     if(b.getAttribute('aria-pressed')==='true'){stop();return}
     pauseMusic()
     stop()
     stop=window.OsmanthusBridge.excerpt(scope,status,mark)
   }
 }
 const editNames={arrangement:'改编曲',melody:'改旋律',lyrics:'改歌词'}
 const editHints={arrangement:'主歌只留钢琴，副歌再进鼓组…',melody:'第二句的旋律向上走，尾音拉长…',lyrics:'唱法和情绪要求（选填）'}
 const pendingEdits=new Map()
 const validRequest=id=>/^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.test(id)
 function pendingEdit(source,id){
   const key='osmanthus:revision:'+source
   if(id!==undefined){
     if(id)pendingEdits.set(source,id)
     else pendingEdits.delete(source)
     try{if(id)sessionStorage.setItem(key,id);else sessionStorage.removeItem(key)}catch{}
   }
   let saved=pendingEdits.get(source)
   try{saved ||= sessionStorage.getItem(key)}catch{}
   return validRequest(saved)?saved:null
 }
 function isCurrent(scope){
   const current=window.OsmanthusBridge.describe(scope.id)
   return current&&current.title===scope.title&&(current.version||'')===scope.version&&current.duration===scope.duration
 }
 function revise(scope,from=2){
   const key=changeKey(scope),app=window.osmanthusStudio,bridge=window.OsmanthusBridge
   const pending=pendingEdit(scope.id)
   const instrumental=bridge.describe(scope.id)?.instrumental
   const draft=revisions.get(key)||{}
   const work={...scope,start:draft.start??scope.start,end:draft.end??scope.end}
   const kinds=Object.keys(editNames).filter(k=>!instrumental||k!=='lyrics')
   let kind=kinds.includes(draft.kind)?draft.kind:'arrangement'
   const initial=draft.text??scope.edit??scope.note??''
   panel(1,from,`${cite(sheetLabel(work),'songContext')}
     <div class="editRail" role="group" aria-label="修改片段">
       <div class="editRailTrack" aria-hidden="true"></div>
       <input type="range" min="0" step=".001" max="${work.duration}" aria-label="拖动片段起点">
       <input type="range" min="0" step=".001" max="${work.duration}" aria-label="拖动片段终点">
     </div>
     <div class="editRange">
       <label>从 <input id="cutStart" type="number" min="0" max="${work.duration}" step="any" value="${work.start}" aria-label="起始秒数"></label>
       <label>至 <input id="cutEnd" type="number" min="0" max="${work.duration}" step="any" value="${work.end}" aria-label="结束秒数"> 秒</label>
       ${button('whole','全曲','quiet')}
     </div>
     <div class="rangeError" role="status" id="cutError"></div>
     <div class="editKinds" role="group" aria-label="修改内容">${kinds.map(k=>button(k,editNames[k])).join('')}</div>
     <div class="cueNav" hidden>
       ${control('prevCue','上一句歌词','chevron-left')}
       <select id="wordCue" aria-label="从歌词定位"><option value="">从同步歌词定位…</option></select>
       ${control('nextCue','下一句歌词','chevron-right')}
     </div>
     <div class="editWords" hidden>
       <input id="oldLine" aria-label="原歌词" placeholder="原歌词" maxlength="500">
       <input id="newLine" aria-label="新歌词" placeholder="替换为…" maxlength="500">
     </div>
     ${scope.note&&scope.note!==initial?cite(scope.note):''}
     <div class="teamLine"><label for="revision">修改要求</label>${button('export','导出','quiet','download')}</div>
     <textarea id="revision" maxlength="2000" rows="3">${text(initial)}</textarea>${modelBar()}
     <div class="editHint" role="status"></div>`,
     button('saveEdit','暂存')+button('toFilm','交给导演')+main('revise',pending?'查看进度':'生成修订版'))
   clipPlayer(work)
   const edit=$('#revision'),start=$('#cutStart'),end=$('#cutEnd'),submit=$('[data-team="revise"]')
   const oldLine=$('#oldLine'),newLine=$('#newLine'),cue=$('#wordCue'),hint=$('.editHint')
   edit.value=initial
   oldLine.value=draft.original_line||''
   newLine.value=draft.replacement_line||''
   const snapshot=()=>({kind,start:work.start,end:work.end,text:edit.value,original_line:oldLine.value,replacement_line:newLine.value})
   const baseline=JSON.stringify(snapshot())
   dirty=()=>JSON.stringify(snapshot())!==baseline
   const valid=()=>work.start>=0&&Math.round(work.end*100)>Math.round(work.start*100)&&work.end<=work.duration+.001
   const rail=$('.editRail')
   let ready=!!pending
   const validity=()=>{
     const invalid=!valid()
     start.setAttribute('aria-invalid',String(invalid))
     end.setAttribute('aria-invalid',String(invalid))
     start.setAttribute('aria-describedby','cutError')
     end.setAttribute('aria-describedby','cutError')
     $('#cutError').textContent=!invalid?'':!Number.isFinite(work.start)||!Number.isFinite(work.end)?'请填写起止时间':work.start<0||work.end>work.duration+.001?'时间超出歌曲范围':'结束时间要晚于起点'
     for(const action of ['listenCut','saveEdit','export','toFilm'])$('[data-team="'+action+'"]').disabled=invalid
     submit.disabled=invalid||!ready
   }
   const [inHandle,outHandle]=rail.querySelectorAll('input')
   const paintRange=()=>{
     if(!valid()){rail.classList.add('invalid');return}
     rail.classList.remove('invalid')
     for(const [node,key] of [[inHandle,'start'],[outHandle,'end']]){
       node.value=work[key]
       node.setAttribute('aria-valuetext',clock(work[key]))
       rail.style.setProperty('--'+key,100*work[key]/work.duration+'%')
     }
   }
   const update=()=>{
     stop()
     paintRange()
     validity()
     $('.songContext').textContent=valid()?sheetLabel(work):'请检查起止时间'
     error('')
   }
   // Keep full precision for untouched boundaries, especially the track end.
   validity()
   const displaySeconds=n=>String(Math.round(n*1000)/1000)
   const displayRange=()=>{start.value=displaySeconds(work.start);end.value=displaySeconds(work.end)}
   displayRange()
   const setRange=(a,b)=>{work.start=a;work.end=b;displayRange();update()}
   paintRange()
   inHandle.oninput=outHandle.oninput=e=>{
     cue.value=''
     const a=Number.isFinite(work.start)?work.start:0,b=Number.isFinite(work.end)?work.end:work.duration
     if(e.target===inHandle)setRange(Math.max(0,Math.min(inHandle.valueAsNumber,b-.01)),b)
     else setRange(a,Math.min(work.duration,Math.max(outHandle.valueAsNumber,a+.01)))
   }
   start.oninput=end.oninput=e=>{
     cue.value=''
     const field=e.target===start?'start':'end'
     work[field]=e.target.valueAsNumber
     update()
   }
   oldLine.oninput=()=>{cue.value=''}
   action('whole',()=>{cue.value='';setRange(0,work.duration)})
   const choose=k=>{
     kind=k
     for(const key of kinds)$('[data-team="'+key+'"]').setAttribute('aria-pressed',key===kind)
     $('.editWords').hidden=k!=='lyrics'
     edit.placeholder=editHints[k]
     error('')
   }
   kinds.forEach(k=>action(k,()=>choose(k)))
   choose(kind)
   if(!instrumental)bridge.lines(work.id).then(lines=>{
     if(!cue.isConnected||!lines.length)return
     for(const [i,line] of lines.entries()){
       const option=new Option(clock(line.start)+'  '+line.text,String(i))
       cue.append(option)
       if(line.start===work.start&&line.end===work.end&&line.text===oldLine.value)cue.value=String(i)
     }
     const drafts=new Map()
     let active=cue.value
     const prev=$('[data-team="prevCue"]'),next=$('[data-team="nextCue"]')
     const current=()=>cue.value!==''?Number(cue.value):active!==''?Number(active):-1
     const arrows=()=>{
       prev.disabled=current()<=0
       next.disabled=current()>=lines.length-1
     }
     const jump=i=>{
       if(i<0||i>=lines.length)return
       if(active!=='')drafts.set(active,{original:oldLine.value,replacement:newLine.value})
       else if(oldLine.value||newLine.value){
         const matching=lines.findIndex(l=>l.text===oldLine.value&&l.start===work.start)
         if(matching>=0)drafts.set(String(matching),{original:oldLine.value,replacement:newLine.value})
       }
       cue.value=active=String(i)
       const line=lines[i], cached=drafts.get(active)
       oldLine.value=cached?.original??line.text
       newLine.value=cached?.replacement??''
       arrows()
       setRange(line.start,line.end)
       if(kind==='lyrics')newLine.focus({preventScroll:true})
     }
     cue.parentElement.hidden=false
     arrows()
     cue.onchange=()=>{if(cue.value)jump(Number(cue.value));else arrows()}
     prev.onclick=()=>jump(current()-1)
     next.onclick=()=>jump(current()+1)
     for(const el of [start,end,inHandle,outHandle,oldLine])el.addEventListener('input',arrows)
     $('[data-team="whole"]').addEventListener('click',arrows)
   })
   const payload=()=>{
     const instruction=edit.value.trim()
     const data={source_id:work.id,start:work.start,end:work.end,kind,instruction}
     if(kind==='lyrics'){
       data.original_line=oldLine.value.trim()
       data.replacement_line=newLine.value.trim()
       if(!instruction)data.instruction='替换所选歌词，保留原唱法和伴奏'
     }
     return data
   }
   const plan=()=>{
     const lines=kind==='lyrics'&&(oldLine.value||newLine.value)?oldLine.value+' → '+newLine.value:''
     return [lines,edit.value.trim()].filter(Boolean).join('\n')
   }
   const stash=()=>{
     if(!valid()){error('请选择歌曲范围内的片段');return false}
     handoff={...work,edit:plan()}
     keep(revisions,key,snapshot())
     keep(revisions,changeKey(work),snapshot())
     sync(true)
     return true
   }
   action('saveEdit',()=>{if(stash())hide()})
   if(from===2)returnTo(from,()=>{if(stash()){hide();bridge.review(scope)}})
   action('export',()=>{if(valid())download([readable({...work,edit:plan()}),editNames[kind]]);else error('请检查起止时间')})
   action('toFilm',()=>{
     if(!stash())return
     handoff={...handoff,role:'mv',from:1,previous:from}
     storyboard(handoff,1)
   })
   if(!pending){
     submit.disabled=true
     if(!bridge.canRevise(scope.id))hint.textContent='这首歌暂时只能保存修改方案'
     else if(scope.duration<10||scope.duration>600)hint.textContent='百炼支持修改 10 至 600 秒的歌曲'
     else app.api('/api/music/capabilities').then(caps=>{
       if(caps?.providers?.bailian?.configured){ready=true;validity()}
       else hint.textContent='接入百炼后可生成修订版'
     }).catch(()=>{hint.textContent='暂时无法连接百炼，可先保存方案'})
   }
   action('revise',()=>{
     if(submit.disabled)return
     const existing=pendingEdit(work.id)
     if(existing){if(stash())watchRevision(handoff,existing);return}
     const data=payload()
     if(!isCurrent(work))return error('歌曲已变更，请重新打开')
     if(kind==='lyrics'){
       if(!data.original_line||!data.replacement_line)return error('请填写原歌词和新歌词')
       if(data.original_line===data.replacement_line)return error('新歌词和原歌词相同')
     }else if(!data.instruction){edit.focus();return error('说说想改哪里')}
     if(stash())confirmEdit(handoff,data)
   })
   ask('producer','selection',()=>({...work,kind,field:'plan',text:edit.value}),edit)
 }
 const submitting=new Set()
 function confirmEdit(scope,data){
   panel(1,null,`<div class="teamLine"><strong>${editNames[data.kind]}</strong><span>HappyShrimp 2.0</span></div>
     ${cite(sheetLabel(scope),'songContext')}
     ${cite(scope.edit)}
     <label class="sendAudio"><input type="checkbox" id="sendFullSong">
       <span>我有使用权，同意将完整音频和修改要求发给阿里百炼。</span></label>
     <div class="editHint">另存 1 版，保留原曲</div>`,
     button('returnEdit','返回修改')+main('sendEdit','确认生成　¥0.40'))
   clipPlayer(scope)
   const confirm=$('[data-team="sendEdit"]'),consent=$('#sendFullSong')
   confirm.disabled=true
   consent.onchange=()=>{confirm.disabled=!consent.checked}
   action('returnEdit',()=>revise(scope,scope.from))
   action('sendEdit',async()=>{
     if(!consent.checked||confirm.disabled||!confirm.isConnected)return
     if(!isCurrent(scope))return error('歌曲已变更，请重新打开')
     const pending=pendingEdit(scope.id)
     if(pending)return watchRevision(scope,pending)
     if(!globalThis.crypto?.randomUUID)return error('请用本机地址或 HTTPS 打开桂花')
     const id=crypto.randomUUID()
     pendingEdit(scope.id,id)
     submitting.add(id)
     stop()
     consent.disabled=confirm.disabled=$('[data-team="returnEdit"]').disabled=true
     confirm.textContent='正在提交…'
     let result
     try{
       result=await window.osmanthusStudio.api('/api/music/edits',{...data,request_id:id,consent:true})
     }catch(err){
       if(!err.responseInvalid&&err.status>=400&&err.status<500&&err.status!==408){
         pendingEdit(scope.id,null)
         if(confirm.isConnected){
           revise(scope,scope.from)
           error(err.message)
         }
         return
       }
     }finally{submitting.delete(id)}
     if(confirm.isConnected)watchRevision(scope,id,result?.job)
   })
 }
 function watchRevision(scope,id,initial){
   const app=window.osmanthusStudio,bridge=window.OsmanthusBridge
   panel(1,null,`${cite(scope.title,'songContext')}
     <div class="revisionStatus" role="status">正在查询修订版…</div>`,
     button('closeProgress','关闭')+main('refreshEdit','刷新进度'))
   const status=$('.revisionStatus'),refresh=$('[data-team="refreshEdit"]')
   action('closeProgress',hide)
   const resume=()=>{
     clearTimeout(watchTimer)
     pendingEdit(scope.id,null)
     revise(scope,scope.from)
   }
   const poll=async current=>{
     if(!status.isConnected||refresh.disabled)return
     clearTimeout(watchTimer)
     refresh.disabled=true
     try{
       if(submitting.has(id)){
         status.textContent='正在提交修改…'
         watchTimer=setTimeout(()=>poll(),2500)
         return
       }
       current ||= (await app.api('/api/music/edits/'+id)).job
       if(!status.isConnected)return
       const source=current?.music_edit
       if(!source||source.source_id!==scope.id||current.id?.replaceAll('-','')!==id.replaceAll('-',''))throw Error()
       $('.songContext').textContent=sheetLabel({...scope,start:source.start,end:source.end})
       if(current.stage==='error'){
         status.textContent=current.error||'修订未完成，原版仍可使用'
         if(current.submission_uncertain){
           status.textContent='提交状态不明，请先核对百炼任务，避免重复付费。'
           return
         }
         if(current.can_resume){
           refresh.textContent='恢复原任务'
           refresh.onclick=async()=>{
             refresh.disabled=true
             try{
               await app.api('/api/generation/jobs/'+current.id+'/resume',{})
               refresh.onclick=()=>poll()
               refresh.textContent='刷新进度'
               watchTimer=setTimeout(()=>poll(),2000)
             }catch(err){status.textContent=err.message}
             finally{refresh.disabled=false}
           }
           return
         }
         pendingEdit(scope.id,null)
         refresh.textContent='返回修改'
         refresh.onclick=resume
         return
       }
       if(!current.download_ready){
         status.textContent='正在生成修订版，关闭后可在作品库查看'
         watchTimer=setTimeout(()=>poll(),4000)
         return
       }
       status.textContent='正在载入修订版…'
       await app.refresh()
       if(!status.isConnected)return
       const edited=bridge.describe(current.id)
       if(!edited?.duration){
         status.textContent='修订完成，正在同步作品库…'
         watchTimer=setTimeout(()=>poll(),3000)
         return
       }
       pendingEdit(scope.id,null)
       const cut=source.start<edited.duration
       const next={role:'mv',id:edited.id,title:edited.title,version:edited.version||'',duration:edited.duration,
         start:cut?source.start:0,end:cut?Math.min(source.end,edited.duration):edited.duration,goal:cut?'part':'single',
         note:scope.note,edit:bridge.editSummary(source)}
       const check=source.transcript_check
       const cue=check?.text?check:next
       const warn=check&&check.status!=='match'?(check.text?'回传歌词为“'+check.text+'”，请核听':'未返回对应歌词，请核听'):''
       panel(1,null,`<div class="teamLine">修订版已就绪</div>${cite(sheetLabel(next),'songContext')}${cite(next.edit)}${warn?cite(warn,'crewError'):''}`,
         button('toEditedFilm','交给 MV 导演')+main('compareEdit','对听原版与修订版'))
       clipPlayer({...next,start:Math.max(0,cue.start-2),end:Math.min(next.duration,cue.end+2)})
       action('compareEdit',()=>{hide();bridge.reviewSong(next.id)})
       action('toEditedFilm',()=>receive(next,null))
     }catch(err){
       if(!status.isConnected)return
       status.textContent='暂时无法确认修订进度，刷新只会查询原任务。'
       if(err.status===404){
         status.textContent='尚未找到这次修订，请先检查作品库，避免重复付费。'
         const close=$('[data-team="closeProgress"]')
         close.textContent='返回修改'
         close.onclick=resume
       }
     }finally{refresh.disabled=false}
   }
   action('refreshEdit',()=>poll())
   poll(initial)
 }
 function storyboard(scope=null,from=null){
   const s=state(), lines=s.voice==='纯音乐'?[]:lyricLines(s.lines)
   const original=savedPlan(scope)
   if(scope&&original?.scope&&original.scope.title===scope.title){
     scope={...scope,note:scope.note??original.scope.note,edit:scope.edit??original.scope.edit}
   }
   const excerpt=scope?readable(scope):lines.slice(0,3).join('\n')||s.idea
   const notes=scope?scope.note:s.idea
   const shotIdeas=['环境远景，人物走入画面','跟随人物，切到侧面近景','停在面部特写，随尾音切黑']
   const initial=(scope&&pendingShots.get(changeKey(scope)))||(Array.isArray(original?.scenes)?original.scenes:[])
   const count=scope?Math.min(3,Math.max(1,Math.floor(scope.end-scope.start))):3
   const stamp=i=>scope?clock(scope.start+(scope.end-scope.start)*i/count)+' – '+clock(scope.start+(scope.end-scope.start)*(i+1)/count):'镜头 0'+(i+1)
   const script=()=>Array.from(box.querySelectorAll('.shotEdit'),v=>v.value)
   panel(3,from,`${cite(excerpt,scope?'songContext':'')}
    <div class="teamLine"><strong>分镜草稿</strong>${button('export','导出','quiet','download')}</div>
    <div class="sequence">${Array.from({length:count},(_,i)=>`<div class="shotRow">
      <label><span>${stamp(i)}</span><textarea class="shotEdit" maxlength="600" rows="2" aria-label="镜头 ${i+1}" placeholder="${text(shotIdeas[i])}">${text(initial[i]||'')}</textarea></label>
      ${count>1?`<div class="shotOrder">${i>0?control('upShot'+i,'上移镜头 '+(i+1),'arrow-up'):''}${i<count-1?control('downShot'+i,'下移镜头 '+(i+1),'arrow-down'):''}</div>`:''}
    </div>`).join('')}</div>
    ${modelBar()}`,button('template','套用运镜')+main('saveShots','保存分镜'))
   clipPlayer(scope)
   if(scope && /^[a-f0-9-]{36}$/.test(scope.id) && window.OsmanthusBridge?.canRevise?.(scope.id)){
     $('.clipPlay').insertAdjacentHTML('beforeend',button('beatMV','节拍 MV','quiet','clapperboard'))
     icons()
     action('beatMV',()=>{
       const current=window.OsmanthusBridge.describe(scope.id)
       if(!current||current.duration!==scope.duration||(current.version||'')!==(scope.version||'')||current.title!==scope.title)
         return error('当前版本已变化，请重新选择歌曲')
       stop()
       const params=new URLSearchParams({song:scope.id.replaceAll('-','').slice(0,12),start:scope.start,end:scope.end})
       window.open('/visualizer/beat-mv.html?'+params,'_blank','noopener')
     })
   }
   if(scope&&window.OsmanthusBridge?.canPV?.(scope)){
     $('.clipPlay').insertAdjacentHTML('beforeend',button('pv','文字 PV','quiet','film'))
     icons()
     action('pv',async()=>{
       const link=$('[data-team="pv"]')
       link.disabled=true;stop();error('')
       try{await window.OsmanthusBridge.openPV(scope,link)}
       catch(err){if(link.isConnected)error(err.message)}
       finally{link.disabled=false}
     })
   }
   const before=JSON.stringify(script())
   const shots=[...box.querySelectorAll('.shotEdit')]
   function moveShot(i,to){
     const one=shots[i],two=shots[to]
     if(!one||!two)return
     const value=one.value
     one.value=two.value
     two.value=value
     two.focus()
     two.setSelectionRange(two.value.length,two.value.length)
     error('')
   }
   shots.forEach((_,i)=>{
     action('upShot'+i,()=>moveShot(i,i-1))
     action('downShot'+i,()=>moveShot(i,i+1))
   })
   dirty=()=>JSON.stringify(script())!==before
   if(scope&&(from===1||from===2))returnTo(from,()=>{
     keep(pendingShots,changeKey(scope),script())
     if(from===1){
       handoff={...scope,role:'producer',from:scope.previous??null}
       revise(handoff,handoff.from)
     }else{
       hide()
       window.OsmanthusBridge.review(scope)
     }
   })
   action('template',()=>{
     box.querySelectorAll('.shotEdit').forEach((t,i)=>{if(!t.value.trim())t.value=shotIdeas[i]})
   })
   action('export',()=>download([excerpt,...script().map((v,i)=>stamp(i)+'  '+v)]))
   action('saveShots',()=>{
     const scenes=script()
     if(!scenes.some(v=>v.trim()))return error('请写下镜头内容')
     const plan={title:scope?.title||lines[0]||s.idea.slice(0,40)||'MV 分镜',scenes}
     if(scope){
       try{localStorage.setItem(storageId(scope),JSON.stringify({...plan,scope,saved:Date.now()}))}
       catch{return error('本机存储不可用，请导出分镜')}
       pendingShots.delete(changeKey(scope))
     }else{sheet=plan;persist()}
     hide();sync(true)
   })
   ask('mv','plan',()=>({field:'plan',...(scope||{lyrics:lines.join('\n'),style:s.style,tempo:s.tempo,tones:s.tones}),idea:notes,text:script().join('\n')}))
 }
 function launch(role){
   if(role==='director')write()
   else if(role==='producer')produce()
   else if(role==='mv')storyboard()
   else if(role==='critic')assistant('critic')
 }
 function openCurrent(){
   if(mode===0)write()
   if(mode===1)handoff?.role==='producer'?revise(handoff,handoff.from):produce()
   if(mode===2)assistant('critic')
   if(mode===3)storyboard(handoff?.role==='mv'?handoff:null,handoff?.role==='mv'?handoff.from:null)
 }
 root.addEventListener('click',e=>{
   if(box.contains(e.target))return
   const tab=e.target.closest('[data-slot]')
   if(tab){setMode(+tab.dataset.slot);return}
   if(stage.contains(e.target)&&!e.target.closest('button')){
     if(!swiped)openCurrent()
     return
   }
   switch(e.target.closest('[data-team]')?.dataset.team){
     case 'open':openCurrent();break
     case 'pickEdit':assistant('producer');break
     case 'choose':assistant('mv');break
     case 'past':past();break
     case 'next':exampleChosen=true;seed=(seed+1)%hooks.length;sync();query('[data-team="next"]')?.focus({preventScroll:true});break
     case 'disconnect':handoff=null;sync(true);break
     case 'undo':undo();break
   }
 })
 query('.crewTabs').onkeydown=e=>{
   if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
   e.preventDefault()
   setMode(e.key==='Home'?0:e.key==='End'?3:e.key==='ArrowLeft'?mode-1:mode+1,true)
 }
 let down,swiped=false
 stage.onpointerdown=e=>{swiped=false;down=e.target.closest('button')?null:[e.clientX,e.clientY]}
 stage.onpointercancel=()=>{down=null}
 stage.onpointerup=e=>{
   if(!down)return
   const dx=e.clientX-down[0],dy=e.clientY-down[1]
   if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy)*1.4){swiped=true;setMode(mode-Math.sign(dx))}
   down=null
 }
 function receive(scope,from=2){
   if(!scope||!['producer','mv'].includes(scope.role)||!scope.id||!Number.isFinite(scope.start)||!Number.isFinite(scope.end)||
     !(scope.start>=0&&scope.end>scope.start&&scope.end<=scope.duration+.001))return
   handoff={...scope,from}
   if(scope.role==='producer')revise(handoff,from)
   else storyboard(handoff,from)
 }
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()})
 window.addEventListener('pagehide',hide)
 window.OsmanthusEnsemble={receive,launch,pending:()=>handoff&&{...handoff},resume(){
   if(handoff)receive(handoff,handoff.from)
 }}
 return {sync,hide,launch,ideaChanged(){exampleChosen=false},sheet:()=>sheet,restore(saved){
   sheet=Array.isArray(saved?.scenes)?saved:null
   handoff=last=bandDraft=null;exampleChosen=false
   mode=0
 }}
}
