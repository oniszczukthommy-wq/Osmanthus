import {lyricControls} from './studio-lyrics.js';
import {initStemSplitter} from './stem-split.js';
import {initReferenceTrack} from './reference-track.js';
import {createGenerationAutoplay} from './studio-generation-autoplay.js';
import {startPromptSuggestions} from './prompt-suggestions.js';
import {creationProgress,candidateProgress,createBrowserDraft} from './studio-creation-request.js';
import './app.js';
import {openScenes} from './scene-picker.js';
import {createCreationRequestRecovery,generationIsBlocked} from './studio-creation-request.js';
const engine=window.osmanthusEngine,root=document.getElementById('os-mix-28');
const q=s=>root.querySelector(s),all=s=>[...root.querySelectorAll(s)],$=id=>document.getElementById(id);
const songExamples=['写一首关于下班回家路上的温暖民谣','给异地恋写一首轻快的中文流行歌','为生日做一首温柔又有希望的歌','写一首关于青春和朋友的歌'];
const instrumentalExamples=['做一段适合雨天读书的钢琴纯音乐','创作一段温暖放松的木吉他旋律','做一段适合旅行视频的轻快背景音乐'];
const homeSuggestions=startPromptSuggestions($('rs-suno-idea'),songExamples);
const createSuggestions=startPromptSuggestions($('studio-simple-prompt'),songExamples);
const esc=t=>String(t??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clock=n=>Number.isFinite(n)?`${String(Math.floor(n/60))}:${String(Math.floor(n%60)).padStart(2,'0')}`:'—';
const displaySongTitle=t=>String(t??'')
 .replace(/\s*[·•|｜—–-]\s*流式验证\s*$/u,'')
 .replace(/^(?:写|创作)?一首叫《([^》]+)》的[^·\n]+?(?=\s*·|$)/u,'$1').trim();
const statusIsTransient=t=>/^(?:当前歌曲工程已切换|请先等待当前音频操作完成)[。.!！\s]*$/u.test(String(t??'').trim());
const icons=()=>window.lucide?.createIcons({attrs:{width:18,height:18,'stroke-width':1.8}});
const api=async(path,body)=>{
 const mutation=body!==undefined;let response;
 try{response=await fetch(path,mutation?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});}
 catch(error){const cause=error?.name==='TimeoutError'?'请求超时':'网络连接中断';throw Error(mutation?`${cause}，本次请求是否成功暂时无法确认，请先检查原任务，避免重复提交。`:`${cause}，请检查网络或服务状态后重试。`);}
 let data;try{data=await response.json();}
 catch{const e=Error(mutation?'服务返回异常，本次请求是否成功暂时无法确认，请先检查原任务，避免重复提交。':'服务返回异常，请稍后重试。');e.status=response.status;e.responseInvalid=true;throw e;}
 if(!response.ok){const message=typeof data?.error==='string'&&data.error.trim()?data.error:`请求失败 (${response.status})`;const e=Error(message);e.status=response.status;throw e;}
 return data;
};
let page='home',library=[],batches=[],drafts=[],artworks=[],creations=[],player=null,polling=false,creating=false,mode='simple',activeBatchId=null,activeCreationId=null,detailId=null,navigation=0,pendingEditor=null,query='',sort='new',lastLibrary='',lastProject='',lastSelection='',lastSections='',lastHistory='',lastLine=-1;
let instrumental=false,generationAutoplay=null,styleLibrary=null,startingStylePreview=false,styleOptimizationRevision=0;
function pauseStylePreview(){styleLibrary?.pausePreview?.();}
let shareSerial=0,lyricsRequest=null,lyricsBaseline='',lyricsRequestToken=0,creationFormError=null;
const queueOmitted=new Set(),resumingBatches=new Set();
const creationRecovery=createCreationRequestRecovery({api,storage:localStorage,onAccepted:acceptCreationFlow,onChange:renderPendingCreation});
const batchNodes=new Map(),previews=new Map(),favorites=new Set((()=>{try{return JSON.parse(localStorage.getItem('osmanthus-favorites')||'[]');}catch{return [];}})());
const labels={lyrics:'',queued:'',generating:'',partially_available:'可试听',awaiting_selection:'可试听',separating:'',preparing:'',ready:'已完成',error:'创作未完成',preparation_error:'音轨准备失败'};
function status(text,error=false){const node=$('studio-global-status');if(node){node.textContent=text;node.hidden=!error||statusIsTransient(text);node.classList.toggle('error',!!error);}const d=$('studio-dialog-status');if(d&&$('studio-dialog')?.open){d.textContent=text;d.hidden=!error||statusIsTransient(text);}}
async function guarded(fn,scope=null){try{return await fn();}catch(e){if(scope==='creation')creationFormError=e.message;status(e.message,true);return null;}}
function clearCreationFormError(){if(!creationFormError)return;for(const id of ['studio-global-status','studio-dialog-status']){const node=$(id);if(node?.textContent===creationFormError){node.textContent='';node.hidden=true;node.classList.remove('error');}}creationFormError=null;}
function closeDrawers(){all('.studio-drawer').forEach(e=>e.hidden=true);for(const key of ['queue','details-toggle'])q('#studio-player [data-player="'+key+'"]')?.setAttribute('aria-expanded','false');root.classList.remove('has-detail-drawer','has-queue-drawer');}
function navigate(next,{keepPending=false}={}){if(next!=='home')pauseStylePreview();status('',false);creationFormError=null;navigation++;if(!keepPending)pendingEditor=null;page=next;closeDrawers();$('studio-dialog')?.close();root.classList.remove('is-home','is-library','is-create','is-editor','is-detail','is-stems');root.classList.add('is-'+next);const home=next==='home'||next==='library';q('[data-studio-home]').hidden=!home;q('[data-studio-create]').hidden=next!=='create';q('[data-studio-editor]').hidden=next!=='editor';const stems=q('[data-studio-stems]');if(stems)stems.hidden=next!=='stems';const detail=q('[data-studio-detail]');if(detail)detail.hidden=next!=='detail';q('.rs-hero').hidden=next==='library';q('.tl-library').hidden=next!=='library';all('[data-studio-nav]').forEach(b=>{b.setAttribute('aria-current',b.dataset.studioNav===next?'page':'false');b.setAttribute('aria-pressed',String(b.dataset.studioNav===next));});window.scrollTo({top:0,behavior:'instant'});}
function home(libraryOnly=false){navigate(libraryOnly?'library':'home');if(!libraryOnly)q('.tl-library').hidden=true;renderLibrary();}
function showCreate(){navigate('create');setMode(mode);renderBatches();}
function setMode(next){const nextMode=next==='advanced'?'advanced':'simple';if(nextMode!==mode)styleOptimizationRevision++;if(nextMode==='advanced'&&mode==='simple'&&!$('studio-custom-style').value.trim())$('studio-custom-style').value=$('studio-simple-prompt').value;mode=nextMode;all('[data-create-mode]').forEach(b=>{b.setAttribute('aria-selected',String(b.dataset.createMode===mode));b.classList.toggle('is-active',b.dataset.createMode===mode);});const simple=q('[data-create-simple]'),advanced=q('[data-create-advanced]');if(simple)simple.hidden=mode!=='simple';if(advanced)advanced.hidden=mode!=='advanced';updateGenerateButton();}
function songMetadata(id){const song=library.find(s=>s.id===id)||batches.flatMap(b=>b.candidates.map(c=>({...c,lyrics:b.lyrics,style:b.style,voice:b.voice,instrumental:!!b.instrumental,batch_id:b.id}))).find(s=>s.id===id)||null;return song?{...song,favorite:favorites.has(id),cover_url:song.cover_url||artworks.find(a=>a.project_id===id&&a.stage==='ready')?.cover_url||null}:null;}
function songCover(song){return song?.cover_url?`<img src="${esc(song.cover_url)}" alt="${esc(displaySongTitle(song.title))}的封面" loading="lazy">`:'<i data-lucide="music-2" aria-hidden="true"></i>';}
function applyFavoriteState(){for(const b of all('[data-song-favorite]')){const active=favorites.has(b.dataset.songFavorite);b.setAttribute('aria-pressed',String(active));b.setAttribute('aria-label',(active?'取消喜欢':'喜欢')+(songMetadata(b.dataset.songFavorite)?.title||'歌曲'));}}
function saveFavorites(){localStorage.setItem('osmanthus-favorites',JSON.stringify([...favorites]));for(const song of library)song.favorite=favorites.has(song.id);lastLibrary='';renderLibrary();applyFavoriteState();player?.sync();}
function toggleFavorite(id){favorites.has(id)?favorites.delete(id):favorites.add(id);saveFavorites();if(detailId===id)renderDetail();}
function applyPlaybackState(state){if(!state)return;for(const e of all('[data-song-row],[data-candidate-card]')){const id=e.dataset.songRow||e.dataset.candidateCard,active=id===state.id&&state.playing;e.classList.toggle('is-playing',active);const b=e.querySelector('[data-song-play]');if(b&&b.getAttribute('aria-pressed')!==String(active)){b.setAttribute('aria-pressed',String(active));b.setAttribute('aria-label',(active?'暂停':'播放')+(songMetadata(id)?.title||'歌曲'));b.innerHTML='<i data-lucide="'+(active?'pause':'play')+'"></i>'+(e.dataset.candidateCard||e.classList?.contains?.('studio-workspace-song')?'<span>'+(active?'暂停':'试听')+'</span>':'');}}
 for(const b of all('[data-detail-play]')){const active=b.dataset.songPlay===state.id&&state.playing;if(b.getAttribute('aria-pressed')!==String(active)){b.setAttribute('aria-pressed',String(active));b.setAttribute('aria-label',(active?'暂停':'播放')+(songMetadata(b.dataset.songPlay)?.title||'歌曲'));b.title=active?'暂停':'播放';b.innerHTML='<i data-lucide="'+(active?'pause':'play')+'"></i>';}}
}
async function playSong(id){if(player.state.id===id&&player.state.playing)player.pause();else await player.playSong(id);}
function renderLibrary(){let songs=library.filter(s=>(s.title+' '+(s.style||'')+' '+(s.lyrics||'')).toLowerCase().includes(query.toLowerCase()));if(sort==='old')songs=[...songs].reverse();if(sort==='favorite')songs=songs.filter(s=>favorites.has(s.id));const key=JSON.stringify([query,sort,library.length,songs.map(s=>[s.id,s.title,s.duration,s.project_ready,s.cover_url,s.favorite,s.stage])]);if(key===lastLibrary)return;lastLibrary=key;
 q('.tl-count').textContent=`${songs.length} 首歌曲`;q('.tl-empty').hidden=songs.length>0;const emptyTitle=q('.tl-empty p'),emptyHint=q('.tl-empty span');if(emptyTitle)emptyTitle.textContent=!library.length?'你的音乐会出现在这里':query?'没有找到匹配的歌曲':sort==='favorite'?'还没有喜欢的歌曲':'暂无可显示的歌曲';if(emptyHint)emptyHint.textContent=!library.length?'从一个想法开始，创作第一首歌':query?'试试其他关键词，或清除搜索内容。':sort==='favorite'?'点击歌曲旁的喜欢按钮，收藏喜欢的作品。':'稍后再来查看。';q('.tl-rows').innerHTML=songs.map(s=>`<article class="studio-library-row" data-song-row="${esc(s.id)}" data-project="${esc(s.id)}"><div class="studio-library-cover"><button class="studio-song-cover" data-song-detail="${esc(s.id)}" aria-label="查看${esc(s.title)}">${songCover(s)}</button><button class="studio-row-play" data-song-play="${esc(s.id)}" aria-label="播放${esc(s.title)}" aria-pressed="false"><i data-lucide="play"></i></button><time>${clock(s.duration)}</time></div><div class="studio-song-info"><button class="studio-song-title" data-song-detail="${esc(s.id)}">${esc(s.title)}</button><small data-length="${clock(s.duration)}" title="${esc(s.style||'')}">${esc((s.style||'中文歌曲').split(/[，。；\n,]/,1)[0].trim()||'中文歌曲')}</small><div class="studio-row-actions"><button data-song-favorite="${esc(s.id)}" aria-label="${s.favorite?'取消喜欢':'喜欢'}${esc(s.title)}" aria-pressed="${s.favorite}"><i data-lucide="heart"></i></button><button data-share-project="${esc(s.id)}" aria-label="分享${esc(s.title)}"><i data-lucide="share-2"></i><span>分享</span></button><button data-project-open="${esc(s.id)}" title="在Studio打开">Studio</button><button data-visualize="${esc(s.id)}" title="音乐可视化" aria-label="可视化 ${esc(s.title)}"><i data-lucide="audio-lines"></i></button></div></div><button data-song-more="${esc(s.id)}" aria-label="${esc(s.title)}更多操作" title="歌曲操作" aria-haspopup="dialog"><i data-lucide="square-menu"></i></button></article>`).join('');applyPlaybackState(player?.state);icons();}
