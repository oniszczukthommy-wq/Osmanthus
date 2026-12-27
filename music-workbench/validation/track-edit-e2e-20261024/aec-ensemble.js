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
 const button=(action,label,cls='',symbol='')=>`<button class="${cls}" type="button" data-team="${action}">${label}${symbol?icon(symbol,16):''}</button>`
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
 let stop=()=>{}, dirty=null, job=null, bandDraft=null, exampleChosen=false
 const revisions=new Map(), pendingShots=new Map()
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
 const $=s=>box.querySelector(s)
 const sheetLabel=scope=>[scope.title,scope.version&&scope.version+' 版',clock(scope.start)+' – '+clock(scope.end)].filter(Boolean).join(' · ')
 function sync(force=false){
   const s=state(),pure=s.voice==='纯音乐'
   const tab=query('[data-slot="0"]')
   tab.textContent=pure?'构思':'写词'
   const hint=prefer(s.style+' '+s.idea)
   if(previous!==hint){previous=hint;preset=hint}
   const p=presets[preset]
   const current=lyricLines(s.lines)
   const from=handoff&&((handoff.role==='producer'&&mode===1)||(handoff.role==='mv'&&mode===3))?handoff:null
   const label=from?from.title:mode===0?pure?s.idea.trim()||'想从什么声音开始？':current.length?current.slice(0,2).join('\n'):!exampleChosen&&s.idea.trim()||hookText()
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
   const main=from?(mode===1?'修改方案':savedPlan(from)?'查看分镜':'写分镜'):mode===0?(pure?'一起构思':current.length?'继续写词':'一起写副歌'):mode===1?(s.tones.length?'调整编曲':'试试编曲'):mode===2?'选歌对听':sheet?'查看分镜':'构思分镜'
   const swap=mode===0&&!pure&&!current.length&&!s.idea.trim()
   query('.crewActions').innerHTML=button('open',main,'sessionGo','arrow-up-right')+
    (swap?control('next','换一句示例','refresh-cw'):'')+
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
   if(!foot||$('.leaveCheck'))return
   stop()
   foot.hidden=true
   foot.insertAdjacentHTML('afterend',`<footer class="leaveCheck"><strong>放弃修改？</strong>${button('drop','放弃','danger')+button('stay','继续编辑','mainAction')}</footer>`)
   const reset=()=>{$('.leaveCheck').remove();foot.hidden=false}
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
   if(!box.open && !host.classList.contains('is-home'))portal.append(box)
   box.innerHTML=`<header>${route(i,from)}<h2 id="sessionHeading">${from!=null?`<span>${names[from]}</span>${icon('arrow-right',16)}`:''}${names[i]}</h2>${control('exit','关闭','x')}</header>
    <div class="sessionBody">${body}<div class="crewError" role="status"></div></div>
    <footer>${foot}</footer>`
   $('[data-team="exit"]').onclick=dismiss
   icons()
   if(!box.open)box.showModal()
   else $('[data-team="exit"]').focus({preventScroll:true})
   $('.sessionBody').scrollTop=0
 }
 function error(message){if($('.crewError'))$('.crewError').textContent=message}
 const cite=(value,cls='')=>value?`<blockquote class="${cls}">${text(value)}</blockquote>`:''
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
   panel(0,null,`${cite(s.idea)}
      <div class="teamLine"><label for="hookEdit">歌词</label><div class="lyricTools">${button('structure','插入结构','quiet','list-plus')}${button('lyricSeed',existing?'加示例':showExample?'换个示例':'试用示例','quiet','refresh-cw')}</div></div>
      <textarea id="hookEdit" maxlength="5000" rows="6" placeholder="写下副歌的第一句…" spellcheck="false"></textarea>
      ${modelBar()}`,button('accept','采用歌词')+main('pass','采用并编曲'))
   const edit=$('#hookEdit')
   edit.value=initial
   let baseline=initial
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
     error('')
     $('[data-team="lyricSeed"]').firstChild.textContent=existing||dirty()?'加示例':'换个示例'
   }
   action('lyricSeed',()=>{
     seed=(seed+1)%hooks.length
     const replace=!existing&&!dirty()
     const next=replace?'[副歌]\n'+hookText():edit.value.trimEnd()+'\n'+hookText()
     if(next.length>5000)return error('超出歌词字数上限')
     edit.value=next
     if(replace){baseline=next;exampleChosen=true}
     edit.oninput()
     sync()
   })
   function accept(next){
     if(!edit.value.trim())return error('请写下歌词')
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
 function playSketch(bpm,layers,progress,button){
   if(!layers.size)return error('先选一件乐器')
   if(!window.AudioContext)return error('当前浏览器不支持试听')
   pauseMusic()
   let ctx
   try{ctx=new AudioContext()}catch{return error('未能开启试听')}
   const out=ctx.createGain()
   out.gain.value=.34;out.connect(ctx.destination)
   const beat=60/bpm, start=ctx.currentTime+.08
   const noise=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*.16),ctx.sampleRate)
   const data=noise.getChannelData(0)
   for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1
   function tone(t,n,d,vol,type='sine',a=.009){
     const o=ctx.createOscillator(),g=ctx.createGain(),at=start+t*beat
     o.type=type;o.frequency.value=440*2**((n-69)/12)
     g.gain.setValueAtTime(0,at);g.gain.linearRampToValueAtTime(vol,at+a)
     g.gain.exponentialRampToValueAtTime(.0001,at+a+d*beat)
     o.connect(g).connect(out);o.start(at);o.stop(at+a+d*beat+.01)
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
     g.connect(out);o.start(at);o.stop(at+d+.01)
   }
   progress.forEach((chord,i)=>{
     const pos=i*4, notes=chords[chord], top=notes.slice(1)
     for(const layer of layers){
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
   button.setAttribute('aria-pressed','true')
   button.querySelector('span').textContent='停止'
   const flags=[...box.querySelectorAll('.chord')]
   let timer=setInterval(()=>{
     const index=Math.floor((ctx.currentTime-start)/(beat*4))
     flags.forEach((f,i)=>f.classList.toggle('active',i===index))
     if(index>=progress.length)stop()
   },60)
   stop=()=>{
     clearInterval(timer);stop=()=>{}
     ctx.close().catch(()=>{})
     flags.forEach(f=>f.classList.remove('active'))
     button.setAttribute('aria-pressed','false')
     button.querySelector('span').textContent='试听节奏'
   }
   ctx.resume().catch(()=>{if(ctx.state!=='closed'){stop();error('未能开启试听')}})
 }
 function produce(fromDirector=false){
   const s=state(), pure=s.voice==='纯音乐'
   const draftKey=JSON.stringify([s.style,s.tempo,s.tones,s.voice,s.idea])
   const draft=bandDraft?.key===draftKey?bandDraft:null
   let band=draft?.preset??preset
   const source=!pure&&s.lines.trim()?lyricLines(s.lines).slice(0,3).join('\n'):s.idea
   const p=presets[band], selected=arrangement.map((n,i)=>s.tones.includes(n)?i:-1).filter(i=>i!==-1)
   let instruments=new Set(draft?draft.layers:selected.length?selected:p.layers)
   panel(1,fromDirector?0:null,`${cite(source)}
    <div class="teamLine"><strong>${text(s.style)}</strong>${button('resetBand','换组编曲','quiet','shuffle')}</div>
    <div class="sketch">
     <div class="chords"></div>
     <div class="teamLine"><button type="button" class="previewBeat" data-team="preview" aria-pressed="false">${icon('play',14)}${icon('square',12)}<span>试听节奏</span></button>
     <input aria-label="编曲速度" type="range" min="50" max="200" value="${s.tempo||p.bpm}"><output></output></div>
    </div>
    <div class="layerChoice">${arrangement.map((item,i)=>button('layer'+i,item)).join('')}</div>
    ${modelBar()}`,button('words',pure?'返回构思':'回到歌词')+main('setBand','采用编曲'))
   const range=$('input[type=range]'), preview=$('.previewBeat')
   if(draft)range.value=draft.bpm
   const signature=()=>JSON.stringify([band,+range.value,[...instruments].sort()])
   const initial=signature()
   dirty=()=>signature()!==initial
   const paint=()=>{
     stop()
     $('.chords').innerHTML=presets[band].chords.map(n=>`<strong class="chord">${n}</strong>`).join('')
     $('.layerChoice').querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-pressed',instruments.has(i)))
     $('output').textContent=range.value+' BPM'
     error('')
   }
   arrangement.forEach((_,i)=>action('layer'+i,()=>{if(instruments.has(i))instruments.delete(i);else instruments.add(i);paint()}))
   range.oninput=paint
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
   const reset=()=>{if(job)job.abort();job=null;send.textContent='发送';reply.replaceChildren()}
   action('ask',async()=>{
     if(job)return reset()
     if(!msg.value.trim()){msg.focus();return}
     const initial=JSON.stringify(context())
     const valid=()=>initial===JSON.stringify(context())
     const part=job=new AbortController()
     send.textContent='取消';reply.textContent='…'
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
     finally{if(part===job){job=null;send.textContent='发送'}}
   })
   msg.oninput=reset
   msg.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter'){e.preventDefault();send.click()}}
 }


 const readable=scope=>[sheetLabel(scope),scope.note,scope.edit].filter(Boolean).join('\n')
 const storageId=scope=>'osmanthus:film:v1:'+JSON.stringify([scope.id,scope.version,scope.start,scope.end])
 const changeKey=scope=>JSON.stringify([storageId(scope),scope.goal,scope.duration])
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
 function revise(scope,from=2){
   const key=changeKey(scope)
   panel(1,from,`${cite(sheetLabel(scope),'songContext')}
     ${cite(scope.note)}
     <label class="teamLine" for="revision">修改方案</label>
     <textarea id="revision" maxlength="1500" placeholder="想保留什么，改动哪里？" rows="5"></textarea>${modelBar()}`,
     button('export','导出')+button('saveEdit','暂存方案')+main('toFilm','交给 MV 导演'))
   clipPlayer(scope)
   const edit=$('#revision')
   const baseline=scope.edit??revisions.get(key)??''
   edit.value=baseline
   dirty=()=>edit.value!==baseline
   const stash=()=>{
     keep(revisions,key,edit.value)
     handoff={...scope,edit:edit.value}
     hide();sync(true)
   }
   action('saveEdit',stash)
   if(from===2)returnTo(from,()=>{stash();window.OsmanthusBridge.review(scope)})
   action('export',()=>download([readable({...scope,edit:edit.value})]))
   action('toFilm',()=>{
     keep(revisions,key,edit.value)
     handoff={...scope,edit:edit.value,role:'mv',from:1,previous:from}
     storyboard(handoff,1)
   })
   ask('producer','selection',()=>({...scope,field:'plan',text:edit.value}),edit)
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
    <div class="sequence">${Array.from({length:count},(_,i)=>`<label><span>${stamp(i)}</span><textarea class="shotEdit" maxlength="600" rows="2" aria-label="镜头 ${i+1}" placeholder="${text(shotIdeas[i])}">${text(initial[i]||'')}</textarea></label>`).join('')}</div>
    ${modelBar()}`,button('template','套用运镜')+main('saveShots','保存分镜'))
   clipPlayer(scope)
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
