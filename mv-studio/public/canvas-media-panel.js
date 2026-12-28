import {icon} from './icons.js';
import {localUrl} from './integration.js';
import {esc} from './ui-parts.js';
const terminal=new Set(['ready','failed','uncertain']);
const ratioOptions=['16:9','4:3','3:2','1:1','3:4','2:3','9:16'];
export function canvasAssetId(asset){
 if(!asset)return null;const p=new URL(asset.url||'/', 'http://localhost').pathname.replace(/^\/mv\//,'/');
 const material=p.match(/\/files\/materials\/([a-f0-9-]{36})/);if(material)return material[1];
 for(const [pattern,prefix] of [[/\/files\/jobs\/([a-f0-9-]{36})\//,'mv:'],[/\/files\/canvas-edits\/([a-f0-9-]{36})\//,'edit:'],[/\/files\/canvas-audio\/([a-f0-9-]{36})\//,'audio:'],[/\/files\/aliyun-(?:video|image|speech)\/([a-f0-9-]{36})\//,'']]){const m=p.match(pattern);if(m)return prefix+m[1];}
 if(asset.id==='sample')return 'sample';if(/^[a-f0-9-]{36}\.(mp3|wav|m4a|aac|flac|ogg|opus)$/.test(asset.id||''))return 'source:'+asset.id;
 return /^[a-f0-9-]{36}$/.test(asset.id||'')?asset.id:null;
}

/** Generated assets are added to the captured project only; closing does not cancel paid jobs. */
export function mountCanvasMediaPanel({read,configure,toast,generate,getJob,listJobs,importReference,uploadMaterials,onResult}){
 const dialog=document.createElement('dialog');dialog.className='cmedia-dialog';dialog.setAttribute('aria-label','画布媒体生成');document.body.append(dialog);
 let context={},origin=null,jobs=[],current=null,busy=false,loading=false,session=0,timer=null;
 const $=s=>dialog.querySelector(s),kindName=k=>({image:'图片',video:'视频',speech:'语音'})[k];
 function readFields(){if(!$('[name=prompt]'))return;context={...context,prompt:$('[name=prompt]').value,kind:$('[name=kind]').value,ratio:$('[name=ratio]').value,duration:Number($('[name=duration]').value),voice:$('[name=voice]').value};}
 function feedback(message){
  const hint=$('[data-cmedia-feedback]');
  if(!dialog.open||!hint){if(message)toast(message);return;}
  hint.hidden=!message;
  hint.textContent=message||'';
  if(message)hint.scrollIntoView({block:'nearest'});
 }
 function render(){
 const c=context,k=c.kind||'image';dialog.innerHTML=`<header><div><h2>${kindName(k)}生成</h2></div><button data-cmedia="close" aria-label="关闭媒体生成">${icon('close')}</button></header>
 ${c.template?`<p class="cmedia-note">模板：${esc(c.template.name)} · 保留完整参数，由平台处理</p>`:''}
 <div class="cmedia-fields"><label>生成类型<select name="kind"><option value="image" ${k==='image'?'selected':''}>图片</option><option value="video" ${k==='video'?'selected':''}>视频</option><option value="speech" ${k==='speech'?'selected':''}>语音</option></select></label><label>${k==='speech'?'朗读台词':'画面描述'}<textarea name="prompt" rows="4" maxlength="${k==='speech'?1000:12000}" placeholder="${k==='speech'?'输入需要朗读的内容':'描述想生成的画面'}">${esc(c.prompt||'')}</textarea></label><div class="cmedia-row"><label>画幅<select name="ratio" ${k==='speech'?'disabled':''}>${(k==='video'?ratioOptions.filter(r=>!['3:2','2:3'].includes(r)):ratioOptions).map(r=>`<option ${r===(c.ratio||'16:9')?'selected':''}>${r}</option>`).join('')}</select></label><label>时长<select name="duration" ${k!=='video'?'disabled':''}>${Array.from({length:14},(_,i)=>i+2).map(n=>`<option value="${n}" ${n===(c.duration||5)?'selected':''}>${n} 秒</option>`).join('')}</select></label><label>音色<select name="voice" ${k!=='speech'?'disabled':''}>${[['Cherry','芊悦 · 女声'],['Jennifer','詹妮弗 · 女声'],['Ethan','晨煦 · 男声'],['Ryan','甜茶 · 男声']].map(([id,n])=>`<option value="${id}" ${id===(c.voice||'Cherry')?'selected':''}>${n}</option>`).join('')}</select></label></div></div>
 <section class="cmedia-refs"><strong>${k==='video'?'视频首帧':'图片参考'} ${k==='image'?'（最多3张）':'（使用第1张）'}</strong><div>${(c.references||[]).map((r,i)=>`<figure><img src="${esc(localUrl(r.url||r.asset?.url))}" alt="参考${i+1}"><button data-cmedia="remove-ref" data-index="${i}" aria-label="移除参考${i+1}">${icon('close')}</button></figure>`).join('')}<button data-cmedia="upload" ${k==='speech'?'disabled':''}>${icon('upload')}上传参考</button></div><input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden>${k==='video'&&c.references?.length?'<p>首帧按画幅居中裁剪，原图保留</p>':''}</section>
 <p data-cmedia-feedback role="alert" hidden></p>
 <footer><span>${k==='image'?'约 ¥0.20 / 张':k==='video'?(c.references?.length?`约 ¥${(.15*(c.duration||5)).toFixed(2)}`:(c.duration||5)===5?'约 ¥1.20':`约 ¥${(.2+.15*(c.duration||5)).toFixed(2)}，含首帧`):'按文字计费；本轮语音预算 ¥1'}；费用以服务账单为准</span><button class="primary" data-cmedia="generate" ${busy||loading?'disabled':''}>${loading?'正在加载记录…':busy?'正在提交…':current?.status==='ready'?'再生成一版':current?.status==='failed'?'重试生成'+kindName(k):'生成'+kindName(k)}</button></footer>
 <section class="cmedia-progress" aria-live="polite">${current?`<p>${esc(current.message||current.status)}</p>${current.status==='ready'?`<${current.kind==='image'?'img':current.kind==='speech'?'audio':'video'} src="${esc(localUrl(current.url))}" ${current.kind==='image'?'alt="生成图片"':'controls playsinline'}></${current.kind==='image'?'img':current.kind==='speech'?'audio':'video'}><button data-cmedia="apply-current">放入画布</button>`:''}`:''}</section>
 <details class="cmedia-history"><summary>本画布生成记录（${jobs.length}）</summary>${jobs.map(j=>`<article><span>${esc(kindName(j.kind))} · ${esc(j.message||j.status)}</span>${j.status==='ready'?`<button data-cmedia="apply" data-id="${j.id}">放入画布</button>`:''}</article>`).join('')}</details>`;
 }
 function renderStatus(){dialog.setAttribute('aria-busy',String(busy||loading));const fragment=document.createElement('template');fragment.innerHTML=` <section class="cmedia-progress" aria-live="polite">${current?`<p>${esc(current.message||current.status)}</p>${current.status==='ready'?`<${current.kind==='image'?'img':current.kind==='speech'?'audio':'video'} src="${esc(localUrl(current.url))}" ${current.kind==='image'?'alt="生成图片"':'controls playsinline'}></${current.kind==='image'?'img':current.kind==='speech'?'audio':'video'}><button data-cmedia="apply-current">放入画布</button>`:''}`:''}</section>
 <details class="cmedia-history"><summary>本画布生成记录（${jobs.length}）</summary>${jobs.map(j=>`<article><span>${esc(kindName(j.kind))} · ${esc(j.message||j.status)}</span>${j.status==='ready'?`<button data-cmedia="apply" data-id="${j.id}">放入画布</button>`:''}</article>`).join('')}</details>`;for(const selector of ['.cmedia-progress','.cmedia-history']){const old=$(selector),fresh=fragment.content.querySelector(selector);if(old&&fresh&&old.innerHTML!==fresh.innerHTML)old.innerHTML=fresh.innerHTML;}const button=$('[data-cmedia=generate]');if(button){button.disabled=busy||loading;button.textContent=loading?'正在加载记录…':busy?'正在提交…':current?.status==='ready'?'再生成一版':current?.status==='failed'?'重试生成'+kindName(context.kind||'image'):'生成'+kindName(context.kind||'image');}}
 function schedule(){clearTimeout(timer);if(!current||terminal.has(current.status))return;const token=session,id=current.id;timer=setTimeout(async()=>{try{const next=await getJob(id);if(token!==session||origin!==read().id)return;await receive(next); }catch(e){if(token===session&&origin===read().id){feedback(e.message);schedule();}}},2000);}
 async function apply(job){if(job.project_id!==read().id)throw Error('结果已保存在原画布素材库，未放入其他工程');await onResult(job);}
 async function receive(job){if(!job||job.project_id!==origin||origin!==read().id)return;current=job;jobs=[job,...jobs.filter(j=>j.id!==job.id)];if(job.status==='ready')try{await apply(job);}catch(e){feedback(e.message);}if(dialog.open)renderStatus();schedule();}
 async function submit(){if(busy||loading)return;feedback('');readFields();if(!context.prompt?.trim()){$('[name=prompt]').focus();return feedback(context.kind==='speech'?'请先填写台词':'请先填写画面描述');}busy=true;const token=session,c=structuredClone(context),projectId=origin;renderStatus();try{let references=(c.references||[]).map(r=>r.id||r.asset?.id).filter(Boolean);
 if(c.useExampleReferences&&c.template&&!references.length){const count=Math.min(c.kind==='video'?1:3,c.template.references.images.length);for(let i=0;i<count;i++){const r=await importReference({template_id:c.template.id,kind:'image',index:i});if(token!==session||read().id!==projectId)throw Error('工程已切换，示例素材已保存，未提交生成');references.push(r.material.id);}}
 const payload={project_id:projectId,kind:c.kind,prompt:c.prompt,ratio:c.ratio||'16:9',duration:c.duration||5,voice:c.voice||'Cherry',references:c.kind==='speech'?[]:references,node_id:c.node?.id||null,template_id:c.template?.id||null};
 const key=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload))))).map(n=>n.toString(16).padStart(2,'0')).join('');
 if(token!==session||read().id!==projectId)throw Error('工程已切换，未提交生成');
 const stored=read().studio?.canvasMediaRequests||{},previous=stored[key],intentionalNew=previous&&current?.id===previous&&['ready','failed'].includes(current.status)&&!current.retryBlocked,request_id=previous&&!intentionalNew?previous:crypto.randomUUID();
 if(configure({canvasMediaRequests:Object.fromEntries([...Object.entries(stored).filter(([k])=>k!==key).slice(-29),[key,request_id]])},false)===false)throw Error('生成请求尚未保存，未提交付费任务');
 const job=await generate({...payload,request_id});if(token!==session||read().id!==projectId)return;await receive(job);
 }catch(e){if(token===session)feedback(e.message);}finally{if(token===session){busy=false;if(dialog.open)renderStatus();}}}
 dialog.addEventListener('close',()=>{dialog.querySelectorAll('video,audio').forEach(m=>m.pause());});
 dialog.addEventListener('input',e=>{if(e.target.name==='prompt'){readFields();feedback('');}});
 dialog.addEventListener('change',e=>{
  const previousKind=context.kind;
  readFields();
  if(e.target.name==='kind'){
   if((previousKind==='speech')!==(context.kind==='speech')){
    const nextPrompt=context.otherPrompt||'';
    context.otherPrompt=context.prompt;
    context.prompt=nextPrompt;
   }
   context.template=null;context.useExampleReferences=false;if(context.kind==='video'&&['3:2','2:3'].includes(context.ratio))context.ratio='16:9';}if(['kind','ratio','duration'].includes(e.target.name)){render();$(`[name=${e.target.name}]`).focus({preventScroll:true});}});
 dialog.addEventListener('click',e=>{const b=e.target.closest('[data-cmedia]');if(!b)return;const a=b.dataset.cmedia;if(a==='close')return dialog.close();if(a==='generate')return void submit();if(a==='upload')return $('input[type=file]').click();if(a==='remove-ref'){readFields();context.references.splice(Number(b.dataset.index),1);render();return;}if(a==='apply'||a==='apply-current'){const j=a==='apply-current'?current:jobs.find(j=>j.id===b.dataset.id);if(j){current=j;void apply(j).then(()=>{if(dialog.open)renderStatus();}).catch(e=>feedback(e.message));}}});
 dialog.addEventListener('change',async e=>{if(e.target.type!=='file')return;const token=session;try{const items=await uploadMaterials([...e.target.files]);if(token!==session||origin!==read().id)return;readFields();context.references=[...(context.references||[]),...items].slice(0,3);render();}catch(err){if(token===session)feedback(err.message);}});
 return {async open(options={}){session++;clearTimeout(timer);origin=read().id;busy=false;loading=true;context={kind:'image',ratio:read().studio?.ratio||'16:9',duration:5,references:[],...options};if(context.kind==='video'&&['3:2','2:3'].includes(context.ratio)){context.ratio='16:9';toast('当前视频模型支持5种画幅，已选16:9，可在生成前更改');}if(context.template?.type==='video'&&context.template.duration>15)toast('该模板原时长超过15秒，当前先生成15秒镜头，长片可在剪辑中拼接');current=null;jobs=[];render();if(!dialog.open)dialog.showModal();dialog.setAttribute('aria-busy','true');const token=session;try{const loaded=await listJobs();if(token!==session||origin!==read().id)return;readFields();loading=false;jobs=loaded;const pending=jobs.find(j=>!terminal.has(j.status));if(pending)current=pending;else current=jobs.find(j=>j.kind===context.kind&&j.prompt===context.prompt&&j.ratio===context.ratio&&Number(j.duration)===Number(context.duration))||null;renderStatus();schedule();}catch(e){if(token===session){loading=false;renderStatus();feedback(e.message);}}},close(){dialog.close();},destroy(){session++;clearTimeout(timer);dialog.remove();}};
}