function ensureBatch(batch){let el=batchNodes.get(batch.id);if(el)return el;el=document.createElement('section');el.className='studio-batch';el.dataset.batch=batch.id;el.innerHTML='<div class="studio-batch-heading"><h3></h3><p data-batch-status class="studio-status"></p><button type="button" data-batch-resume hidden>恢复创作</button></div><div class="studio-candidates"></div>';el.querySelector('[data-batch-resume]').onclick=()=>guarded(()=>resumeCreation(batch.id));$('studio-batches').prepend(el);batchNodes.set(batch.id,el);return el;}
function renderWorkspaceLegacy(){let mount=$('studio-workspace-legacy');if(!mount){mount=document.createElement('section');mount.id='studio-workspace-legacy';$('studio-batches').append(mount);}const songs=library.filter(s=>!s.batch_id),key=JSON.stringify(songs.map(s=>[s.id,s.cover_url,s.title,s.duration,s.favorite]));if(mount.dataset.key===key)return;mount.dataset.key=key;mount.innerHTML=songs.map(s=>`<article class="studio-song-option studio-workspace-song" data-song-row="${esc(s.id)}" data-search-title="${esc(s.title)}"><div class="studio-candidate-heading"><div class="studio-candidate-art">${songCover(s)}</div><div class="studio-candidate-copy"><button class="studio-song-title" data-song-detail="${s.id}">${esc(s.title)}</button><small title="${esc(s.style||'')}">${esc((s.style||'中文歌曲').split(/[，。；\n,]/,1)[0].trim()||'中文歌曲')}</small><p class="studio-status">${clock(s.duration)}</p></div><button data-song-more="${s.id}" aria-label="歌曲更多操作"><i data-lucide="square-menu"></i></button></div><div class="studio-candidate-actions"><button data-song-play="${s.id}" aria-label="播放${esc(s.title)}" aria-pressed="false"><i data-lucide="play"></i><span>试听</span></button><button data-song-favorite="${s.id}" aria-label="喜欢歌曲"><i data-lucide="heart"></i></button><button data-share-project="${s.id}" aria-label="分享${esc(s.title)}" title="分享"><i data-lucide="share-2"></i><span>分享</span></button><button data-project-open="${s.id}">打开 Studio</button></div></article>`).join('');}
function orderWorkspace(){const holder=$('studio-batches'),old=$('studio-batch-sort')?.value==='old';const created=id=>Number(batches.find(b=>b.id===id)?.created_at||creations.find(c=>c.id===id)?.created_at||0);for(const [id,node] of [...batchNodes].sort(([a],[b])=>old?created(a)-created(b):created(b)-created(a)))holder.append(node);if($('studio-workspace-legacy'))holder.append($('studio-workspace-legacy'));}
function filterWorkspace(){const text=$('studio-batch-search')?.value.trim().toLowerCase()||'';for(const [id,node] of batchNodes){const batch=batches.find(b=>b.id===id)||creations.find(c=>c.id===id)?.input;node.hidden=!!text&&!((batch?.title||'')+' '+(batch?.lyrics||'')).toLowerCase().includes(text);}for(const row of all('[data-search-title]'))row.hidden=!!text&&!row.dataset.searchTitle.toLowerCase().includes(text);}
function candidatePresentation(candidate,batch){
 const selected=!!candidate.id&&batch.selected_candidate_id===candidate.id;
 const media=candidate.media||{};
 const canPlay=!!(media.complete||media.preview_complete||media.stream);
 const canChoose=!!candidate.can_select&&batch.stage!=='preparing';
 let hint='';
 if(!['error','paused'].includes(candidate.stage)){if(canPlay&&!candidate.can_select)hint='已可试听，完整版本准备中';else if(candidate.can_select)hint='完整版本已就绪';}
 return {selected,canPlay,canChoose,hint,action:selected?'进入 Studio':'选择并编辑',actionHint:canChoose?(selected?'进入已选择版本的 Studio':'选择此版本并准备编辑'):(batch.stage==='preparing'?'正在准备音轨，请稍候':'完整版本准备好后可选择')};
}
function renderBatches(){const shown=[...batches,...creations.filter(c=>!c.batch&&!batches.some(b=>b.id===c.id)).map(c=>({id:c.id,title:c.input?.title||'未完成的歌曲',stage:c.stage,error:c.error,candidates:[],can_resume_batch:c.can_resume}))];const shownIds=new Set(shown.map(b=>b.id));for(const [id,node] of batchNodes){if(!shownIds.has(id)){node.remove();batchNodes.delete(id);}}for(const batch of shown){const el=ensureBatch(batch);el.hidden=false;el.querySelector('h3').textContent=displaySongTitle(batch.title)||'新歌曲';el.querySelector('[data-batch-status]').textContent=creationProgress(batch,{compact:true});const resume=el.querySelector('[data-batch-resume]');resume.hidden=!batch.can_resume_batch;resume.disabled=resumingBatches.has(batch.id);const currentIds=new Set(batch.candidates.map(c=>c.id));for(const oldCard of el.querySelectorAll?.('[data-candidate-card]')||[])if(!currentIds.has(oldCard.dataset.candidateCard))oldCard.remove();for(const candidate of batch.candidates){const song=songMetadata(candidate.id)||candidate;let card=el.querySelector(`[data-candidate-card="${candidate.id}"]`);if(!card){card=document.createElement('article');card.className='studio-song-option';card.dataset.candidateCard=candidate.id;card.innerHTML=`<div class="studio-candidate-heading"><div class="studio-candidate-art"></div><div class="studio-candidate-copy"><button class="studio-song-title" data-song-detail="${candidate.id}"></button><div class="studio-version-line"><small data-candidate-label></small><span class="studio-version-selected" data-candidate-selected hidden>已选择</span></div><p data-candidate-ready class="studio-version-ready"></p><p data-candidate-status class="studio-status"></p></div><button data-song-more="${candidate.id}" aria-label="歌曲更多操作"><i data-lucide="square-menu"></i></button></div><div class="studio-candidate-actions"><button class="studio-candidate-play" data-song-play="${candidate.id}" aria-label="试听歌曲" aria-pressed="false"><i data-lucide="play"></i><span>试听</span></button><button data-song-favorite="${candidate.id}" aria-label="喜欢歌曲"><i data-lucide="heart"></i></button><button data-share-project="${candidate.id}" aria-label="分享版本" title="分享"><i data-lucide="share-2"></i><span>分享</span></button><button class="studio-candidate-select" data-project-open="${candidate.id}">选择此版本并编辑</button></div><p data-candidate-error class="studio-status"></p><button data-resume hidden>恢复生成</button><button data-retry hidden>重新生成这一首</button>`;card.querySelector('[data-resume]').onclick=()=>guarded(async()=>{await api(`/api/generation/batches/${batch.id}/resume`,{});await refresh();});card.querySelector('[data-retry]').onclick=()=>guarded(async()=>{const key='osmanthus-retry-'+candidate.id;const request_id=localStorage.getItem(key)||crypto.randomUUID();localStorage.setItem(key,request_id);await api(`/api/generation/batches/${batch.id}/candidates/${candidate.id}/retry`,{request_id});localStorage.removeItem(key);await refresh();});el.querySelector('.studio-candidates').append(card);}
 const view=candidatePresentation(candidate,batch);card.querySelector('[data-candidate-selected]').hidden=!view.selected;card.querySelector('[data-candidate-ready]').textContent=candidate.can_select?'':view.hint;const choose=card.querySelector('[data-project-open]');choose.textContent=view.action;choose.title=view.actionHint;card.classList.toggle('is-selected-version',view.selected);const art=card.querySelector('.studio-candidate-art'),coverKey=song.cover_url||'';if(art.dataset.cover!==coverKey){art.dataset.cover=coverKey;art.innerHTML=songCover(song);}card.querySelector('.studio-song-title').textContent=displaySongTitle(batch.title);card.querySelector('[data-candidate-label]').textContent=candidate.label;card.querySelector('[data-candidate-status]').textContent=candidateProgress(candidate,labels[candidate.stage]??'')+(candidate.duration_seconds?' · '+clock(candidate.duration_seconds):'')+(candidate.duration_check?.status==='outside_target'?' · 超出目标时长':'');card.querySelector('[data-candidate-error]').textContent=candidate.pipeline_error||candidate.error||'';card.querySelector('[data-song-play]').disabled=!view.canPlay;card.classList.toggle('is-song-loading',!candidate.media.complete&&!candidate.media.preview_complete&&!candidate.media.stream&&!['error','ready'].includes(candidate.stage));choose.disabled=!view.canChoose;card.querySelector('[data-resume]').hidden=!candidate.can_resume;card.querySelector('[data-retry]').hidden=!candidate.can_retry_generation;player?.registerPreviewSong?.(song);
 }}renderWorkspaceLegacy();orderWorkspace();filterWorkspace();applyFavoriteState();applyPlaybackState(player?.state);const holder=$('studio-batches');holder.classList.toggle('is-empty',!shown.length&&!library.length);const empty=q('[data-create-results-empty]');if(empty)empty.hidden=!!library.length||shown.some(b=>!activeBatchId||b.id===activeBatchId);icons();}
async function refresh(){if(polling)return;polling=true;try{const [br,jr,ar,cr,dr]=await Promise.all([api('/api/generation/batches'),api('/api/generation/jobs'),api('/api/artwork/jobs').catch(()=>({jobs:[]})),api('/api/creation/jobs').catch(()=>({jobs:[]})),api('/api/generation/drafts')]);batches=br.batches;artworks=ar.jobs||[];creations=cr.requests||cr.jobs||[];drafts=dr.drafts||[];if(typeof renderReviewRecovery==='function')renderReviewRecovery();const activeDraft=drafts.find(d=>d.id===lyricDraftId);if(activeDraft&&$('studio-dialog')?.open&&$('studio-lyric-approval')&&!$('studio-lyric-approval').hidden&&!draftConfirming)showDraftReview(activeDraft);const candidates=batches.flatMap(b=>b.candidates.map(c=>({...c,batch_id:b.id,lyrics:c.lyrics||b.lyrics,style:b.style,voice:b.voice,instrumental:!!b.instrumental})));const songs=[...(jr.stem_projects||[]),...jr.jobs].filter(j=>j.download_ready||j.project_ready).map(j=>({...j,...candidates.find(c=>c.id===j.id),duration:j.duration_seconds}));const current=engine.getProject();if(current&&!current.empty){let i=songs.findIndex(s=>s.id===current.id);const item={...(songs[i]||{}),...current,project_ready:true};if(i>=0)songs[i]=item;else songs.unshift(item);}library=songs.map(s=>({...s,title:displaySongTitle(s.title),cover_url:artworks.find(a=>a.project_id===s.id&&a.stage==='ready')?.cover_url||null,favorite:favorites.has(s.id),media:s.media||{complete:s.download_ready?`/api/generation/media/${s.id}/complete`:null}}));for(const song of library)player?.registerPreviewSong?.(song);renderLibrary();renderBatches();if(activeDraft&&!activeCreationId){if(activeDraft.batch_id)activeBatchId=activeDraft.batch_id;const currentBatch=batches.find(b=>b.id===activeDraft.batch_id);$('studio-create-status').textContent=activeDraft.stage==='ready'?'':activeDraft.stage==='confirmed'&&currentBatch?creationProgress(currentBatch):draftProgress(activeDraft);}const flow=creations.find(c=>c.id===activeCreationId);if(flow){activeBatchId=flow.batch_id;const n=$('studio-create-status');n.textContent=creationProgress(flow);if(flow.error)n.classList.add('error');else n.classList.remove('error');}if(detailId)renderDetail(false);root.dispatchEvent(new CustomEvent('osmanthus:catalog'));void generationAutoplay?.observe(batches);if(pendingEditor&&pendingEditor.epoch===navigation&&library.some(s=>s.id===pendingEditor.id&&s.stage==='error')){
  const failed=library.find(s=>s.id===pendingEditor.id);pendingEditor=null;
  status(failed.pipeline_error||failed.error||'音轨准备未完成，请稍后恢复。',true);
 }if(pendingEditor&&pendingEditor.epoch===navigation&&library.find(s=>s.id===pendingEditor.id)?.project_ready){const request=pendingEditor;pendingEditor=null;await activateEditor(request.id,request.epoch);}}catch(e){status(e.message,true);}finally{polling=false;}}
function creationBody(){const prompt=$('studio-simple-prompt').value.trim();if(instrumental){const brief=(mode==='advanced'?$('studio-custom-style').value.trim():prompt)||prompt;if(brief.length<3)throw Error('请描述至少3个字的纯音乐风格或创作想法。');return{mode,instrumental:true,prompt:brief,style:mode==='advanced'?$('studio-custom-style').value.trim()||'流行器乐':'流行器乐',...($('studio-custom-title').value.trim()?{title:$('studio-custom-title').value.trim()}:{})};}if(mode==='simple'){if(prompt.length<3)throw Error('创作描述至少需要3个字。');return{mode:'simple',prompt};}const lyrics=$('studio-custom-lyrics').value.trim();if(!lyrics)throw Error('请填写歌词，或使用 AI 写词后再生成。');return{mode:'advanced',prompt:prompt||'根据歌词创作歌曲',lyrics,style:$('studio-custom-style').value.trim()||'中文流行',voice:$('studio-custom-voice').value.trim(),title:$('studio-custom-title').value.trim()};}
function setInstrumental(value){if(instrumental!==!!value)styleOptimizationRevision++;instrumental=!!value;root.classList.toggle('is-instrumental-create',instrumental);if($('studio-reopen-lyrics'))renderReviewRecovery();all('[data-instrumental-toggle]').forEach(b=>b.setAttribute('aria-checked',String(instrumental)));const examples=instrumental?instrumentalExamples:songExamples;homeSuggestions.setExamples(examples,instrumental?'描述纯音乐的风格、情绪与配器…':'描述你想创作的歌曲');createSuggestions.setExamples(examples,instrumental?'描述纯音乐的风格、情绪与配器…':'描述你想创作的歌曲：主题、情绪、风格和声音…');updateGenerateButton();}
function acceptCreationFlow(flow){
 activeCreationId=flow.id;activeBatchId=flow.batch_id;generationAutoplay?.arm(flow.batch_id);
 const i=creations.findIndex(c=>c.id===flow.id);if(i>=0)creations[i]=flow;else creations.unshift(flow);
 if(flow.batch){const n=batches.findIndex(b=>b.id===flow.batch.id);if(n>=0)batches[n]=flow.batch;else batches.unshift(flow.batch);}
 renderBatches();
}
function renderPendingCreation(){
 let panel=$('studio-pending-creation');const state=creationRecovery.state;
 if(!panel){panel=document.createElement('div');panel.id='studio-pending-creation';panel.className='studio-status';panel.setAttribute('role','status');panel.innerHTML='<p data-pending-message></p><button type="button" data-pending-check>检查上一次提交</button> <button type="button" data-pending-continue>继续上次生成（可能消耗额度）</button> <button type="button" data-pending-cancel>取消未接受的请求</button>';$('studio-create-status').after(panel);
  panel.querySelector('[data-pending-check]').onclick=()=>guarded(async()=>{await creationRecovery.inspect();await refresh();},'creation');
  panel.querySelector('[data-pending-continue]').onclick=()=>guarded(async()=>{await creationRecovery.continue();await refresh();},'creation');
  panel.querySelector('[data-pending-cancel]').onclick=()=>guarded(async()=>{await creationRecovery.cancel();await refresh();},'creation');}
 panel.hidden=!state.pending;panel.querySelector('[data-pending-message]').textContent=state.message||'上一次生成结果尚未确认，请先检查，避免重复提交。';
 for(const button of panel.querySelectorAll('button'))button.disabled=state.working||!!state.pending?.invalid;
 panel.querySelector('[data-pending-continue]').hidden=state.phase!=='missing';panel.querySelector('[data-pending-cancel]').hidden=state.phase!=='missing';
 let homeNotice=$('studio-home-pending-creation');const homeAnchor=q('[data-rs-home-note]');if(!homeNotice&&homeAnchor){homeNotice=document.createElement('p');homeNotice.id='studio-home-pending-creation';homeNotice.className='studio-status';homeNotice.append('上一次生成结果尚未确认。 ');const open=document.createElement('button');open.type='button';open.textContent='进入创作页检查';open.onclick=showCreate;homeNotice.append(open);homeAnchor.after(homeNotice);}if(homeNotice)homeNotice.hidden=!state.pending;
 updateGenerateButton();
}
function updateGenerateButton(){
 const recovering=creationRecovery.state.working;
 const blocked=generationIsBlocked({creating,lyricsRequest,recovering})||!!creationRecovery.state.pending;
 const b=$('studio-generate-song');b?.setAttribute?.('aria-busy',String(blocked));q('[data-rs="create"]')?.setAttribute?.('aria-busy',String(blocked));if(b)b.textContent=instrumental?'生成纯音乐':mode==='simple'?(globalThis.OsmanthusMusic?.fields().provider==='bailian'?'生成歌曲':'生成歌词'):'核对歌词';if(b)b.disabled=blocked||(instrumental?($('studio-simple-prompt').value.trim()||$('studio-custom-style').value.trim()).length<3:mode==='simple'?$('studio-simple-prompt').value.trim().length<3:!$('studio-custom-lyrics').value.trim());all('[data-instrumental-toggle]').forEach(b=>b.disabled=blocked);const homeCreate=q('[data-rs="create"]');if(homeCreate){const label=instrumental?'生成纯音乐':'生成歌词';homeCreate.setAttribute('aria-label',label);homeCreate.title=label;homeCreate.disabled=blocked;}
 const writer=$('studio-write-lyrics');if(writer){writer.disabled=blocked;writer.setAttribute?.('aria-busy',String(!!lyricsRequest));}
}
async function resumeCreation(id){
 if(resumingBatches.has(id))return;if(lyricsRequest)throw Error('请等待歌词写作完成。');
 resumingBatches.add(id);renderBatches();
 try{const flow=creations.find(c=>c.id===id);if(flow){acceptCreationFlow(await api('/api/creation/jobs/'+id+'/resume',{}));}else await api('/api/generation/batches/'+id+'/resume',{});await refresh();}
 finally{resumingBatches.delete(id);renderBatches();}
}
let lyricDraftId=localStorage.getItem('osmanthus-active-lyric-draft'),draftReview=null,draftConfirming=false,draftReviewKey='';
function draftProgress(d){return d.stage==='error'?d.error||'歌词准备未完成':d.stage==='writing'?'正在准备歌词…':d.stage==='ready'?'请核对并确认歌词':d.stage==='confirmed'&&batches.find(b=>b.id===d.batch_id)?creationProgress(batches.find(b=>b.id===d.batch_id)):'';}
function showDraftReview(d){
 if(draftReview?.id===d.id&&(d.version<draftReview.version||draftReview.stage==='confirmed'&&d.stage!=='confirmed'))return;
 if(typeof preserveChangedReview==='function'&&preserveChangedReview(d))return;
 draftReview=d;
 const key=[d.id,d.version,d.stage].join('|'),box=ensureDialogSection('lyric-approval','studio-lyric-approval');
 if(draftReviewKey!==key){
  draftReviewKey=key;
  box.innerHTML='<label class="studio-create-label" for="studio-review-title">歌名</label><input id="studio-review-title" maxlength="120"><label class="studio-create-label" for="studio-review-lyrics">歌词</label><textarea id="studio-review-lyrics" rows="16" maxlength="5000" style="width:100%;min-height:300px"></textarea><p class="studio-status studio-review-cost"></p><p id="studio-review-status" class="studio-status" role="status"></p><div class="studio-candidate-actions"><button id="studio-confirm-lyrics" class="rs-primary"><i data-lucide="audio-lines"></i>确认并生成两版</button><button id="studio-resume-lyrics" class="rs-outline">重试歌词准备</button></div>';
  $('studio-review-title').value=d.title||'';$('studio-review-lyrics').value=d.lyrics||'';
  if(d.provider==='bailian'){
   $('studio-review-title').maxLength=50;
   box.querySelector('.studio-status').textContent=window.OsmanthusMusic.confirmation(d);
  }else if(d.reference){
   const notice=box.querySelector('.studio-status');
   notice.textContent='上传《'+d.reference.name+'》至音潮 V3.5　相似度 '+d.reference.similarity+'　消耗 2 次额度。';
   $('studio-review-lyrics').maxLength=3000;
  }
  if(typeof restoreLyricReviewDraft==='function')restoreLyricReviewDraft(d);
  for(const id of ['studio-review-title','studio-review-lyrics'])$(id).disabled=d.stage!=='ready';
  $('studio-confirm-lyrics').onclick=()=>guarded(confirmLyricDraft,'creation');
  $('studio-resume-lyrics').onclick=()=>guarded(async()=>{showDraftReview(await api('/api/generation/drafts/'+d.id+'/resume',{}));});
 }
 box.setAttribute?.('aria-busy',String(d.stage==='writing'));
 const unavailable=globalThis.window?.OsmanthusMusic?.configured?.(d.provider)===false;
 $('studio-review-status').textContent=unavailable&&d.stage==='ready'?'当前模型尚未配置，请返回选择其他模型':d.generation_error||draftProgress(d);
 $('studio-confirm-lyrics').disabled=unavailable||draftConfirming||!d.can_confirm;
 $('studio-resume-lyrics').hidden=!d.can_resume;
 dialog('lyric-approval');
}
async function confirmLyricDraft(){
 if(!draftReview||draftConfirming||globalThis.window?.OsmanthusMusic?.configured?.(draftReview.provider)===false)return;const originalId=draftReview.id;draftConfirming=true;$('studio-confirm-lyrics').disabled=true;
 for(const id of ['studio-review-title','studio-review-lyrics'])if($(id))$(id).disabled=true;
 const isCurrent=()=>draftReview?.id===originalId;
 const reviewVisible=()=>isCurrent()&&$('studio-dialog')?.open&&$('studio-lyric-approval')&&!$('studio-lyric-approval').hidden;
 try{
  let saved=draftReview;
  if(saved.stage==='ready')saved=await api('/api/generation/drafts/'+saved.id+'/save',{version:saved.version,title:$('studio-review-title').value,lyrics:$('studio-review-lyrics').value,style:saved.style,voice:saved.voice});
  if(isCurrent()){draftReview=saved;draftReviewKey=[saved.id,saved.version,saved.stage].join('|');if(typeof rebindLyricReviewDraft==='function')rebindLyricReviewDraft(saved);}
  const result=await api('/api/generation/drafts/'+saved.id+'/confirm',{version:saved.version,fingerprint:saved.fingerprint});
  if(isCurrent()){if(reviewVisible())$('studio-dialog').close();draftReview=result.draft;draftReviewKey=[result.draft.id,result.draft.version,result.draft.stage].join('|');}
  if(typeof page!=='undefined'&&page==='home')showCreate();
  activeCreationId=null;activeBatchId=result.batch.id;generationAutoplay?.arm(result.batch.id);
  await refresh();$('studio-create-status').textContent=creationProgress(result.batch);renderBatches();
 }catch(error){if(reviewVisible()&&$('studio-review-status'))$('studio-review-status').textContent=error.message;throw error;}
 finally{draftConfirming=false;if(isCurrent()){if($('studio-confirm-lyrics'))$('studio-confirm-lyrics').disabled=!draftReview.can_confirm||globalThis.window?.OsmanthusMusic?.configured?.(draftReview.provider)===false;for(const id of ['studio-review-title','studio-review-lyrics'])if($(id))$(id).disabled=draftReview.stage!=='ready';}}
}
async function generate(fromHome=false,homeRequest=null){
 if(creating)return;if(lyricsRequest)throw Error('请等待歌词写作完成。');
 if(fromHome){const idea=$('rs-suno-idea').value.trim();if(!idea)throw Error('先描述你想创作的歌曲。');$('studio-simple-prompt').value=idea;setMode('simple');showCreate();}
 const payload=homeRequest||creationBody(),key='osmanthus-pending-lyric-start';let pending;creating=true;updateGenerateButton();$('studio-create-status').textContent='';
 try{
  if(creationRecovery.state.pending){
   const previous=await creationRecovery.inspect();
   const resolved=previous.kind==='missing'?await creationRecovery.cancel():previous;
   if(resolved.kind==='accepted'){await refresh();return;}
   if(resolved.kind!=='cancelled'&&resolved.kind!=='none')throw Error('上一次创作结果尚未确认，请稍后重试。');
  }
  pending=JSON.parse(localStorage.getItem(key)||'null');
  if(!pending){
   if(!window.OsmanthusMusic)throw Error('音乐模型未加载，请刷新后重试。');
   Object.assign(payload,window.OsmanthusMusic.fields());
   if(typeof referenceTrack!=='undefined')Object.assign(payload,await referenceTrack.prepareAll(!!payload.instrumental));
  }
  if(!pending&&(payload.instrumental||(payload.provider==='bailian'&&!payload.lyrics))){
   if(!await window.OsmanthusMusic.confirm(payload))return;
   payload.confirm_generation=true;
   const result=await creationRecovery.start(payload);if(result.kind==='accepted'){if(homeRequest&&page==='home')showCreate();lyricDraftId=null;localStorage.removeItem('osmanthus-active-lyric-draft');acceptCreationFlow(result.flow);await refresh();$('studio-create-status').textContent=creationProgress(result.flow);}return;}
  if(!pending){pending={request_id:crypto.randomUUID(),...payload};localStorage.setItem(key,JSON.stringify(pending));}
  const draft=await api('/api/generation/drafts',pending);
  activeCreationId=null;lyricDraftId=draft.id;localStorage.setItem('osmanthus-active-lyric-draft',draft.id);localStorage.removeItem(key);
  const index=drafts.findIndex(x=>x.id===draft.id);if(index>=0)drafts[index]=draft;else drafts.unshift(draft);
  showDraftReview(draft);
  if(draft.stage==='writing'&&draft.lyrics)void refresh();
 }catch(error){if(error.status===422&&!error.responseInvalid&&pending&&localStorage.getItem(key)===JSON.stringify(pending))localStorage.removeItem(key);$('studio-create-status').textContent=error.message;throw error;}
 finally{creating=false;updateGenerateButton();}
}

async function writeLyrics(){if(lyricsRequest)return;if(creating||creationRecovery.state.pending||creationRecovery.state.working)throw Error('请先处理当前创作请求。');const instruction=$('studio-lyric-instruction')?.value.trim()||$('studio-simple-prompt').value.trim();if(!instruction)throw Error('先描述歌词的主题或修改方向。');const token=++lyricsRequestToken;lyricsBaseline=$('studio-custom-lyrics').value;const request_id=crypto.randomUUID();lyricsRequest=request_id;updateGenerateButton();$('studio-custom-lyrics').readOnly=true;if($('studio-lyrics-expand'))$('studio-lyrics-expand').disabled=true;$('studio-write-lyrics').disabled=true;$('studio-create-status').textContent='';try{let draft=await api('/api/creation/lyrics',{request_id,brief:instruction,style:$('studio-custom-style').value.trim()||'中文流行',voice:$('studio-custom-voice').value.trim()||'自然清晰的演唱',lyrics:lyricsBaseline});const deadline=Date.now()+180000;while(draft.stage==='writing'){if(Date.now()>deadline)throw Error('歌词仍在准备，请稍后重试。');await new Promise(r=>setTimeout(r,900));draft=await api('/api/generation/drafts/'+draft.id);}if(token!==lyricsRequestToken)return;if(draft.stage!=='ready')throw Error(draft.error||'歌词生成未完成。');if($('studio-custom-lyrics').value!==lyricsBaseline)throw Error('写词期间内容已修改，新结果已保留，请先保存当前歌词。');$('studio-custom-lyrics').value=draft.lyrics;if(!$('studio-custom-title').value.trim())$('studio-custom-title').value=draft.title;$('studio-create-status').textContent='歌词已写好，可编辑后点击创作。';}finally{lyricsRequest=null;$('studio-custom-lyrics').readOnly=false;if($('studio-lyrics-expand'))$('studio-lyrics-expand').disabled=false;$('studio-write-lyrics').disabled=false;updateGenerateButton();}}
let editorLoadingToken=0;
function editorLoading(show,id,token){let panel=$('studio-song-loading');if(!panel){panel=document.createElement('section');panel.id='studio-song-loading';panel.className='studio-song-loading';panel.setAttribute('role','status');panel.setAttribute('aria-live','polite');panel.innerHTML='<div class="studio-song-loading-card"><span class="sp-loading-spinner" aria-hidden="true"></span><h2>正在加载歌曲</h2><p data-editor-loading-title></p><small>正在准备音轨，完成后进入 Studio</small><button type="button">取消</button></div>';panel.hidden=true;panel.querySelector('button').onclick=()=>{navigation++;editorLoadingToken++;panel.hidden=true;};root.append(panel);}if(show){panel.dataset.token=String(token);panel.querySelector('[data-editor-loading-title]').textContent=songMetadata(id)?.title||'正在准备音频…';panel.hidden=false;}else if(panel.dataset.token===String(token))panel.hidden=true;}
async function activateEditor(id,epoch=navigation){const token=++editorLoadingToken;editorLoading(true,id,token);try{player?.cancelPending();window.pauseGenerationPreview?.();if(!await engine.settle())throw Error('请先等待当前修改保存完成。');if(epoch!==navigation)return;if(engine.getProject()?.id!==id)await engine.activate(id);if(epoch!==navigation)return;await engine.prepareAudio?.();if(epoch!==navigation)return;navigate('editor');renderEditor(true);window.dispatchEvent(new Event('resize'));}finally{editorLoading(false,id,token);}}
async function openProject(id){const epoch=++navigation;pendingEditor=null;$('studio-dialog')?.close();const song=songMetadata(id);if(!song)throw Error('找不到这首歌曲。');if(song.project_ready)return activateEditor(id,epoch);if(song.music_edit||song.origin==='single_preview'){
 await api('/api/generation/jobs/'+id+'/resume',{});
 if(epoch!==navigation)return;
 navigate('create',{keepPending:true});pendingEditor={id,epoch:navigation};
 $('studio-create-status').textContent='正在准备音轨。';await refresh();return;
}if(!song.batch_id)throw Error('该歌曲的音轨尚未准备好。');const result=await api(`/api/generation/batches/${song.batch_id}/select`,{candidate_id:id});if(epoch!==navigation)return;activeBatchId=song.batch_id;if(result.project_id){await refresh();return activateEditor(result.project_id,epoch);}navigate('create',{keepPending:true});pendingEditor={id,epoch:navigation};$('studio-create-status').textContent='正在为所选歌曲准备音轨，可继续试听。';await refresh();}
async function prepareProject(id){if(!await engine.settle())throw Error('请等待当前修改保存完成。');if(engine.getProject()?.id!==id)await engine.activate(id);await engine.prepareAudio?.();return engine.getProject();}
// Song actions open in the same native dialog. A nested sheet returns to
// the exact action in the existing menu, without recreating the library.
let menuReturn=null;
function returnToMenu(){
 const target=menuReturn;
 if(!target)return;
 dialog('song-menu');
 if(target.isConnected)target.focus({preventScroll:true});
}
function dialog(name){
 const layer=$('studio-dialog'), head=$('studio-dialog-title');
 if(name==='song-menu'||!layer.open)menuReturn=null;
 else if(layer.dataset.panel==='song-menu'&&['mv-path','share','score','export'].includes(name)){
   menuReturn=$('studio-song-menu').querySelector(`[data-${({'mv-path':'mv-song',share:'share-project',score:'song-score',export:'song-download'})[name]}]`);
 }else menuReturn=null;
 layer.dataset.panel=name;
 let back=$('studio-menu-back');
 if(!back){
   back=document.createElement('button');
   back.id='studio-menu-back';back.type='button';back.title='返回歌曲操作';
   back.setAttribute('aria-label',back.title);
   back.innerHTML='<i data-lucide="arrow-left" aria-hidden="true"></i>';
   head.before(back);
   back.onclick=returnToMenu;
   layer.addEventListener('cancel',e=>{if(menuReturn){e.preventDefault();returnToMenu();}});
   layer.addEventListener('click',e=>{
     if(e.target!==layer)return;
     const r=layer.getBoundingClientRect();
     if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)layer.close();
   });
   layer.addEventListener('close',()=>{if(!layer.open)menuReturn=null;});
 }
 back.hidden=!menuReturn;
 if(name==='history')renderHistory(engine?.getProject(),true);all('[data-studio-content]').forEach(e=>e.hidden=e.dataset.studioContent!==name);$('studio-dialog-title').textContent={score:'歌词与演唱谱',tools:'声音与音轨',history:'修改记录',export:'导出','song-menu':'歌曲操作',share:'分享歌曲',lyrics:'歌词','lyric-approval':'核对歌词'}[name]||name;$('studio-dialog-status').hidden=true;if(!layer.open)layer.showModal();
 layer.scrollTop=0;
 icons();
 if(menuReturn)back.focus({preventScroll:true});
}
$('studio-dialog-close').onclick=()=>$('studio-dialog').close();
function ensureDialogSection(name,id){let el=$(id);if(el)return el;el=document.createElement('section');el.id=id;el.dataset.studioContent=name;el.hidden=true;$('studio-dialog').append(el);return el;}
function songMore(id,trigger){
 const song=songMetadata(id);
 if(!song)return;
 const box=ensureDialogSection('song-menu','studio-song-menu');
 const bar=trigger?.closest('.studio-detail-actions');
 const group=bar&&batches.find(batch=>batch.candidates?.length>1&&batch.candidates.some(c=>c.id===id));
 const version=group?.candidates?.find(c=>c.id===id)?.label;
 const actions=[
  ['song-detail','歌曲详情','disc-3'],
  ['project-open',bar&&!song.project_ready&&song.batch_id?'选择此版本并编辑':'打开 Studio','sliders-horizontal'],
  ...(song.download_ready&&!song.upload_name?[['music-edit','修改片段','scissors']]:[]),
  ...((song.download_ready||song.upload_name)?[['staff-song','转为五线谱','file-music']]:[]),
  ['song-remix',hasPreset(song)?'制作同款':'选相近风格','copy-plus'],
  ['share-project','分享','share-2'],
  ['song-download',song.wav_url&&!song.project_ready?'下载 MP3':'下载音频','download'],
  ...(song.wav_url?[['music-wav','原始 WAV','file-audio-2']]:[]),
  ['refine-song','修歌与短片','film'],
  ['visualize','音乐可视化','audio-lines'],
  ['mv-song','创作 MV','clapperboard'],
 ];
 if(song.project_ready&&!song.upload_name)actions.push(['song-score','导出演唱谱','music']);
 // The drawer and narrow screens move secondary buttons here.
 const visible=actions.filter(([key])=>!bar || (key!=='song-detail'&&!bar.querySelector(`[data-${key}]`)?.getClientRects().length));
 box.classList.toggle('detail-more',!!bar);
 const groups=[
  ['song-detail','project-open','music-edit','song-remix'],
  ['mv-song','visualize','refine-song','staff-song','song-score'],
  ['share-project','song-download','music-wav']
 ];
 box.innerHTML=`<div class="studio-menu-song">${songCover(song)}<strong>${esc(song.title)}</strong>${version?`<span>${esc(version)}</span>`:''}</div>`+
  groups.map(group=>{
   const rows=group.map(k=>visible.find(([name])=>name===k)).filter(Boolean);
   if(!rows.length)return '';
   return `<div class="song-action-group">${rows.map(([key,label,icon])=>`<button type="button" data-${key}="${esc(id)}"><i data-lucide="${icon}" aria-hidden="true"></i>${label}</button>`).join('')}</div>`;
  }).join('');
 if(bar){
  const jacket=bar.closest('.studio-detail-copy').parentElement.querySelector('.studio-detail-art');
  const menu=box.querySelector('.studio-menu-song');
  if(jacket)for(const prop of ['--rv-sx','--rv-sy'])menu.style.setProperty(prop,jacket.style.getPropertyValue(prop));
  icons();
  trigger.focus({preventScroll:true});
 }
 if(song.upload_name){
  const source=document.createElement('a');
  source.href='/api/stem-split/jobs/'+id+'/source';
  source.download=song.upload_name;
  source.className='stem-source';
  source.innerHTML='<i data-lucide="file-down" aria-hidden="true"></i>上传原件';
  box.querySelector('[data-song-download]').after(source);
 }
 dialog('song-menu');
 box.querySelector('button')?.focus({preventScroll:true});
}
function ensureDetails(){if(q('[data-studio-detail]'))return;const main=document.createElement('main');main.dataset.studioDetail='';main.className='studio-song-detail';main.hidden=true;main.innerHTML='<div class="studio-detail-body"></div>';root.append(main);for(const [id,title] of [['studio-song-drawer','歌曲详情'],['studio-queue-drawer','播放队列']]){const aside=document.createElement('aside');aside.id=id;aside.className='studio-drawer '+(id.includes('queue')?'studio-queue-drawer':'studio-detail-drawer');aside.hidden=true;aside.innerHTML=`<header><h2>${title}</h2><button class="studio-drawer-close" data-close-drawers aria-label="关闭${title}"><i data-lucide="x"></i></button></header><div class="studio-drawer-body"></div>`;root.append(aside);}}
function songFacts(song){
 const brief=String(song.style||'').trim();
 const first=brief.split(/[，。；\n,;|]/,1)[0].trim();
 const tempo=brief.match(/(?:约\s*)?\b\d{2,3}(?:\.\d+)?\s*BPM\b/i)?.[0];
 const duration=Number(song.duration||song.duration_seconds);
 const label=first&&first.length<=15?first:song.instrumental?'纯音乐':song.upload_name?'本地音频':'歌曲';
 const timing=duration>0&&Number.isFinite(duration)?`<span><i data-lucide="clock-3"></i>${clock(duration)}</span>`:'';
 const rhythm=tempo&&!label.includes(tempo)?`<span title="创作设定"><i data-lucide="audio-lines"></i>${esc(tempo)}</span>`:'';
 const line=`<span>${esc(label)}</span>${rhythm}${timing}`;
 if(!brief||brief===label)return `<div class="song-facts">${line}</div>`;
 return `<details class="song-brief"><summary class="song-facts" title="创作设定">${line}<i data-lucide="chevron-down"></i></summary><p class="studio-detail-style">${esc(brief)}</p></details>`;
}
function detailMarkup(song,compact=false){
 const studioLabel=!song.project_ready&&song.batch_id?'选择此版本并编辑':'Studio';
 return`<div class="studio-detail-art" data-record-song="${song.id}"><span class="studio-detail-vinyl">${songCover(song)}</span></div><div class="studio-detail-copy"><p class="studio-detail-eyebrow">Osmanthus</p><h1>${esc(song.title)}</h1>${songFacts(song)}<div class="studio-detail-actions" role="group" aria-label="歌曲操作">
 <button type="button" class="rs-primary" data-detail-play data-song-play="${esc(song.id)}" aria-label="播放" title="播放" aria-pressed="false"><i data-lucide="play"></i></button>
 ${!compact&&song.download_ready&&!song.upload_name?`<button type="button" data-music-edit="${esc(song.id)}" aria-label="修改片段" title="修改片段"><i data-lucide="scissors"></i><span>改歌</span></button>`:''}
 ${!compact&&(song.download_ready||song.upload_name)?`<button type="button" class="staff-in-detail" data-staff-song="${esc(song.id)}" aria-label="转为五线谱" title="转为五线谱"><i data-lucide="music"></i><span>五线谱</span></button>`:''}
 <button type="button" data-mv-song="${esc(song.id)}" aria-label="创作 MV" title="创作 MV 前，如另一页面正在编辑画布，请先保存。"><i data-lucide="clapperboard"></i><span><span class="mv-verb">创作 </span>MV</span></button>
 ${compact?'':`<button type="button" data-project-open="${esc(song.id)}" aria-label="${studioLabel}" title="${studioLabel}"><i data-lucide="sliders-horizontal"></i>${studioLabel}</button>
 <button type="button" data-share-project="${esc(song.id)}" aria-label="分享" title="分享"><i data-lucide="share-2"></i></button>`}
 <button type="button" data-song-more="${esc(song.id)}" aria-label="更多操作" title="更多操作" aria-haspopup="dialog" aria-controls="studio-dialog"><i data-lucide="square-menu"></i></button>
</div>${song.instrumental||song.upload_name?'<div class="studio-detail-lyric-heading"><h2>歌词</h2></div>':lyricControls()}<div class="studio-detail-lyrics" data-lyrics-song="${song.id}" tabindex="0" aria-label="${esc(song.title)}歌词">${song.instrumental?'<p>纯音乐 · 不含演唱与歌词</p>':song.lyrics?song.lyrics.split('\n').map(t=>t.trim()).filter(t=>t&&!t.startsWith('[')).map((t,i)=>`<p data-lyric-index="${i}">${esc(t)}</p>`).join(''):'<p>这首歌曲暂无歌词。</p>'}</div></div>`;}
let detailKey='';function renderDetail(force=true){const song=songMetadata(detailId);if(!song)return;const key=JSON.stringify([song.id,song.title,song.cover_url,song.lyrics,song.instrumental,song.style,song.duration,song.duration_seconds]);if(!force&&key===detailKey)return;detailKey=key;const full=q('.studio-detail-body');if(full)full.innerHTML=detailMarkup(song);const drawer=$('studio-song-drawer');if(drawer&&!drawer.hidden)drawer.querySelector('.studio-drawer-body').innerHTML=detailMarkup(song,true);applyPlaybackState(player?.state);icons();}
function openDetails(id,{drawer=false}={}){ensureDetails();detailId=id;if(drawer){const wasOpen=!$('studio-song-drawer').hidden;closeDrawers();if(wasOpen)return;$('studio-song-drawer').hidden=false;root.classList.add('has-detail-drawer');q('#studio-player [data-player="details-toggle"]')?.setAttribute('aria-expanded','true');}else navigate('detail');renderDetail();}
function syncQueue(state,force=false){
 const drawer=$('studio-queue-drawer');
 if(!drawer||drawer.hidden)return;
 const current=state.id;
 const body=drawer.querySelector('.studio-drawer-body');
 if(force||drawer.dataset.current!==current){
  const scroll=body.scrollTop;
  const source=document.activeElement;
  const focused=body.contains(source)&&source.closest('button');
  const lastId=focused&&(focused.dataset.songPlay||focused.dataset.songDetail||focused.dataset.queueRemove);
  const key=focused?.dataset?.songDetail?'songDetail':focused?.dataset?.queueRemove?'queueRemove':'songPlay';
  drawer.dataset.current=current;
  const variants=new Map();
  for(const batch of batches)if(batch.candidates?.length>1)for(const item of batch.candidates)variants.set(item.id,item.label);
  body.innerHTML=library.filter(s=>!queueOmitted.has(s.id)||s.id===current).map(s=>{
   const variant=variants.get(s.id),label=esc(s.title+(variant?' · '+variant:''));
   const id=esc(s.id),active=s.id===current;
   return `<div class="studio-queue-row${active?' is-current':''}" ${active?'aria-current="true"':''}>
    <button data-song-play="${id}" data-caption="${label}" aria-label="播放${label}" aria-pressed="false">${songCover(s)}</button>
    <button data-song-detail="${id}">${esc(s.title)}</button><time>${clock(s.duration)}</time>
    ${active?'':`<button data-queue-remove="${id}" aria-label="从队列移除${label}"><i data-lucide="x"></i></button>`}
   </div>`;
  }).join('')||'<p>暂无歌曲</p>';
  if(lastId){
   const controls=Array.from(body.querySelectorAll('button'));
   (controls.find(b=>b.dataset[key]===lastId)||controls.find(b=>b.dataset.songPlay===lastId)||drawer.querySelector('[data-close-drawers]'))?.focus({preventScroll:true});
  }
  body.scrollTop=scroll;
  icons();
 }
 const play=body.querySelector('.is-current [data-song-play]');
 if(play&&play.getAttribute('aria-pressed')!==String(!!state.playing)){
  play.setAttribute('aria-pressed',String(!!state.playing));
  play.setAttribute('aria-label',(state.playing?'暂停':'播放')+play.dataset.caption);
 }
}
function openQueue(){
 ensureDetails();const box=$('studio-queue-drawer'),wasOpen=!box.hidden;
 closeDrawers();if(wasOpen)return;
 box.hidden=false;root.classList.add('has-queue-drawer');
 q('#studio-player [data-player="queue"]')?.setAttribute('aria-expanded','true');
 syncQueue(player.state,true);
}
async function downloadSong(id){const song=songMetadata(id);if(song?.project_ready){await prepareProject(id);dialog('export');return;}if(!song?.media?.complete)throw Error('完整音频尚未准备好。');const a=document.createElement('a');a.href=song.media.complete;a.download=song.title+'.mp3';root.append(a);a.click();a.remove();}
async function copyText(text){try{await navigator.clipboard.writeText(text);}catch{const input=document.createElement('textarea');input.value=text;input.style.position='fixed';input.style.opacity='0';root.append(input);input.select();const ok=document.execCommand('copy');input.remove();if(!ok)throw Error('复制未完成，请手动选中文案复制。');}}
async function openShare(id,{original=false}={}){
 const token=++shareSerial,song=songMetadata(id);if(!song)throw Error('找不到这首歌，请刷新作品列表。');
 const kind=original||!song.project_ready?'original':'mix';if(kind==='mix')await prepareProject(id);if(token!==shareSerial)return;
 const plain=(song.lyrics||'').split('\n').map(x=>x.trim()).filter(x=>x&&!x.startsWith('['));
 const chorus=(song.lyrics||'').match(/\[CHORUS\]\s*\n([^\n]+)/i)?.[1]||plain[0]||'';
 const box=$('studio-share-content');box.innerHTML=`<div class="studio-share-header studio-menu-song" data-for-song="${esc(id)}">${songCover(song)}<div><h3>${esc(song.title)}</h3><p class="studio-status">${kind==='mix'?'当前混音':'原始歌曲'}</p></div></div><div class="studio-share-form"><label>精选歌词<input id="share-quote" maxlength="400" value="${esc(chorus)}"></label><label>创作者<input id="share-creator" maxlength="80" placeholder="选填"></label></div><div class="studio-share-actions"><button data-share-action="text"><i data-lucide="copy"></i>复制文案</button><button class="rs-primary" data-share-action="file"><i data-lucide="share-2"></i>分享音频</button><button data-share-action="audio"><i data-lucide="download"></i>下载音频</button>${song.cover_url?`<a class="rs-outline" href="${esc(song.cover_url)}" download="${esc(song.title)}-cover.png"><i data-lucide="image-down"></i>下载封面</a>`:''}<button data-share-action="local"><i data-lucide="link-2"></i>本机预览链接</button></div><p id="studio-share-message" class="studio-status" role="status"></p><div id="studio-share-links" class="studio-share-links"></div>`;
 dialog('share');let cached=null,signature='',requestId=null;
 const text=()=>[`《${song.title}》`,$('share-quote').value.trim(),$('share-creator').value.trim()?'创作：'+$('share-creator').value.trim():'','Osmanthus'].filter(Boolean).join('\n');
 async function snapshot(){
  if(token!==shareSerial)throw Error('分享对象已切换，请重新操作。');
  const p=kind==='mix'?await prepareProject(id):null;
  const body={title:song.title,quote:$('share-quote').value.trim(),creator:$('share-creator').value.trim(),...(kind==='mix'?{project_id:id,revision:p.revision}:{candidate_id:id})};
  const key=JSON.stringify(body);
  if(key!==signature){requestId=crypto.randomUUID();signature=key;cached=null;}
  if(!cached)cached=await api(kind==='mix'?'/api/shares':'/api/shares/generated',{...body,request_id:requestId});
  if(token!==shareSerial)throw Error('分享已准备好，但当前分享对象已切换。');
  const links=$('studio-share-links');links.innerHTML=`<a href="${esc(cached.local_url)}" target="_blank" rel="noopener">打开本机预览页<i data-lucide="arrow-up-right" aria-hidden="true"></i></a>${cached.cover_url?`<a href="${esc(cached.cover_url)}" download>下载此次分享的封面</a>`:''}${cached.poster_url?`<a href="${esc(cached.poster_url)}" download>下载海报</a>`:''}`;icons();return cached;
 }
 box.oninput=()=>{$('studio-share-links').replaceChildren();$('studio-share-message').textContent='';};
 box.onclick=event=>{const action=event.target.closest('[data-share-action]')?.dataset.shareAction;if(!action)return;
  void guarded(async()=>{if(action==='text'){await copyText(text());$('studio-share-message').textContent='分享文案已复制。';return;}
   const controls=[...box.querySelectorAll('button,input')];controls.forEach(c=>c.disabled=true);$('studio-share-message').textContent='正在准备当前版本…';
   try{const shared=await snapshot();if(token!==shareSerial)return;
    if(action==='local'){$('studio-share-message').textContent='';$('studio-share-links').querySelector('a')?.focus();return;}
    if(action==='file'&&navigator.share){const response=await fetch(shared.audio_url);if(!response.ok)throw Error('分享音频读取失败');const file=new File([await response.blob()],song.title+'.mp3',{type:'audio/mpeg'});if(navigator.canShare?.({files:[file]})){await navigator.share({title:song.title,text:text(),files:[file]});$('studio-share-message').textContent='已交给系统分享。';return;}}
    const a=document.createElement('a');a.href=shared.audio_url;a.download=song.title+'.mp3';root.append(a);a.click();a.remove();$('studio-share-message').textContent=action==='file'?'已下载音频，可将文件发送给朋友。':'音频下载已开始。';
   }catch(error){if(error.name==='AbortError')$('studio-share-message').textContent='已取消系统分享。';else{$('studio-share-message').textContent=error.message;throw error;}}finally{controls.forEach(c=>c.disabled=false);}
  });
 };
}

function validSections(){const view=window.musicSectionsState?.view,p=engine?.getProject();if(!view||!p||view.project_id!==p.id||view.source_sha256!==p.source_sha256)return null;const source=p.vocal_variant==='original'?p.tracks.find(t=>t.id==='vocals'):p.vocal_candidates?.find(v=>v.id===p.vocal_variant);if(source?.sha256&&view.vocal_sha256!==source.sha256)return null;return view;}
function renderHistory(p,force=false){if(!p)return;const history=p.history||[],key=JSON.stringify([p.id,history.map(h=>[h.id,h.label,h.applied])]);if(!force&&key===lastHistory)return;
 const sidebar=$('studio-sidebar-history');if(sidebar)sidebar.innerHTML=history.slice(-5).reverse().map(h=>`<p>${h.applied?'':'已撤销 · '}${esc(h.label)}</p>`).join('');
 const restore=$('studio-history-restore'),cursor=history.filter(h=>h.applied).length;
 if(restore)restore.innerHTML='<h3>恢复修改状态</h3>'+[{cursor:0,label:'初始混音'},...history.map((h,i)=>({cursor:i+1,label:h.label}))].map(h=>`<button data-history-cursor="${h.cursor}" ${h.cursor===cursor?'disabled':''}>${h.cursor===cursor?'当前 · ':''}${esc(h.label)}</button>`).join('');
 lastHistory=key;
}
function renderEditor(force=false){const p=engine?.getProject();if(!p)return;renderHistory(p,force);const s=window.trackEditorState;if(!s)return;
 const key=p.id+'|'+p.revision+'|'+p.fingerprint;if(force||key!==lastProject){lastProject=key;
  const canvas=$('studio-mix-canvas'),original=window.trackEditorBuffers?.original;
  if(original){const data=original.getChannelData(0),n=500,step=Math.max(1,Math.floor(data.length/n)),peaks=[];for(let i=0;i<n;i++){let peak=0;for(let j=i*step;j<Math.min(data.length,(i+1)*step);j+=64)peak=Math.max(peak,Math.abs(data[j]));peaks.push(peak);}engine.drawWave(canvas,{peaks,color:'#d6bb83',segments:[]});}
  lastLibrary='';
 }
 const range=s.selection,track=p.tracks.find(t=>t.id===range.track_id);const selKey=JSON.stringify(range);
 const gain=$('track-gain');
 if(track&&gain){
  const gainKey=[p.id,track.id,track.gain_db].join('|');
  if(gain.dataset.key!==gainKey){
   gain.dataset.key=gainKey;
   gain.dataset.track=track.id;
   const percent=Math.max(1,Math.round(100*10**(track.gain_db/20)));
   gain.max=Math.max(100,percent);
   gain.value=percent;
   $('track-gain-title').textContent=track.label+' · 整轨音量';
   $('track-gain-value').textContent=percent+'%';
  }
  gain.disabled=!s.audioReady||!!gain.dataset.pending;
 }
 if(force||selKey!==lastSelection){lastSelection=selKey;$('studio-target').innerHTML=`<strong>${esc(track?.label||'整曲')}</strong><span>${clock(range.start_seconds)}–${clock(range.end_seconds)}</span>`;const summary=$('studio-selection-summary');if(summary)summary.textContent=`当前编辑：${track?.label||'整曲'} · ${clock(range.start_seconds)}–${clock(range.end_seconds)}`;const overlay=q('#studio-mix-lane .selection');overlay.style.left=range.start_seconds/p.duration*100+'%';overlay.style.width=(range.end_seconds-range.start_seconds)/p.duration*100+'%';}
 const sections=validSections();const sk=p.local_upload?'upload':(sections?.navigation_fingerprint||JSON.stringify(sections?.sections));
 const scoreAction=q('[data-studio-panel="score"]');if(scoreAction)scoreAction.style.display=p.local_upload?'none':'';
 if(sk!==lastSections){lastSections=sk;$('studio-sections').innerHTML=p.local_upload?'<span>本地分轨</span>':(sections?.sections||[]).filter(s=>Number.isFinite(s.start_seconds)&&Number.isFinite(s.end_seconds)).map(s=>`<button data-section-id="${esc(s.id)}">${esc(s.label)}</button>`).join('')+'<button data-studio-navigation>校正段落</button>';}
}
const wrap=q('#studio-mix-lane .wave-wrap');let start=null;
window.addEventListener('track-editor-selection-change',()=>renderEditor());
const seconds=e=>{const r=wrap.getBoundingClientRect();return Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*engine.getProject().duration;};
wrap.onpointerdown=e=>{if(e.target.closest('.playhead')||!engine?.ready())return;start=seconds(e);wrap.setPointerCapture(e.pointerId);};
wrap.onpointermove=e=>{if(start===null)return;const end=seconds(e);if(Math.abs(end-start)>.05)engine.setSelection(null,Math.min(start,end),Math.max(start,end));};
wrap.onpointerup=e=>{if(start===null)return;const end=seconds(e);if(Math.abs(end-start)<.1)void guarded(()=>engine.transport.seek(engine.getProject().id,end));start=null;};wrap.onpointercancel=()=>{start=null;};
engine?.attachSeekHandle(q('#studio-mix-lane .playhead'),wrap);
$('studio-export-scope').onchange=()=>{$('studio-export-format').value='wav';};
$('studio-export-extra').onclick=()=>guarded(async()=>{if(!engine?.ready()||!await engine.settle())throw Error('请先完成当前修改');const p=engine.getProject(),s=window.trackEditorState.selection,b=$('studio-export-extra');b.disabled=true;try{
 $('studio-export-status').textContent='正在准备导出…';const r=await api('/api/export',{project_id:p.id,revision:p.revision,format:$('studio-export-format').value,scope:$('studio-export-scope').value,...s});
 const a=document.createElement('a');a.href=r.url;a.download=r.filename;a.textContent='重新下载 '+r.filename;$('studio-export-status').replaceChildren(a);a.click();
 }catch(error){$('studio-export-status').textContent=error.message;throw error;}
 finally{b.disabled=false;}});


let mvLaunching=false;
async function stableMVHandoffId(key){
 if(!globalThis.crypto?.subtle||typeof TextEncoder!=='function')throw Error('当前浏览器无法安全创建MV，请使用支持 Web Crypto 的浏览器。');
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)));
 bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128; // application-defined UUID v8
 const hex=Array.from(bytes.slice(0,16),x=>x.toString(16).padStart(2,'0')).join('');
 return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20,32)}`;
}
function pickMV(id){
 const song=songMetadata(id);
 if(!song)throw Error('先选择一首歌曲。');
 const box=ensureDialogSection('mv-path','studio-mv-path');
 box.innerHTML=`<div class="mv-path-song studio-menu-song" data-for-song="${esc(id)}">${songCover(song)}<strong>${esc(song.title)}</strong></div>`;
 // Miniatures use the actual geometry of a beat, a slate and a node canvas.
 const sketches={
   beat:[8,16,34,21,13,24,44,32,17,10,21,30,17,7].map((h,i)=>`<path style="--i:${i}" d="M${8+i*5} ${30-h/2}v${h}"/>`).join(''),
   director:'<g transform="translate(15 14)"><path d="M0 9h49v23a5 5 0 0 1-5 5H5a5 5 0 0 1-5-5z"/><g class="slate"><path d="M0 9V4a4 4 0 0 1 4-4h41a4 4 0 0 1 4 4v5zM8 0l7 9M23 0l7 9M38 0l7 9"/></g><path d="M21 17v12l10-6z" fill="currentColor" stroke-width="1"/></g>',
   canvas:'<path d="M32 30C43 30 38 15 49 15M32 30C43 30 38 45 49 45" opacity=".65"/><rect x="8" y="18" width="24" height="24" rx="5"/><rect x="49" y="6" width="22" height="18" rx="4"/><rect x="49" y="36" width="22" height="18" rx="4"/><path d="M15 30h10m-5-5v10"/>'
 };
 const modes=[['beat','节拍 MV'],['director','AI 导演'],['canvas','自由画布']];
 for(const [key,label] of modes){
  const button=document.createElement('button');button.type='button';button.dataset.path=key;
  button.innerHTML=`<svg class="path-art" width="80" height="60" aria-hidden="true" viewBox="0 0 80 60" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6">${sketches[key]}</svg><span>${label}</span><i data-lucide="arrow-up-right" aria-hidden="true"></i>`;
  button.onclick=()=>void guarded(async()=>{
    const buttons=[...box.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);
    button.setAttribute('aria-busy','true');
    try{await openMV(id,key);}
    finally{buttons.forEach(b=>b.disabled=false);button.removeAttribute('aria-busy');}
  });
  box.append(button);
 }
 dialog('mv-path');$('studio-dialog-title').textContent='创作 MV';
}
async function openMV(id,visual=false){
 if(mvLaunching)return;const song=songMetadata(id)||songMetadata(engine.getProject()?.id);if(!song)throw Error('先选择一首歌曲。');mvLaunching=true;
 const buttons=all('[data-mv-song],[data-studio-video],[data-studio-visual]');buttons.forEach(b=>b.disabled=true);
 try{
  if(!await engine.settle())throw Error('请先完成当前轨道修改，再创建MV。');
  const source=await api('/api/mv/source/'+song.id);const local=engine.getProject();if(source.source_kind==='current_mix'&&local?.id===song.id&&(local.revision!==source.revision||local.fingerprint!==source.fingerprint))throw Error('歌曲版本已更新，请刷新后再创建MV。');
  // The server binds a handoff to its revision as well as the audio fingerprint.
  // Undo can restore identical audio under a newer revision: use a new intent.
  if(!/^[a-f0-9]{64}$/.test(source.metadata_fingerprint||''))throw Error('歌曲信息尚未准备好，请稍后重新打开 MV。');
  const key=['osmanthus-mv-v3',song.id,source.source_kind,source.revision??'original',source.fingerprint,source.metadata_fingerprint].join('-');
  let request_id=localStorage.getItem(key);
  if(!request_id){
   const legacyKey=['osmanthus-mv-v2',song.id,source.source_kind,source.revision??'original',source.fingerprint].join('-');
   const legacy=localStorage.getItem(legacyKey);
   if(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(legacy||'')){
    try{const previous=await api('/api/mv/handoffs/'+legacy);if(previous.project_id===song.id&&previous.source_kind===source.source_kind&&previous.revision===source.revision&&previous.fingerprint===source.fingerprint&&previous.metadata_fingerprint===source.metadata_fingerprint)request_id=legacy;}
    catch(error){if(error.status!==404||error.responseInvalid)throw error;}
   }
   request_id||=await stableMVHandoffId(key);localStorage.setItem(key,request_id);
  }
  const handoff=await api('/api/mv/handoffs',{request_id,project_id:song.id,source_kind:source.source_kind,revision:source.revision,fingerprint:source.fingerprint,metadata_fingerprint:source.metadata_fingerprint});
  if(!/^\/mv\/\?music=[a-f0-9-]+#canvas$/.test(handoff.url))throw Error('MV入口地址无效。');
  player?.pause();window.pauseGenerationPreview?.();const token=encodeURIComponent(request_id);
  location.assign(visual==='beat'?'/visualizer/beat-mv.html?song=mix-'+token:
    visual==='director'?'/mv/director.html?music='+token:
    visual===true?'/visualizer/?song=mix-'+token:handoff.url);
 }finally{mvLaunching=false;buttons.forEach(b=>b.disabled=false);}
}
function expandLyrics(){if(lyricsRequest)return;const box=ensureDialogSection('lyrics','studio-full-lyrics');box.innerHTML='<textarea id="studio-full-lyrics-input" aria-label="歌词全文编辑" rows="20" maxlength="5000"></textarea><button id="studio-full-lyrics-done" class="rs-primary">完成</button>';$('studio-full-lyrics-input').value=$('studio-custom-lyrics').value;$('studio-full-lyrics-done').onclick=()=>{$('studio-custom-lyrics').value=$('studio-full-lyrics-input').value;saveFormDraft();updateGenerateButton();$('studio-dialog').close();};dialog('lyrics');}
// Form contents are kept locally and are never sent by draft recovery.
const draftFields={'rs-suno-idea':2000,'studio-simple-prompt':2000,'studio-custom-lyrics':5000,'studio-custom-style':1000,'studio-custom-voice':240,'studio-custom-title':120,'studio-lyric-instruction':240};
let tabStorage=null;try{tabStorage=window.sessionStorage;}catch{}
const draftNotices=[$('studio-create-status'),q('[data-rs-home-note]')].filter(Boolean).map(anchor=>{const node=document.createElement('p');node.className='studio-status';node.setAttribute('role','status');node.hidden=true;anchor.after(node);return node;});
function formDraftNotice(message){for(const node of draftNotices){node.textContent=message;node.hidden=!message;}}
const formDraft=createBrowserDraft({storage:localStorage,session:tabStorage,key:'osmanthus-create-form-v1',onWarning:formDraftNotice});
const restoredForm=formDraft.load();
if(restoredForm){for(const [id,max] of Object.entries(draftFields))if($(id)&&typeof restoredForm[id]==='string'&&restoredForm[id].length<=max)$(id).value=restoredForm[id];mode=restoredForm.mode==='advanced'?'advanced':'simple';setMode(mode);setInstrumental(restoredForm.instrumental===true);}
function saveFormDraft(){const value={mode,instrumental};for(const id of Object.keys(draftFields))if($(id))value[id]=$(id).value;formDraft.save(value);}
// An optimization is advisory: it never touches the lyrics and a stale result
// must not overwrite changes made while the request is in flight.
function initStyleOptimization(){
 const field=$('studio-custom-style');if(!field)return;
 const button=document.createElement('button');button.type='button';button.id='studio-optimize-style';button.className='studio-optimize-style';button.textContent='优化风格';
 const message=document.createElement('p');message.className='studio-style-optimize-status';message.setAttribute('role','status');message.setAttribute('aria-live','polite');message.hidden=true;
 field.after(button,message);
 field.addEventListener('input',()=>{styleOptimizationRevision++;});
 button.addEventListener('click',async()=>{
  if(button.disabled)return;
  const before=field.value,style=before.trim(),epoch=navigation,revision=styleOptimizationRevision,wasInstrumental=instrumental,wasMode=mode;
  message.hidden=false;message.classList.remove('error');
  if(!style){message.textContent='请先填写或选用一种风格。';return;}
  button.disabled=true;button.setAttribute('aria-busy','true');message.textContent='正在优化风格描述…';
  try{
   const result=await api('/api/creation/optimize-style',{style,instrumental:wasInstrumental});
   if(typeof result?.style!=='string'||!result.style.trim()||result.style.trim().length>field.maxLength)throw Error('返回内容不可用，请稍后重试。');
   if(navigation!==epoch||styleOptimizationRevision!==revision||field.value!==before||instrumental!==wasInstrumental||mode!==wasMode){
    message.textContent='优化期间内容或页面已变化，已保留你当前的内容。';return;
   }
   field.value=result.style.trim();field.dispatchEvent(new Event('input',{bubbles:true}));saveFormDraft();
   message.textContent='风格描述已优化，可继续修改。';
  }catch(error){message.textContent='风格优化失败：'+(error?.message||'请稍后重试。');message.classList.add('error');}
  finally{button.disabled=false;button.setAttribute('aria-busy','false');}
 });
}
initStyleOptimization();
let reviewDraftStore=null,reviewDraftIdentity='',reviewDraftDirty=false;
function bindLyricReviewDraft(d,restore){
 reviewDraftStore=null;reviewDraftIdentity='';reviewDraftDirty=false;if(d.stage!=='ready')return;
 let notice=$('studio-review-local-notice');if(!notice){notice=document.createElement('p');notice.id='studio-review-local-notice';notice.className='studio-status';notice.setAttribute('role','status');notice.hidden=true;$('studio-review-status').after(notice);}
 reviewDraftIdentity=[d.id,d.version].join('|');reviewDraftStore=createBrowserDraft({storage:localStorage,session:tabStorage,key:'osmanthus-lyric-review-v1:'+encodeURIComponent(d.id)+':'+String(d.version),onWarning:text=>{notice.textContent=text;notice.hidden=!text;}});
 const saved=reviewDraftStore.load(),valid=saved&&typeof saved.title==='string'&&saved.title.length<=120&&typeof saved.lyrics==='string'&&saved.lyrics.length<=5000;
 if(restore&&valid){$('studio-review-title').value=saved.title;$('studio-review-lyrics').value=saved.lyrics;reviewDraftDirty=saved.title!==(d.title||'')||saved.lyrics!==(d.lyrics||'');}
 if(!restore){const current={title:$('studio-review-title').value,lyrics:$('studio-review-lyrics').value};if(valid&&(saved.title!==current.title||saved.lyrics!==current.lyrics))reviewDraftStore.lock();reviewDraftStore.save(current);}
}
function restoreLyricReviewDraft(d){bindLyricReviewDraft(d,true);}
function rebindLyricReviewDraft(d){bindLyricReviewDraft(d,false);}
function saveLyricReviewDraft(){if(!reviewDraftStore||draftReview?.stage!=='ready'||reviewDraftIdentity!==[draftReview.id,draftReview.version].join('|'))return;reviewDraftDirty=true;reviewDraftStore.save({title:$('studio-review-title').value,lyrics:$('studio-review-lyrics').value});}
function preserveChangedReview(next){if(!reviewDraftDirty||draftConfirming||!draftReview||next.id!==draftReview.id||next.version===draftReview.version&&next.stage!=='confirmed')return false;
 if($('studio-review-status'))$('studio-review-status').textContent='歌词版本已在其他页面变化；当前编辑仍保留，请先复制保存，再重新打开确认。';
 if($('studio-confirm-lyrics'))$('studio-confirm-lyrics').disabled=true;
 for(const id of ['studio-review-title','studio-review-lyrics'])if($(id))$(id).readOnly=true;
 return true;}
function renderReviewRecovery(){let button=$('studio-reopen-lyrics');if(!button){button=document.createElement('button');button.id='studio-reopen-lyrics';button.type='button';button.textContent='继续核对上次歌词';$('studio-create-status').after(button);button.onclick=()=>{const draft=drafts.find(d=>d.id===lyricDraftId);if(draft?.stage==='ready')showDraftReview(draft);};}button.hidden=instrumental||!drafts.some(d=>d.id===lyricDraftId&&d.stage==='ready');}
window.addEventListener('osmanthus:capabilities-ready',()=>{
 if(draftReview&&$('studio-dialog')?.open&&!$('studio-lyric-approval')?.hidden)showDraftReview(draftReview)
});
root.addEventListener('input',e=>{if(e.target.id==='studio-full-lyrics-input'&&$('studio-custom-lyrics')){$('studio-custom-lyrics').value=e.target.value;saveFormDraft();updateGenerateButton();}if(e.target.matches('#studio-simple-prompt,#studio-custom-lyrics'))updateGenerateButton();if(e.target.matches('#rs-suno-idea,#studio-simple-prompt,#studio-custom-lyrics,#studio-custom-title,#studio-custom-style,#studio-custom-voice,#studio-lyric-instruction'))saveFormDraft();if(e.target.matches('#studio-review-title,#studio-review-lyrics'))saveLyricReviewDraft();if(e.target.matches('#rs-suno-idea,#studio-simple-prompt,#studio-custom-lyrics,#studio-custom-title,#studio-custom-style,#studio-custom-voice,#studio-review-title,#studio-review-lyrics'))clearCreationFormError();});
initStemSplitter({root,icons,pausePlayback:()=>player?.pause(),async openStudio(id){
 const epoch=++navigation;
 pendingEditor=null;
 const data=await api('/api/stem-split/jobs/'+encodeURIComponent(id)+'/project',{});
 if(epoch!==navigation)return;
 await activateEditor(data.project_id,epoch);
 await refresh();
}});
window.addEventListener('osmanthus:music-model-change',updateGenerateButton);
const referenceTrack=initReferenceTrack(root,()=>{pauseStylePreview();player?.pause?.();},()=>{
 if($('studio-create-status').textContent===creationFormError)$('studio-create-status').textContent='';
 clearCreationFormError();
});
const staffNav=document.createElement('button');
staffNav.type='button';
staffNav.title='导入音频或从作品库生成五线谱';
staffNav.setAttribute('aria-label','音频转谱');
staffNav.innerHTML='<i data-lucide="music" aria-hidden="true"></i><span>音频转谱</span>';
staffNav.onclick=()=>window.OsmanthusStaff.open();
root.querySelector('.studio-sidebar-nav').append(staffNav);
const videoScoreNav=document.createElement('button');
videoScoreNav.type='button';
videoScoreNav.title='视频配乐';
videoScoreNav.setAttribute('aria-label','视频配乐');
videoScoreNav.innerHTML='<i data-lucide="clapperboard" aria-hidden="true"></i><span>视频配乐</span>';
videoScoreNav.onclick=()=>location.assign('/video-scoring');
const visualNav = document.createElement('button');
visualNav.type = 'button';
visualNav.title = '音乐可视化';
visualNav.setAttribute('aria-label', visualNav.title);
visualNav.innerHTML='<i data-lucide="square-play" aria-hidden="true"></i><span>音乐可视化</span>';
visualNav.onclick=()=>location.assign('/visualizer/');
root.querySelector('.studio-sidebar-nav').append(visualNav,videoScoreNav);
const soundNav=document.createElement('button');
soundNav.type='button';
soundNav.title='分轨与音效';
soundNav.setAttribute('aria-label','分轨与音效');
soundNav.innerHTML='<i data-lucide="audio-lines" aria-hidden="true"></i><span>分轨与音效</span>';
soundNav.onclick=()=>location.assign('/soundtrack');
root.querySelector('.studio-sidebar-nav').append(soundNav);
const refineNav=document.createElement('button');
refineNav.type='button';
refineNav.title='修歌与短片';
refineNav.setAttribute('aria-label','修歌与短片');
refineNav.innerHTML='<i data-lucide="sliders-horizontal" aria-hidden="true"></i><span>修歌与短片</span>';
refineNav.addEventListener('click',()=>location.assign('/refine'));
root.querySelector('.studio-sidebar-nav').append(refineNav);
const workshopNav=document.createElement('button');
workshopNav.type='button';
workshopNav.title='编曲与歌手';
workshopNav.setAttribute('aria-label','编曲与歌手');
workshopNav.innerHTML='<i data-lucide="piano" aria-hidden="true"></i><span>编曲与歌手</span>';
workshopNav.addEventListener('click',()=>location.assign('/workshop'));
root.querySelector('.studio-sidebar-nav').append(workshopNav);
root.addEventListener('click',event=>{
  const button=event.target.closest('[data-refine-song]');
  if(button)location.assign('/refine?song='+encodeURIComponent(button.dataset.refineSong));
});
root.addEventListener('click',event=>{
  const action=event.target.closest('button[data-verse-pv]');
  if(!action || action.disabled)return;
  const surface=action.closest('.verse-controls').parentElement.querySelector('[data-lyrics-song]');
  const id=surface?.dataset.lyricsSong;
  const active=player.state.id===id, song=active?player.state.song:songMetadata(id);
  if(!song)return;
  action.disabled=true;
  const warn=text=>{
    let msg=surface.parentElement.querySelector('.pv-warning');
    if(!msg){msg=document.createElement('p');msg.className='pv-warning';msg.setAttribute('role','status');surface.before(msg);}
    msg.textContent=text;
    setTimeout(()=>msg.remove(),4200);
  };
  void (async()=>{
    const project=active?player.state.kind==='engine':song.project_ready;
    const audio=project ? song.original_audio_url||song.media?.complete||'/audio/'+id+'/original.wav'
      :song.media?.complete||song.media?.preview_complete;
    if(!audio)throw Error('完整音频就绪后可以制作文字 PV。');
    const sync=window.lyricPlaybackState;
    const lines=sync?.songId===id && sync.stage==='ready'?sync.lines:
      (await api('/api/lyrics/'+(project?'project/':'song/')+encodeURIComponent(id))).job?.lines;
    if(!lines?.length)throw Error('请先播放这首歌，歌词同步完成后即可制作。');
    const {openLyricPV}=await import('./lyric-pv.js');
    const state=player.state;
    if(!action.isConnected || surface.dataset.lyricsSong!==id || (active && state.id!==id))return;
    const version=song.candidate_slot||song.label?.match(/(?:方案\s*)?([AB])$/)?.[1]||
      (active?q('.sp-versions [aria-pressed=true]')?.textContent.trim():'');
    const resume=async result=>{
      if(player.state.id!==state.id||player.state.playing)return;
      if(active&&result)await player.seekTo(result.time);
      if((active&&result?result.playing:state.playing)&&player.state.id===state.id)
        await player.playSong(state.id,{toggle:false});
    };
    player.pause();
    try {
      await openLyricPV({title:displaySongTitle(song.title),artist:song.artist||'桂花音乐',audio,lines,
        version:[version?version+' 版':'',project?'原曲':''].filter(Boolean).join(' · '),
        time:active?state.time:0,volume:state.volume,playing:active&&state.playing,
        onClose:result=>guarded(()=>resume(result))});
    } catch(e){await resume(null);throw e;}
  })().catch(e=>warn(e.message)).finally(()=>{action.disabled=false;});
});
root.addEventListener('click', event=>{
  const action=event.target.closest('button[data-visualize]');
  if(!action)return;
  const id=action.dataset.visualize.replaceAll('-','').slice(0,12);
  location.assign('/visualizer/?song='+encodeURIComponent(id));
});
icons();
root.addEventListener('click',event=>{const b=event.target.closest('button');if(!b||b.disabled)return;const nav=b.dataset.studioNav;if(nav==='home')home();if(nav==='library')home(true);if(nav==='create')showCreate();if(nav==='stems')navigate('stems');if(nav==='editor'){const id=player.state.id||engine.getProject().id;if(songMetadata(id))void guarded(()=>openProject(id));else showCreate();}if(b.hasAttribute('data-studio-sidebar-collapse')){
  const collapsed=root.classList.toggle('is-sidebar-collapsed');
  b.setAttribute('aria-expanded',String(!collapsed));
  b.setAttribute('aria-label',b.title=collapsed?'展开侧边栏':'收起侧边栏');
  b.innerHTML='<i data-lucide="'+(collapsed?'panel-left-open':'panel-left-close')+'"></i>';icons();
 }if(!nav&&b.dataset.rs==='home')home();if(!nav&&b.dataset.rs==='library')home(true);if(b.dataset.rs==='create'){void guarded(()=>generate(true),'creation');saveFormDraft();}if(b.hasAttribute('data-instrumental-toggle')){setInstrumental(!instrumental);saveFormDraft();}if(b.dataset.createMode){setMode(b.dataset.createMode);saveFormDraft();}if(b.id==='studio-generate-song')void guarded(()=>generate(),'creation');if(b.id==='studio-write-lyrics')void guarded(writeLyrics);if(b.id==='studio-lyrics-expand')expandLyrics();if(b.id==='studio-clear-create'){if(creating||lyricsRequest)return;for(const id of ['studio-simple-prompt','studio-custom-lyrics','studio-custom-style','studio-custom-voice','studio-custom-title','studio-lyric-instruction'])if($(id))$(id).value='';setInstrumental(false);saveFormDraft();}
 if(b.dataset.staffSong){
  const song=songMetadata(b.dataset.staffSong);
  $('studio-dialog')?.close();
  if(song)window.OsmanthusStaff.open(song);
  return;
 }
 if(b.dataset.musicEdit){$('studio-dialog')?.close();window.OsmanthusBridge.editSong(b.dataset.musicEdit);return;}
 if(b.dataset.musicWav){
  const song=songMetadata(b.dataset.musicWav);
  if(song?.wav_url){const link=document.createElement('a');link.href=song.wav_url;link.download=song.title+'.wav';link.click();}
  return;
 }
 if(b.dataset.rs==='options'){const options=q('[data-rs-options]');if(options)options.hidden=!options.hidden;}if(b.dataset.songPlay)void guarded(()=>playSong(b.dataset.songPlay));if(b.dataset.songDetail)openDetails(b.dataset.songDetail);if(b.dataset.songFavorite)toggleFavorite(b.dataset.songFavorite);if(b.dataset.songMore)songMore(b.dataset.songMore,b);if(b.dataset.shareProject)void guarded(()=>openShare(b.dataset.shareProject));if(b.dataset.projectOpen)void guarded(()=>openProject(b.dataset.projectOpen));if(b.dataset.songDownload)void guarded(()=>downloadSong(b.dataset.songDownload));if(b.dataset.mvSong)void guarded(()=>pickMV(b.dataset.mvSong));if(b.hasAttribute('data-studio-visual'))void guarded(()=>openMV(engine.getProject().id,true));if(b.hasAttribute('data-studio-video'))void guarded(()=>pickMV(engine.getProject().id));if(b.dataset.studioPanel)dialog(b.dataset.studioPanel);if(b.hasAttribute('data-close-drawers'))closeDrawers();if(b.dataset.queueRemove&&b.dataset.queueRemove!==player.state.id){
  const neighbors=b.parentElement.nextElementSibling||b.parentElement.previousElementSibling;
  const id=neighbors?.querySelector('[data-song-play]')?.dataset.songPlay;
  queueOmitted.add(b.dataset.queueRemove);
  syncQueue(player.state,true);
  if(id)Array.from($('studio-queue-drawer').querySelectorAll('[data-song-play]')).find(n=>n.dataset.songPlay===id)?.focus({preventScroll:true});
 }if(b.hasAttribute('data-studio-share-current'))void guarded(()=>openShare(engine.getProject().id));if(b.dataset.songScore)void guarded(async()=>{await prepareProject(b.dataset.songScore);dialog('score');});if(b.dataset.historyCursor!==undefined)void guarded(async()=>{await engine.mutate('/api/history/restore',{cursor:Number(b.dataset.historyCursor)},'已恢复所选状态。',{preservePlayback:true});renderEditor(true);});if(b.hasAttribute('data-studio-sidebar'))q('.ux-work').classList.toggle('sidebar-closed');if(b.dataset.sectionId){const s=validSections()?.sections.find(s=>s.id===b.dataset.sectionId);if(s){engine.setSelection(null,s.start_seconds,s.end_seconds);void guarded(()=>engine.transport.seek(engine.getProject().id,s.start_seconds));}}if(b.hasAttribute('data-studio-navigation'))dialog('navigation');});
q('[data-tl-search]').oninput=e=>{query=e.target.value.trim();lastLibrary='';renderLibrary();};if($('studio-batch-search'))$('studio-batch-search').oninput=filterWorkspace;if($('studio-batch-sort'))$('studio-batch-sort').onchange=orderWorkspace;
if($('studio-volume'))$('studio-volume').oninput=e=>engine.transport.volume(e.target.value);
const trackGain=$('track-gain');
trackGain.oninput=()=>{
 $('track-gain-value').textContent=trackGain.value+'%';
 engine.previewLevel(trackGain.dataset.track,Number(trackGain.value)/100);
};
function restoreTrackGain(){
 engine.previewLevel();
 delete trackGain.dataset.key;
 delete trackGain.dataset.pending;
 renderEditor();
}
trackGain.onpointercancel=restoreTrackGain;
trackGain.onchange=()=>guarded(async()=>{
 trackGain.disabled=true;
 trackGain.dataset.pending='1';
 const command={type:'track_mix',track_id:trackGain.dataset.track,gain_db:20*Math.log10(Number(trackGain.value)/100)};
 try{await engine.mutate('/api/edit',{command},'整轨音量已保存。',{preservePlayback:true});}
 finally{restoreTrackGain();}
});
new MutationObserver(()=>{const n=$('notice');n.hidden=!n.classList.contains('error')||statusIsTransient(n.textContent);}).observe($('notice'),{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class']});
const songTitle=$('song-title');new MutationObserver(()=>{const title=displaySongTitle(songTitle.textContent);if(title!==songTitle.textContent)songTitle.textContent=title;}).observe(songTitle,{childList:true,subtree:true,characterData:true});songTitle.textContent=displaySongTitle(songTitle.textContent);
// The landing composer and the advanced workspace use the same validation,
// lyric approval, reference and recovery path. Keep their text drafts independent.
function startHome(payload){
 if(creating||lyricsRequest||creationRecovery.state.pending)return;
 if(localStorage.getItem('osmanthus-pending-lyric-start')){
   status('上一份歌词请求待恢复，请在创作工作区处理后再写新歌。',true);return;
 }
 // A rejected request leaves the composer intact. Do not overwrite an
 // unrelated draft in the advanced workspace with the landing form.
 return guarded(()=>generate(false,payload),'creation');
}
window.osmanthusStudio={startHome,engine,api,openProject,openDetails,dialog,status,refresh,guarded,displaySongTitle,statusIsTransient,get page(){return page;},get batches(){return batches;},get drafts(){return drafts;},get library(){return library;},get artworks(){return artworks;},get creations(){return creations;}};

// The currently running server may predate this optional module. Keep the
// rest of the workbench usable until its static routes have been updated.
fetch('/style-library.js',{cache:'no-store'}).then(response=>response.ok?import('./style-library.js'):null).then(module=>{
 if(!module)return;
 const stylesheet=document.createElement('link');stylesheet.rel='stylesheet';stylesheet.href='/style-library.css';document.head.append(stylesheet);
 styleLibrary=module.initStyleLibrary({root,icons,onPreviewPlay:()=>{
  startingStylePreview=true;
  try{generationAutoplay?.cancel();player?.pause();window.pauseGenerationPreview?.();window.pauseScorePreview?.();window.pauseVocalPreview?.();window.pauseVoiceLibraryPreview?.();}
  finally{startingStylePreview=false;}
 },onSelect:style=>{
  const selection=new CustomEvent('osmanthus:choose-style',{cancelable:true,detail:style});
  if(page==='home'&&!root.dispatchEvent(selection))return;
  const field=$('studio-custom-style');if(!field)return;
  const next=module.applyStylePreset(field.value,style);
  if(next.length>field.maxLength){status('已有风格描述接近长度上限，请先精简后再选择。',true);return;}
  showCreate();setMode('advanced');field.value=next;
  field.dispatchEvent(new Event('input',{bubbles:true}));
  saveFormDraft();updateGenerateButton();field.focus();
 }});
}).catch(()=>{});
const {initializeStudioPlayer,isPlaybackSpace}=await import('./studio-player.js');player=initializeStudioPlayer(window.osmanthusStudio,{getSongs:()=>library.filter(s=>!queueOmitted.has(s.id)),getSong:songMetadata,onDetails:(d,options)=>openDetails(d.project_id,options),onQueue:openQueue,onFavorite:d=>toggleFavorite(d.project_id),onShare:d=>guarded(()=>openShare(d.project_id,{original:d.source==='preview'})),onExport:d=>guarded(()=>downloadSong(d.project_id))});
generationAutoplay=createGenerationAutoplay({play:(id,options)=>{pauseStylePreview();return player.playSong(id,options);},storage:localStorage,onBlocked:()=>{$('studio-create-status').textContent='音频已可试听，点播放即可边听边生成。';}});
window.osmanthusStudio.generationAutoplay=generationAutoplay;
window.osmanthusStudio.pausePlayback=()=>player?.pause();
root.addEventListener('osmanthus:manual-playback',()=>{generationAutoplay.cancel();if(!startingStylePreview)pauseStylePreview();});
document.addEventListener('keydown',event=>{if(isPlaybackSpace(event,{modalOpen:!!document.querySelector('dialog[open]')}))generationAutoplay.cancel();},true);
root.addEventListener('click',event=>{if(event.target.closest('[data-song-play],[data-project-open],[data-player="play"],[data-player="previous"],[data-player="next"],[data-player="cancel-loading"],#play,#stop,#play-selection')){generationAutoplay.cancel();pauseStylePreview();}
 if(event.target.closest('#studio-confirm-lyrics,#studio-generate-song'))void engine.transport.unlock?.().catch(()=>{});},true);
document.addEventListener('play',event=>{if(!styleLibrary?.contains(event.target))pauseStylePreview();if(event.target?.dataset?.candidate){window.pauseScorePreview?.();window.pauseVocalPreview?.();window.pauseVoiceLibraryPreview?.();}},true);
root.addEventListener('osmanthus:playback',event=>{if(event.detail?.playing&&!startingStylePreview)pauseStylePreview();applyPlaybackState(event.detail);syncQueue(event.detail);icons();});
const librarySort=document.createElement('select');librarySort.setAttribute('aria-label','作品排序');librarySort.innerHTML='<option value="new">最新</option><option value="old">最早</option><option value="favorite">已喜欢</option>';q('.tl-toolbar').append(librarySort);librarySort.onchange=()=>{sort=librarySort.value;lastLibrary='';renderLibrary();};
const {initializeInspiration}=await import('./studio-inspiration.js');initializeInspiration({root,api,onIdea:idea=>{$('studio-simple-prompt').value=idea;saveFormDraft();updateGenerateButton();}});
const {initializeSpeech}=await import('./studio-speech.js');initializeSpeech(window.osmanthusStudio);
function reuseSong(item){
 const style=$('studio-custom-style'),voice=$('studio-custom-voice');
 const previous={style:style.value,voice:voice.value,instrumental,mode};
 function fill(data){
  setMode('advanced');setInstrumental(!!data.instrumental);
  style.value=String(data.style||'').slice(0,style.maxLength);
  voice.value=String(data.voice??previous.voice).slice(0,voice.maxLength);
  style.dispatchEvent(new Event('input',{bubbles:true}));
  if(data.mode==='simple')setMode('simple');
  saveFormDraft();updateGenerateButton();
 }
 showCreate();fill(item);
 // A previous track must not be sent on the strength of an earlier approval.
 const consent=q('.reference-track input[type=checkbox]');
 if(consent)consent.checked=false;
 formDraftNotice('已套用《'+item.title+'》的风格。'+(instrumental?'可以继续调整配器。':'写下自己的歌词就能创作。'));
 const undo=document.createElement('button');undo.type='button';undo.textContent='恢复上次设置';
 undo.onclick=()=>{fill(previous);formDraftNotice('已恢复之前的创作设置。')};
 draftNotices[0].append(' ',undo);style.focus();
}
function hasPreset(song){
 return !!song?.style?.trim()&&!song.upload_name&&!song.local_upload&&song.style!=='本地分轨';
}
function browseScenes(){
 openScenes({onPlay:()=>{player?.pause();pauseStylePreview();generationAutoplay.cancel()},
  create:(t,scene)=>reuseSong({title:t.title,style:'适合'+scene+'视频，'+t.hint+'。'+t.style.prompt,instrumental:true})});
}
const scenes=document.createElement('button');
scenes.type='button';scenes.title='场景曲库';scenes.setAttribute('aria-label',scenes.title);
scenes.innerHTML='<i data-lucide="headphones"></i><span>场景曲库</span>';
scenes.onclick=browseScenes;
q('[data-studio-nav="library"]').after(scenes);
root.addEventListener('click',event=>{
 const button=event.target.closest('[data-song-remix]');if(!button)return;
 const song=songMetadata(button.dataset.songRemix);
 if(!song)return status('找不到原作品，请重新选择。',true);
 if(hasPreset(song))reuseSong(song);
 else{
  home();
  styleLibrary?.querySelector('[data-style-filter="全部"]')?.click();
  styleLibrary?.scrollIntoView({block:'start'});
  status('这首歌没有保存创作参数，请先试听并选用相近风格。',false);
 }
});
ensureDetails();home();$('studio-write-lyrics').hidden=true;$('studio-write-lyrics').closest('.studio-lyric-helper').hidden=true;if($('studio-lyric-instruction'))$('studio-lyric-instruction').hidden=true;renderPendingCreation();await refresh();const entry=new URLSearchParams(location.search);if(entry.get('view')==='studio'&&songMetadata(entry.get('song'))?.project_ready)await guarded(()=>openProject(entry.get('song')));else if(entry.get('view')==='library')home(true);else if(entry.get('view')==='stems')navigate('stems');else if(entry.get('view')==='create'){showCreate();if(!restoredForm){if(entry.has('idea'))$('studio-simple-prompt').value=(entry.get('idea')||'').slice(0,2000);if(entry.get('voice'))$('studio-custom-voice').value=entry.get('voice').slice(0,240);if(entry.has('idea')||entry.has('voice'))saveFormDraft();}else if(entry.has('idea')||entry.has('voice'))formDraftNotice('已恢复本机草稿，链接中的新内容未自动覆盖。');updateGenerateButton();}else if(entry.get('view')==='detail'&&songMetadata(entry.get('song')))openDetails(entry.get('song'));if(creationRecovery.state.pending)await guarded(()=>creationRecovery.inspect());renderEditor(true);icons();setInterval(()=>void refresh(),4000);setInterval(()=>{if(generationAutoplay?.state?.stage==='armed')void refresh();},1500);setInterval(()=>renderEditor(),250);window.addEventListener('resize',()=>renderEditor(true));
