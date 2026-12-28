import {localUrl,musicUrl} from './integration.js';
import {DOUBAO_URL,doubaoPrompt,doubaoImportPlan} from './doubao-canvas-handoff.js';
import {icon} from './icons.js';
import {esc,time} from './ui-parts.js';
import {createCanvasDocument,validateCanvasDocument,addNode,updateNode,moveNodes,resizeNode,removeNodes,connectNodes,disconnectEdges,copySelection,pasteSelection,duplicateNodes,groupNodes,ungroupNodes} from './canvas-document.js';
import {mountReferencePanels,safePanelMediaUrl} from './reference-panels.js';
import {normalizeCanvasDrawings} from './canvas-preferences.js';
import {mountCanvasSettings,normalizeCanvasSettings,matchCanvasShortcut,resolveCanvasSettingsAction} from './canvas-settings-panel.js';
import {startPromptSuggestions} from './prompt-suggestions.js';

import {mountImageFrameTools} from './image-frame-tools.js';
import {mountAIMVPanel} from './ai-mv-panel.js';
import {mountCanvasMediaPanel,canvasAssetId} from './canvas-media-panel.js';

import {mountCanvasEditorPanel} from './canvas-editor-panel.js';



const names={image:'图片',video:'视频',audio:'音频',text:'文本',group:'分组'};
const symbols={image:'image',video:'video',audio:'music',text:'text',group:'layers'};
const copy=x=>JSON.parse(JSON.stringify(x));
const uid=()=>crypto.randomUUID();
const REMOVED_ACTIONS=new Set(['skills', 'templates', 'style', 'voices', 'director', 'previs', 'draw', 'annotation', 'camera', 'image-presets', 'preset-character', 'preset-face', 'preset-prop', 'preset-grid', 'relight', 'expression', 'outpaint', 'remove-object']);
const menuTriggers=new Set(['home-menu','more','add-menu','zoom-menu','image-more','chat-confirm-mode']);
const btn=(action,label,ico,extra='')=>REMOVED_ACTIONS.has(action)||label==='Agent'?'':`<button type="button" data-fc-action="${action}" aria-label="${esc(label)}" title="${esc(label)}" ${menuTriggers.has(action)?'aria-haspopup="menu" aria-expanded="false" aria-controls="fc-context"':''} ${extra}>${ico?icon(ico):''}<span>${esc(label)}</span></button>`;
const editable=e=>!!e?.closest('input,textarea,[contenteditable=true],select');
const isSafeUrl=u=>safePanelMediaUrl(u);
const RATIOS=['16:9','4:3','3:2','1:1','3:4','2:3','9:16'];

// Keep the opening view transient. Existing pan/zoom settings always win.
function initialAudioView(node,frame,tools,headerBottom,footerTop){
 const margin=12, gap=6, title=41;
 const top=Math.max(0,headerBottom-frame.top)+gap;
 const bottom=Math.min(frame.height,footerTop-frame.top)-gap;
 const right=Math.min(frame.width-margin,tools.left-frame.left-margin);
 const upper=Math.min(bottom,tools.top-frame.top-gap);
 const scale=(w,h)=>Math.min(1,w/node.width,h/(node.height+title));
 const above=scale(frame.width-2*margin,upper-top);
 const beside=scale(right-margin,bottom-top);
 const useTop=above>=beside;
 const zoom=Math.max(.1,Math.floor(Math.max(above,beside)*100)/100);
 const x=(margin+(useTop?frame.width-margin:right)-node.width*zoom)/2;
 const y=top+title*zoom+Math.max(0,((useTop?upper:bottom)-top-(node.height+title)*zoom)/3);
 return {zoom,pan:{x:x-node.x*zoom,y:y-node.y*zoom}};
}

/** A material canvas and its controls. The render engine remains a separate real editor. */
export function mountFreeCanvas(bridge,{onHome=()=>{},onDownloads=()=>{}}={}){
 const root=document.getElementById('canvas-view'),legacy=document.getElementById('workspace');
 const overlay=document.createElement('section');overlay.id='legacy-engine-overlay';overlay.className='fc-engine-overlay';overlay.hidden=true;overlay.setAttribute('aria-label','分镜与成片编辑器');
 overlay.innerHTML=`<header>${btn('engine-close','返回画布','back')}<strong>分镜与成片</strong></header><div class="fc-engine-body"></div>`;document.body.append(overlay);overlay.querySelector('.fc-engine-body').append(legacy);legacy.hidden=false;legacy.removeAttribute('data-board-node');legacy.classList.remove('board-output');
 root.innerHTML=`<div class="fc-viewport" id="fc-viewport" tabindex="0" aria-label="自由创作画布，双击或右键添加素材"><div id="fc-surface" class="fc-surface"><svg id="fc-edges" class="fc-edges"></svg><svg id="fc-ink" class="fc-ink"></svg><div id="fc-nodes"></div></div><div id="fc-selection-box" class="fc-selection-box" hidden></div></div>
 <header class="fc-projectbar"><button data-fc-action="home-menu" class="fc-logo" aria-label="首页菜单" aria-controls="fc-context" aria-haspopup="menu" aria-expanded="false"><span class="fc-wordmark">桂花音乐</span>${icon('chevron')}</button><input id="fc-project-title" aria-label="项目标题" maxlength="70"><span class="fc-vline"></span>${btn('share','分享','share')}${btn('more','更多','menu')}</header>
 <div class="fc-topright">${btn('return-guided','返回 MV 方案','back','id="fc-return-guided" hidden')}${btn('projects','我的画布','layers')}${btn('editor','剪辑与字幕','cut')}${btn('engine','分镜与成片','clapper','class="fc-pink"')}</div>
 <div id="fc-empty" class="fc-empty"><div class="fc-still-fan" aria-hidden="true"><i></i><i></i><i></i></div><h2>从第一帧开始</h2><div role="menu">${btn('upload','上传','upload')}${btn('add-image','图片','image')}${btn('add-video','视频','video')}${btn('assets','选择素材','folder')}${btn('director','3D 导演台','crop')}</div></div>
 <aside class="fc-right-tools" role="toolbar" aria-label="素材与选择工具">${btn('add-menu','添加素材','plus')}${btn('assets','素材库','folder')}${btn('canvas-list','画布素材列表','list')}<hr>${btn('select-tool','选择工具','pointer','aria-pressed="true"')}${btn('hand-tool','拖动画布','hand','aria-pressed="false"')}</aside>
 <div class="fc-bottom-tools" role="toolbar" aria-label="画布工具">${btn('undo','撤销','undo')}${btn('redo','重做','undo')}${btn('settings','画布设置','settings')}${btn('draw','自由绘画','book')}<div class="fc-zoom">${btn('zoom-out','缩小','minus')}<button data-fc-action="zoom-menu" id="fc-zoom-label" aria-label="缩放比例" aria-controls="fc-context" aria-haspopup="menu" aria-expanded="false">100%</button>${btn('zoom-in','放大','plus')}</div>${btn('minimap','小地图','map')}</div>
 <div id="fc-minimap" class="fc-minimap" hidden><canvas width="220" height="140" aria-label="画布小地图"></canvas></div>
 <div id="fc-context" class="fc-context" role="menu" aria-label="画布操作" hidden></div>
 <aside id="fc-inspector" class="fc-inspector" hidden aria-label="素材编辑面板"></aside><div id="fc-media-toolbar" class="fc-media-toolbar" role="toolbar" aria-label="图片编辑工具" hidden></div>
 ${btn('chat-toggle','打开画布助手','panel-open','id="fc-chat-open" aria-controls="fc-chat"')}<section id="fc-chat" class="fc-chat" aria-label="画布助手"><div class="fc-chat-heading"><strong><span class="fc-agent-mark">${icon('bars')}</span> 画布助手</strong><span></span>${btn('chat-sessions','查看全部会话','history')}${btn('chat-confirm-mode','二次确认','check')}${btn('chat-toggle','收起画布助手','panel-close','aria-controls="fc-chat"')}</div><div id="fc-chat-log" class="fc-chat-log" aria-live="polite"></div><div class="fc-compose"><div id="fc-chat-refs" class="fc-chat-refs"></div><textarea id="fc-request" rows="2" maxlength="2000" aria-label="画布创作指令" placeholder="描述分镜、镜头或画布调整，也可以拖入素材"></textarea><div class="fc-compose-tools">${btn('upload','上传素材','plus')}${btn('skills','技能','spark')}${btn('models','Agent','spark')}${btn('style','风格','palette')}${btn('assets','素材','folder')}${btn('templates','模板','book')}<button id="fc-send" data-fc-action="send" class="fc-send" aria-label="发送">${icon('arrow-up')}</button></div></div></section>
 <input type="file" id="fc-file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/quicktime,video/webm,audio/*,.flac,.opus" multiple hidden><input type="file" id="fc-import" accept="application/json,.json" hidden>`;
 const $=id=>document.getElementById(id),viewport=$('fc-viewport'),surface=$('fc-surface'),nodeHost=$('fc-nodes'),context=$('fc-context'),inspector=$('fc-inspector');
 const chatSuggestions=startPromptSuggestions($('fc-request'),['为这首歌设计雨夜回家的 MV 分镜','让镜头缓慢推进，灯光更温暖','把画布里的素材整理成一个故事','给这首歌设计一张有电影感的封面']);
 let doc=createCanvasDocument(),meta={},projectId='',selection=new Set(),zoom=1,pan={x:100,y:130},drag=null,space=false,tool='select',menuPoint={x:100,y:100},clipboard=null,clipboardMeta={},undo=[],redo=[],signature='',chatSignature='',chatExpanded=false,chatBusy=false,linkFrom=null,selectionBefore=null,pendingRequest=null,ink=[],stroke=null;
 let autoView=false,autoViewSize='';
 let lastFocus=null,uploading=false,disposed=false,viewVisible=false,uploadTarget=null,polishBusy=false,forceInspector=false,seenOutput=null,pendingAssistantResult=null,referenceTarget=null,doubaoUpload=null;
 const promptRequests=new Map();
 const read=()=>bridge.read(),settings=()=>normalizeCanvasSettings(read().studio?.canvasSettings);
 const directorSession=()=>{const id=read().studio?.directorSession;return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id||'')?id:null;};
 const toast=m=>bridge.toast(String(m));
 const center=()=>({x:(viewport.clientWidth/2-pan.x)/zoom-160,y:(viewport.clientHeight*.4-pan.y)/zoom-110});
 const vacant=(at,nodes=doc.nodes,width=360,height=240)=>{let p={...at};for(let i=0;i<nodes.length+2;i++){const hit=nodes.find(n=>n.x<p.x+width+24&&n.x+n.width+24>p.x&&n.y<p.y+height+48&&n.y+n.height+48>p.y);if(!hit)return p;p.x=hit.x+hit.width+64;}return p;};
 const point=e=>{const r=viewport.getBoundingClientRect();return{x:(e.clientX-r.left-pan.x)/zoom,y:(e.clientY-r.top-pan.y)/zoom}};
 const getSelected=()=>doc.nodes.filter(n=>selection.has(n.id));
 const bodyMedia=()=>root.querySelectorAll('video,audio');
 const textChange=(id,patch)=>commit(updateNode(doc,id,patch));
 function checkpoint(){undo.push({doc:copy(doc),meta:copy(meta),ink:copy(ink)});if(undo.length>50)undo.shift();redo=[];}
 function commit(next,{record=true,nextMeta=meta,nextInk=ink}={}){
  validateCanvasDocument(next);nextInk=normalizeCanvasDrawings(nextInk);if(JSON.stringify([next,nextMeta,nextInk])===JSON.stringify([doc,meta,ink]))return true;
  const previous={doc:copy(doc),meta:copy(meta),ink:copy(ink)},nextState={doc:copy(next),meta:copy(nextMeta),ink:copy(nextInk)};
  const ok=bridge.configure({canvas:nextState.doc,canvasMeta:nextState.meta,canvasDrawings:nextState.ink},false);if(ok===false){doc=previous.doc;meta=previous.meta;ink=previous.ink;render();return false;}
  if(record){undo.push(previous);if(undo.length>50)undo.shift();redo=[];}doc=nextState.doc;meta=nextState.meta;ink=nextState.ink;selection=new Set([...selection].filter(id=>doc.nodes.some(n=>n.id===id)));signature='';render();return true;
 }
 function saveMeta(id,patch){const next={...meta,[id]:{...meta[id],...patch}};if(bridge.configure({canvasMeta:copy(next)},false)===false)return false;meta=next;return true;}
 function syncHistory(){
  root.querySelector('[data-fc-action=undo]').disabled=!undo.length;
  root.querySelector('[data-fc-action=redo]').disabled=!redo.length;
 }
 function switchUndo(from,to){if(!from.length)return;const previous={doc:copy(doc),meta:copy(meta),ink:copy(ink)},item=from.at(-1);if(commit(item.doc,{record:false,nextMeta:item.meta,nextInk:item.ink})!==false){from.pop();to.push(previous);syncHistory();}}
 function adaptOpeningView(){
  if(!autoView||!viewVisible||drag||root.hidden||!viewport.clientWidth||!viewport.clientHeight)return;
  const size=window.innerWidth+'x'+window.innerHeight;
  if(autoViewSize===size)return;
  const node=doc.nodes.find(n=>n.type==='audio'&&n.asset?.id===read().source?.id&&!nodeHidden(n))
    ||doc.nodes.find(n=>n.type==='audio'&&!nodeHidden(n));
  if(!node)return;
  autoViewSize=size;
  if(window.innerWidth>650)return;
  const frame=viewport.getBoundingClientRect(),tools=root.querySelector('.fc-right-tools').getBoundingClientRect();
  const headerBottom=Math.max($('fc-chat-open').getBoundingClientRect().bottom,root.querySelector('.fc-topright').getBoundingClientRect().bottom);
  const footerTop=root.querySelector('.fc-bottom-tools').getBoundingClientRect().top;
  const view=initialAudioView(node,frame,tools,headerBottom,footerTop);
  zoom=view.zoom;pan=view.pan;
 }
 function transform(){
  adaptOpeningView();
  root.querySelector('[data-fc-action=zoom-out]').disabled=zoom<=.1;
  root.querySelector('[data-fc-action=zoom-in]').disabled=zoom>=4;
  $('fc-zoom-label').setAttribute('aria-label',`缩放比例 ${Math.round(zoom*100)}%`);
  surface.style.transform=`translate(${pan.x}px,${pan.y}px) scale(${zoom})`;$('fc-zoom-label').textContent=`${Math.round(zoom*100)}%`;const grid=24*zoom*(zoom<.4?4:zoom<.8?2:1);viewport.style.backgroundSize=`${grid}px ${grid}px`;viewport.style.backgroundPosition=`${pan.x}px ${pan.y}px`;placeMediaToolbar();renderMinimap();}
 function zoomTo(next,p={x:viewport.clientWidth/2,y:viewport.clientHeight/2}){autoView=false;next=Math.max(.1,Math.min(4,next));pan={x:p.x-(p.x-pan.x)*next/zoom,y:p.y-(p.y-pan.y)*next/zoom};zoom=next;transform();saveViewport();}
 function saveViewport(){autoView=false;bridge.configure({canvasViewport:{zoom,pan:copy(pan)}},false);}
 function fit(ids){autoView=false;const nodes=ids?doc.nodes.filter(n=>ids.includes(n.id)):doc.nodes;if(!nodes.length){pan={x:100,y:130};zoom=1;transform();return;}const left=Math.min(...nodes.map(n=>n.x)),top=Math.min(...nodes.map(n=>n.y)),right=Math.max(...nodes.map(n=>n.x+n.width)),bottom=Math.max(...nodes.map(n=>n.y+n.height));zoom=Math.max(.1,Math.min(1.25,(viewport.clientWidth-140)/(right-left+80),(viewport.clientHeight-260)/(bottom-top+80)));pan={x:(viewport.clientWidth-(right-left)*zoom)/2-left*zoom,y:90-top*zoom};transform();saveViewport();}
 function frame(type,where=menuPoint){hideMenu();where=vacant(where,doc.nodes,type==='image'||type==='video'?480:360,270);const id=uid();const next=addNode(doc,{id,type,x:where.x,y:where.y,...(type==='image'?{width:480,height:270}:type==='video'?{width:480,height:270}:{}),title:`未命名${names[type]}`,...(type==='text'?{content:''}:{})});selection=new Set([id]);forceInspector=true;commit(next);if(settings().focusNew)fit([id]);
  // Keep the current zoom when a new node fits. Otherwise, reveal it above its editor.
  const box=viewport.getBoundingClientRect(),node=next.nodes.find(n=>n.id===id);
  const panel=inspector.getBoundingClientRect();
  const w=box.width-114,h=(panel.height?Math.min(panel.top-box.top,box.height):box.height)-84;
  if(w>0&&h>0&&node){
   const left=node.x*zoom+pan.x,top=node.y*zoom+pan.y;
   if(left<16||left+node.width*zoom>w+16||top<58||top+node.height*zoom>h+58){
    zoom=Math.max(.1,Math.min(zoom,w/node.width,h/node.height));
    pan={x:16+(w-node.width*zoom)*.5-node.x*zoom,y:58+(h-node.height*zoom)*.5-node.y*zoom};
    transform();saveViewport();
   }
  }
  return id;}
 function choose(id,event={}){forceInspector=false;if(event.shiftKey||event.metaKey||event.ctrlKey){selection.has(id)?selection.delete(id):selection.add(id)}else if(!selection.has(id)||selection.size>1)selection=new Set([id]);renderSelection();if(settings().focusSelection&&selection.size===1)fit([id]);}
 function drawEdges(){const map=new Map(doc.nodes.map(n=>[n.id,n]));$('fc-edges').innerHTML=settings().showConnections?doc.edges.filter(e=>!nodeHidden(doc.nodes.find(n=>n.id===e.source))&&!nodeHidden(doc.nodes.find(n=>n.id===e.target))).map(e=>{const a=map.get(e.source),b=map.get(e.target),x=a.x+a.width,y=a.y+a.height/2,tx=b.x,ty=b.y+b.height/2;return`<g><path data-fc-edge="${esc(e.id)}" d="M ${x} ${y} C ${x+80} ${y},${tx-80} ${ty},${tx} ${ty}"/><text x="${(x+tx)/2}" y="${(y+ty)/2-8}">${esc(e.label||'')}</text></g>`}).join(''):'';}
 function renderInk(){const raw=ink.map(s=>`<path d="${s.points.map((p,i)=>`${i?'L':'M'}${p[0]},${p[1]}`).join(' ')}" fill="none" stroke="${/^#[a-f0-9]{6}$/i.test(s.color)?s.color:'#e7a0d2'}" stroke-width="${Math.max(1,Math.min(20,s.width||3))}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');$('fc-ink').innerHTML=raw;}
 function nodeMedia(n){const url=isSafeUrl(n.asset?.url),thumb=isSafeUrl(n.asset?.thumbnailUrl);if(n.type==='group')return'';if(n.type==='text')return`<textarea data-fc-text="${esc(n.id)}" aria-label="编辑文本 ${esc(n.title)}" placeholder="双击或在这里输入文字…">${esc(n.content||'')}</textarea>`;
  if(url&&n.type==='image')return`<img draggable="false" src="${esc(url)}" alt="${esc(n.title)}"><div class="fc-image-corners">${btn('replace-image','替换图片','upload')}${btn('preview','预览图片','fullscreen')}</div>`;
  if(url&&n.type==='video')return`<video src="${esc(url)}" ${thumb?`poster="${esc(thumb)}"`:''} controls playsinline preload="metadata"></video>`;
  if(url&&n.type==='audio')return`<div class="fc-audio-visual">${icon('music')}<strong>${esc(n.asset?.name||n.title)}</strong><span>${n.asset?.duration?time(n.asset.duration):'音频素材'}</span></div><audio src="${esc(url)}" controls preload="metadata"></audio>`;
  return`<div class="fc-placeholder">${icon(symbols[n.type])}<span>${names[n.type]}画框</span><button data-fc-upload-target="${esc(n.id)}">${icon('upload')}上传</button></div>`;
 }
 function nodeHidden(n){let parent=n.parentId;while(parent){if(meta[parent]?.collapsed)return true;parent=doc.nodes.find(x=>x.id===parent)?.parentId;}return false;}
 function renderNodes(){
  const htmlNodes=doc.nodes.filter(n=>!nodeHidden(n)).sort((a,b)=>(a.type==='group'?0:1)-(b.type==='group'?0:1)).map(n=>`<article class="fc-node fc-${n.type} ${selection.has(n.id)?'is-selected':''}" data-fc-node="${esc(n.id)}" style="z-index:${n.type==='group'?0:1};left:${n.x}px;top:${n.y}px;width:${n.width}px;height:${n.type==='group'&&meta[n.id]?.collapsed?52:n.height}px;${n.type==='group'&&/^#[a-f0-9]{6}$/i.test(meta[n.id]?.color||'')?`border-color:${meta[n.id].color};background:${meta[n.id].color}12`:``}" tabindex="0" aria-label="${names[n.type]} ${esc(n.title||'未命名')}"><header data-fc-drag="${esc(n.id)}">${icon(symbols[n.type])}<button data-fc-title="${esc(n.id)}">${esc(n.title||names[n.type])}</button><span title="画框尺寸">${settings().showDimensions?`${Math.round(n.width)}×${Math.round(n.height)}`:n.asset?.duration?time(n.asset.duration):''}</span><button data-fc-node-more="${esc(n.id)}" aria-label="${esc(n.title||names[n.type])} 更多" aria-controls="fc-context" aria-haspopup="menu" aria-expanded="false">${icon('menu')}</button></header><div class="fc-node-content">${nodeMedia(n)}</div><button class="fc-port fc-port-in" data-fc-port-in="${esc(n.id)}" aria-label="连接到 ${esc(n.title||names[n.type])}"></button><button class="fc-port fc-port-out" data-fc-port-out="${esc(n.id)}" aria-label="从 ${esc(n.title||names[n.type])} 连线"></button><button class="fc-resize" data-fc-resize="${esc(n.id)}" aria-label="调整 ${esc(n.title||names[n.type])} 大小"></button></article>`);
  const current=new Map([...nodeHost.children].map(el=>[el.dataset.fcNode,el])),wanted=new Set();
  for(const html of htmlNodes){const template=document.createElement('template');template.innerHTML=html;const fresh=template.content.firstElementChild,id=fresh.dataset.fcNode,n=doc.nodes.find(n=>n.id===id),old=current.get(id);wanted.add(id);const mediaKey=JSON.stringify([n.type,n.asset?.url||'',n.asset?.thumbnailUrl||'']);
   if(!old){fresh.dataset.mediaKey=mediaKey;nodeHost.append(fresh);continue;}
   for(const control of old.querySelectorAll('.fc-port,.fc-resize'))control.setAttribute('aria-label',fresh.querySelector(control.classList.contains('fc-port-out')?'.fc-port-out':control.classList.contains('fc-port-in')?'.fc-port-in':'.fc-resize').getAttribute('aria-label'));
   old.className=fresh.className;old.style.cssText=fresh.style.cssText;old.setAttribute('aria-label',fresh.getAttribute('aria-label'));
   const oldHeader=old.querySelector('header'),freshHeader=fresh.querySelector('header');if(oldHeader.innerHTML!==freshHeader.innerHTML)oldHeader.replaceChildren(...freshHeader.childNodes);
   if(old.dataset.mediaKey!==mediaKey){old.querySelector('.fc-node-content').replaceChildren(...fresh.querySelector('.fc-node-content').childNodes);old.dataset.mediaKey=mediaKey;}
   else if(n.type==='text'){const input=old.querySelector('textarea');if(input&&document.activeElement!==input&&input.value!==(n.content||''))input.value=n.content||'';}
   else if(n.type==='image'){const image=old.querySelector('img');if(image)image.alt=n.title||'';}
   else if(n.type==='audio'){const title=old.querySelector('.fc-audio-visual strong'),duration=old.querySelector('.fc-audio-visual span');if(title)title.textContent=n.asset?.name||n.title;if(duration)duration.textContent=n.asset?.duration?time(n.asset.duration):'音频素材';}
  }
  for(const [id,element] of current)if(!wanted.has(id))element.remove();
 }
 function renderPorts(){
  if(linkFrom&&!doc.nodes.some(node=>node.id===linkFrom))linkFrom=null;
  nodeHost.classList.toggle('fc-linking',!!linkFrom);
  for(const port of nodeHost.querySelectorAll('[data-fc-port-out]'))port.setAttribute('aria-pressed',String(port.dataset.fcPortOut===linkFrom));
  for(const port of nodeHost.querySelectorAll('[data-fc-port-in]'))port.disabled=!linkFrom||port.dataset.fcPortIn===linkFrom;
 }
 function renderSelection(){renderPorts();root.classList.toggle('fc-has-selection',selection.size>0);nodeHost.querySelectorAll('[data-fc-node]').forEach(el=>el.classList.toggle('is-selected',selection.has(el.dataset.fcNode)));renderInspector();syncSend();renderRefs();renderMediaToolbar();renderMinimap();}
 function placeMediaToolbar(){
  const node=getSelected()[0],bar=$('fc-media-toolbar');
  if(!node||bar.hidden)return;
  const gutter=12;
  const width=viewport.clientWidth,height=viewport.clientHeight;
  bar.style.maxWidth=`${Math.max(120,width-2*gutter)}px`;
  const left=pan.x+(node.x+node.width/2)*zoom-bar.offsetWidth/2;
  const top=pan.y+node.y*zoom-bar.offsetHeight-38;
  bar.style.left=`${viewport.offsetLeft+Math.max(gutter,Math.min(width-bar.offsetWidth-gutter,left))}px`;
  bar.style.top=`${viewport.offsetTop+Math.max(width<651?50:gutter,Math.min(height-bar.offsetHeight-74,top))}px`;
 }
 function renderMediaToolbar(){const n=getSelected()[0],bar=$('fc-media-toolbar');bar.hidden=selection.size!==1||n?.type!=='image'||!n.asset?.url;if(bar.hidden)return;if(!bar.childElementCount)bar.innerHTML=`${btn('image-to-video','生成视频','video')}${btn('annotation','局部编辑','crop')}${btn('vision-layer-split','图层拆分','layers')}${btn('reverse-prompt','反推提示词','book')}${btn('image-presets','预设','users')}${btn('annotation','画笔标注','book')}${btn('image-more','更多','menu')}${btn('remove-object','移除物体','close')}${btn('crop-image','裁剪','crop')}${btn('node-labels','标签','book')}${btn('download-node','下载','download')}`;placeMediaToolbar();}
 function renderRefs(){const nodes=getSelected();$('fc-chat-refs').innerHTML=nodes.map(n=>`<button data-fc-focus="${esc(n.id)}">${icon(symbols[n.type])}${esc(n.title||names[n.type])}${icon('external')}</button>`).join('');}
 let savingPrompt=false;
 function renderInspector(){
  // Saving on blur synchronously refreshes the project before the pending button click.
  if(savingPrompt)return;
  if(editable(document.activeElement)&&inspector.contains(document.activeElement))return;
  const nodes=getSelected();inspector.hidden=!nodes.length||(!settings().clickOpenInspector&&!forceInspector);if(inspector.hidden)return;
  if(nodes.length>1){inspector.innerHTML=`<header><strong>已选择 ${nodes.length} 个素材</strong>${btn('deselect','取消选择','close')}</header><div class="fc-selection-actions">${btn('group','创建分组','layers')}${btn('duplicate','复制副本','duplicate')}${btn('connect','连接素材','link',nodes.length===2?'':'disabled')}${btn('align','水平排列','canvas')}${btn('delete','删除','trash')}</div>`;return;}
  const n=nodes[0],m=meta[n.id]||{};
  if(n.type==='group'){inspector.innerHTML=`<header><strong>${esc(n.title||'分组')}</strong>${btn('deselect','取消选择','close')}</header><div class="fc-selection-actions">${btn('rename-node','重命名','edit')}${btn(meta[n.id]?.collapsed?'group-expand':'group-collapse',meta[n.id]?.collapsed?'展开分组':'折叠分组','scan')}${btn('group-color-picker','分组颜色','palette')}${btn('ungroup','取消分组','scan')}${btn('duplicate','复制副本','duplicate')}${btn('delete','删除分组','trash')}</div>`;return;}
  const type=n.type;
  inspector.innerHTML=`<header><button data-fc-action="node-type" aria-controls="fc-context" aria-haspopup="menu" aria-expanded="false">${icon(symbols[type])}${names[type]}${icon('chevron')}</button><strong>${esc(n.title||names[type])}</strong>${btn('deselect','关闭素材面板','close')}</header>${type==='text'?`<textarea data-fc-inspector-text="${esc(n.id)}" aria-label="文本内容" placeholder="输入文字">${esc(n.content||'')}</textarea>`:`<div class="fc-reference-slots"><button data-fc-action="reference">${icon('plus')} ${type==='video'?'首帧 / 参考图':'添加参考素材'}</button><button data-fc-action="upload">${icon('upload')} 上传${names[type]}</button></div><textarea id="fc-node-prompt" data-node="${esc(n.id)}" aria-label="${names[type]}提示词" maxlength="12000" placeholder="${type==='audio'?'输入需要朗读的台词…':'描述画面、主体、动作、光线与镜头…'}">${esc(m.prompt||'')}</textarea><div id="fc-prompt-highlights" class="fc-prompt-highlights">${settings().promptHighlight?(String(m.prompt||'').match(/【[^】]{1,60}】|\[[^\]]{1,60}\]/g)||[]).map(t=>`<mark>${esc(t)}</mark>`).join(''):''}</div><div class="fc-prompt-tools">${btn('polish','优化提示词','spark')}${btn('style','风格','palette')}</div><div class="fc-generation-params">${type!=='audio'?`<button data-fc-action="ratio" aria-label="画面比例 ${esc(read().studio?.ratio||'16:9')}" aria-controls="fc-context" aria-haspopup="menu" aria-expanded="false">${esc(read().studio?.ratio||'16:9')}${icon('chevron')}</button>`:''}${type==='video'?`<select data-fc-meta="duration" aria-label="视频时长">${Array.from({length:14},(_,i)=>i+2).map(v=>`<option value="${v}" ${Number(m.duration||5)===v?'selected':''}>${v} 秒</option>`).join('')}</select>`:''}${type==='audio'?btn('voices','音色库','music'):''}</div><footer><span>${type==='image'?'Qwen Image 2.0':type==='audio'?'Qwen3 TTS · 台词语音':'阿里万相 · 首帧 / 文生视频'}</span><button data-fc-action="generate-media">${icon('spark')}生成${names[type]}</button></footer>${['image','video'].includes(type)?`<details class="fc-doubao-handoff"><summary>豆包网页版手动创作${icon('chevron')}</summary><div>${btn('doubao-copy','复制提示词','copy')}<a href="${DOUBAO_URL}" target="_blank" rel="noopener noreferrer">打开豆包${icon('external')}</a>${btn('doubao-import','导入结果','upload')}</div></details>`:''}`}${n.asset?.url?`<div class="fc-media-actions">${btn('preview','打开预览','fullscreen')}${type==='audio'?btn('use-audio','用作 MV 音乐','music'):''}${btn('download-node','下载素材','download')}</div>`:''}`;
 }
 function syncSend(){
  const send=$('fc-send');
  send.disabled=chatBusy||polishBusy||!$('fc-request').value.trim();
  send.setAttribute('aria-busy',String(chatBusy));
  send.setAttribute('aria-label',chatBusy?'正在处理':'发送');
  const polish=inspector.querySelector('[data-fc-action=polish]');
  if(polish){
   polish.disabled=chatBusy||polishBusy;
   polish.setAttribute('aria-busy',String(polishBusy));
   polish.querySelector('span').textContent=polishBusy?'正在优化':'优化提示词';
  }
 }
 $('fc-request').addEventListener('input',syncSend);
 function renderChat(){const confirmButton=root.querySelector('[data-fc-action=chat-confirm-mode]');if(confirmButton){const label=read().studio?.canvasConfirm===false?'自动执行':'二次确认';confirmButton.setAttribute('aria-label',label);confirmButton.title=label;confirmButton.querySelector('svg').outerHTML=icon(read().studio?.canvasConfirm===false?'spark':'check');}const messages=read().studio?.canvasChat||[];const s=JSON.stringify(messages);if(s!==chatSignature){chatSignature=s;$('fc-chat-log').innerHTML=messages.length?messages.map(m=>`<article class="fc-message ${m.role==='user'?'from-user':'from-agent'}"><strong>${m.role==='user'?'你':'Osmanthus'}</strong><p>${esc(m.text)}</p></article>`).join(''):`<div class="fc-chat-welcome"><span class="fc-welcome-mark">${icon('bars')}</span><strong>从一个想法开始</strong></div>`;$('fc-chat-log').scrollTop=$('fc-chat-log').scrollHeight;}root.classList.toggle('fc-chat-expanded',chatExpanded);$('fc-chat').classList.toggle('is-expanded',chatExpanded);$('fc-chat-open').hidden=chatExpanded;root.querySelectorAll('[data-fc-action=chat-toggle]').forEach(button=>button.setAttribute('aria-expanded',String(chatExpanded)));syncSend();}
 function message(role,text){const messages=[...(read().studio?.canvasChat||[]),{id:uid(),role,text,at:new Date().toISOString()}].slice(-80);bridge.configure({canvasChat:messages},false);renderChat();}
 function renderMinimap(){const show=settings().minimap;
  root.querySelector('[data-fc-action=minimap]').setAttribute('aria-pressed',String(show));$('fc-minimap').hidden=!show;if(!show)return;const cv=$('fc-minimap').querySelector('canvas'),c=cv.getContext('2d');c.clearRect(0,0,220,140);const nodes=doc.nodes;if(!nodes.length)return;const l=Math.min(0,...nodes.map(n=>n.x)),t=Math.min(0,...nodes.map(n=>n.y)),r=Math.max(1000,...nodes.map(n=>n.x+n.width)),b=Math.max(700,...nodes.map(n=>n.y+n.height)),s=Math.min(200/(r-l),120/(b-t));c.fillStyle='#141416';c.fillRect(0,0,220,140);for(const n of nodes){c.fillStyle=selection.has(n.id)?'#d4ff59':'#616c82';c.fillRect(10+(n.x-l)*s,10+(n.y-t)*s,n.width*s,n.height*s)}c.strokeStyle='#fff7';c.strokeRect(10+(-pan.x/zoom-l)*s,10+(-pan.y/zoom-t)*s,viewport.clientWidth/zoom*s,viewport.clientHeight/zoom*s);}
 function render(){if(disposed)return;syncHistory();$('fc-return-guided').hidden=!directorSession();$('fc-project-title').value=read().title||'未命名项目';root.style.setProperty('--fc-input-size',settings().inputFontSize==='small'?'11px':settings().inputFontSize==='large'?'15px':'13px');viewport.classList.toggle('no-grid',!settings().grid);viewport.dataset.tool=tool;$('fc-empty').hidden=doc.nodes.length>0||ink.length>0;renderNodes();drawEdges();renderInk();renderSelection();renderChat();transform();}
 function sync(p){if(!p)return;if(p.id!==projectId){projectId=p.id;seenOutput=p.generated?.url||null;chatExpanded=typeof p.studio?.canvasSettings?.agentExpanded==='boolean'?p.studio.canvasSettings.agentExpanded:window.innerWidth>650;forceInspector=false;selection.clear();linkFrom=null;undo=[];redo=[];signature='';pendingRequest=null;pendingAssistantResult=null;chatSignature='';const v=p.studio?.canvasViewport;
   autoView=!(Number.isFinite(v?.zoom)&&v.zoom>=.1&&v.zoom<=4&&Number.isFinite(v?.pan?.x)&&Number.isFinite(v?.pan?.y));
   autoViewSize='';
   zoom=Number.isFinite(v?.zoom)?Math.max(.1,Math.min(4,v.zoom)):1;pan=Number.isFinite(v?.pan?.x)&&Number.isFinite(v?.pan?.y)?copy(v.pan):{x:100,y:130};}
  const next=p.studio?.canvas;try{const d=next?createCanvasDocument(next):createCanvasDocument(),drawings=normalizeCanvasDrawings(p.studio?.canvasDrawings??[]);const s=JSON.stringify([d,p.studio?.canvasMeta,drawings,p.generated,p.source,p.title,p.studio?.canvasSettings]);if(signature!==s){doc=d;meta=copy(p.studio?.canvasMeta||{});ink=drawings;selection=new Set([...selection].filter(id=>doc.nodes.some(n=>n.id===id)));signature=s;render();}else renderChat();if(viewVisible&&!next&&p.source.id!=='sample'&&!bridge.busy())ensureSource();if(!p.generated)seenOutput=null;else if(p.generated.url!==seenOutput&&!bridge.busy()){seenOutput=p.generated.url;if(!doc.nodes.some(n=>n.asset?.url===p.generated.url)){const x=doc.nodes.length?Math.max(...doc.nodes.map(n=>n.x+n.width))+100:80;commit(addNode(doc,{type:'video',x,y:80,title:p.title+' · 已生成 MV',asset:{url:p.generated.url,name:p.title+'.mp4',duration:p.duration}}));}}}catch(e){toast(e.message);}
 }
 function ensureSource(){const p=read();if(p.studio?.canvas)return;let next=createCanvasDocument();if(p.source.id!=='sample'){next=addNode(next,{type:'audio',x:80,y:70,title:p.title,asset:{id:p.source.id,url:p.source.url,name:p.source.name||p.title,duration:p.source.duration}});if(p.studio?.prompt)next=addNode(next,{type:'text',x:480,y:70,title:'MV 创作想法',content:p.studio.prompt});}if(p.generated?.url)next=addNode(next,{type:'video',x:480,y:350,title:'已生成的 MV',asset:{url:p.generated.url,name:p.title,duration:p.duration}});commit(next,{record:false});}
 async function activate({blank=false}={}){viewVisible=true;if(blank){await bridge.newCanvas();sync(read());}else{sync(read());ensureSource();}requestAnimationFrame(()=>{transform();viewport.focus()});}
 function visible(value){viewVisible=value;if(!value){bodyMedia().forEach(m=>m.pause());hideMenu();overlay.hidden=true;}else{sync(read());if(!bridge.busy()&&!read().studio?.canvas)ensureSource();}}
 const uploadMaterials=async(files,options={})=>{if(!files?.length)return[];if(uploading)throw Error('素材正在上传');uploading=true;root.classList.add('is-uploading');try{return await bridge.uploadMaterials(Array.from(files),options);}finally{uploading=false;root.classList.remove('is-uploading')}};
 async function addMaterials(materials,at=center(),metadata={}){let next=doc;const nextMeta=copy(meta),ids=[];for(const [i,item]of materials.entries()){const type=item.kind||item.type,asset=item.asset||{id:item.id,url:item.url,name:item.name,mimeType:item.mimeType,duration:item.duration};if(!names[type]||type==='group')continue;const id=uid(),position=vacant({x:at.x+(i%3)*380,y:at.y+Math.floor(i/3)*300},next.nodes);next=addNode(next,{id,type,x:position.x,y:position.y,title:item.name||item.title||names[type],...(type==='text'?{content:item.content||''}:{asset})});ids.push(id);if(Object.keys(metadata).length)nextMeta[id]=copy(metadata);if(metadata.originNodeId&&next.nodes.some(n=>n.id===metadata.originNodeId))next=connectNodes(next,metadata.originNodeId,id);}if(commit(next,{nextMeta})===false)throw Error('素材已保存，画布暂时繁忙，请重新放入');selection=new Set(ids);renderSelection();return ids;}
 const panels=mountReferencePanels({read,configure:(p,i)=>bridge.configure(p,i),toast,listMaterials:bridge.listMaterials,uploadMaterials,onSelectAssets:async materials=>{const target=referenceTarget;const chosen=target?materials.filter(m=>(m.kind||m.type)==='image'):materials;if(target&&!chosen.length)throw Error('参考生成需选择图片素材');const ids=await addMaterials(chosen);if(target&&doc.nodes.some(n=>n.id===target)){let next=doc;for(const id of ids.slice(0,3))next=connectNodes(next,id,target);commit(next);selection=new Set([target]);renderSelection();}referenceTarget=null;},onStyle:style=>{if(style.renderStyle)bridge.setStyle(style.renderStyle);bridge.configure({selectedReferenceStyle:style},false);renderInspector();},onAgent:agent=>{bridge.configure({selectedAgent:agent},false)},onSkill:skill=>{$('fc-request').value=skill.prompt||skill.description||skill.name;syncSend();$('fc-request').focus()},onTemplate:template=>templateLibrary.open(),onSettings:s=>{bridge.configure({canvasSettings:s},false);render();},getShareUrl:()=>{const u=new URL(location.href);u.searchParams.delete('music');if(read().id!=='draft')u.searchParams.set('canvas',read().id);u.hash='canvas';return u.href},getExportData:()=>copy(read())},{models:[{id:'qwen-image',name:'Qwen Image 2.0',category:'image',description:'文生图与参考图编辑',available:!!bridge.capabilities()?.canvas?.image?.available},{id:'aliyun-wan',name:'阿里万相',category:'video',description:'文生视频和首帧生成视频',available:!!bridge.capabilities()?.aliyunVideo?.available},{id:'qwen-speech',name:'Qwen3 TTS',category:'audio',description:'4个预设音色生成台词语音',available:!!bridge.capabilities()?.canvas?.speech?.available}],agents:[{id:'osmanthus-director',name:'Osmanthus Agent',category:'image',description:'规划画布与AI分镜',available:!!bridge.capabilities()?.deepseek}]},{allowModelSelection:false});
 const settingsActions={'image-edit':'annotation','image-reverse-prompt':'reverse-prompt','image-character-views':'preset-character','image-face-views':'preset-face','image-prop-views':'preset-prop','image-scene-grid':'preset-grid','image-lighting':'relight','image-upscale-2x':'vision-upscale','image-upscale-4x':'vision-upscale-4x','image-keep-object':'vision-remove-background','image-keep-person':'vision-remove-background','image-outpaint':'outpaint','image-remove-object':'remove-object','image-depth':'vision-depth','video-extract-audio':'extract-node-audio','video-crop':'editor'};
 const hiddenSettingsActions=[...REMOVED_ACTIONS,...Object.keys(settingsActions).filter(name=>REMOVED_ACTIONS.has(settingsActions[name]))];
 const canvasSettings=mountCanvasSettings({hiddenActions:hiddenSettingsActions,read,configure:(p,i)=>bridge.configure(p,i),toast,onApply:s=>{chatExpanded=s.agentExpanded;render();},availableActions:['select-all','copy','paste','duplicate','delete','undo','redo','group','ungroup','add-image','add-video','add-audio','select-tool','hand-tool','projects','minimap','fit','zoom-in','zoom-out','zoom-100','zoom-200','group-expand','group-collapse','group-color','group-color-picker','group-color-next','crop-image','transform-image','annotation','camera','draw','use-audio',...Object.keys(settingsActions)].filter(a=>!hiddenSettingsActions.includes(a)),onAction:(name,payload)=>action(settingsActions[name]||name,null,{...payload}),onShortcutsChange:shortcuts=>bridge.configure({canvasSettings:{...settings(),shortcuts}},false)});
 const appliedGenerations=new Set();
 const mediaPanel=mountCanvasMediaPanel({read,configure:(p,i)=>bridge.configure(p,i),toast,generate:bridge.canvasGeneration,getJob:bridge.canvasGenerationJob,listJobs:bridge.canvasGenerationJobs,importReference:bridge.canvasTemplateReference,uploadMaterials,onResult:async job=>{
  if(job.project_id!==read().id)throw Error('生成结果保留在原工程，未放入其他画布');
  if(appliedGenerations.has(job.id)||doc.nodes.some(n=>meta[n.id]?.generationId===job.id))return;
  const ids=await addMaterials([job.material],center(),{generationId:job.id,originNodeId:job.node_id||doc.nodes.find(n=>n.asset?.id===job.references?.[0])?.id,templateId:job.template_id,prompt:job.prompt,executionPrompt:job.compiledPrompt,provider:job.provider,duration:job.duration,voice:job.voice});if(!ids.length)throw Error('素材已保存，暂未写入画布');appliedGenerations.add(job.id);
 }});
 const editorPanel=mountCanvasEditorPanel({read,configure:(p,i)=>bridge.configure(p,i),toast,edit:bridge.canvasEdit,extractAudio:bridge.canvasExtractAudio,transcribe:bridge.canvasTranscribe,onAddMaterials:(items,ctx)=>{if(ctx?.project_id&&ctx.project_id!==read().id)throw Error('工程已切换，素材保存在原画布');return addMaterials(items);},assetId:canvasAssetId});
 const disabledPanel={open(){toast('当前保留 MV 核心创作流程');},destroy(){}};const previs=disabledPanel,templateLibrary=disabledPanel,directorTools=disabledPanel;
 async function generateSelected(extra={}){const n=getSelected()[0];if(!n)return;const m=meta[n.id]||{},refs=doc.edges.filter(e=>e.target===n.id).map(e=>doc.nodes.find(x=>x.id===e.source)).filter(x=>x?.type==='image'&&x.asset?.url);if(n.type==='image'&&n.asset?.url)refs.unshift(n);return mediaPanel.open({kind:n.type==='audio'?'speech':n.type,node:n,prompt:m.prompt||'',duration:Number(m.duration||5),voice:m.voice||'Cherry',references:refs.slice(0,3).map(x=>({id:canvasAssetId(x.asset),url:x.asset.url,name:x.title})),...extra});}
 async function localVision(operation){const n=getSelected()[0];if(!n?.asset)return;const origin=read().id,id=canvasAssetId(n.asset);toast('正在处理图片，完成后加入新素材');const job=await bridge.canvasVision({request_id:uid(),material_id:id,operation:operation==='upscale-4x'?'upscale':operation,...(operation.startsWith('upscale')?{scale:operation==='upscale-4x'?4:2}:{}),...(operation==='grid-split'?{rows:3,columns:3}:{})});if(read().id!==origin)throw Error('工程已切换，处理结果已保存在资产库');await addMaterials(job.materials);toast('处理完成，原图已保留');}

 const imageFrameTools=mountImageFrameTools({read,toast,uploadMaterials,onSave:({originalNodeId,material,width,height})=>{const original=doc.nodes.find(n=>n.id===originalNodeId);if(!original)throw Error('原素材已移除，副本已保存在资产库');const id=uid(),frameWidth=360,frameHeight=Math.max(120,Math.min(600,frameWidth*height/width)),asset=material.asset||{id:material.id,url:material.url,name:material.name};selection=new Set([id]);return commit(addNode(doc,{id,type:'image',x:original.x+original.width+60,y:original.y,width:frameWidth,height:frameHeight,title:material.name||original.title+' · 编辑副本',asset}),{nextMeta:{...meta,[id]:{originNodeId:originalNodeId,editedWidth:width,editedHeight:height}}});}});
 const aiMVPanel=mountAIMVPanel({bridge,getShots:plan=>plan.shots.map(s=>{const n=doc.nodes.find(n=>meta[n.id]?.aiMVPlanId===plan.id&&meta[n.id]?.aiMVShotId===s.id);return n?{...s,label:n.title,prompt:meta[n.id]?.prompt||s.prompt}:s;}),onPlan:plan=>{
  let next=doc;const nextMeta=copy(meta),ids=[];
  for(const s of plan.shots){let n=next.nodes.find(n=>nextMeta[n.id]?.aiMVPlanId===plan.id&&nextMeta[n.id]?.aiMVShotId===s.id);if(!n){const at=vacant({x:520,y:80},next.nodes,480,270),id=uid();next=addNode(next,{id,type:'video',x:at.x,y:at.y,width:480,height:270,title:s.label});n=next.nodes.find(n=>n.id===id);}else next=updateNode(next,n.id,{title:s.label});nextMeta[n.id]={...nextMeta[n.id],aiMVPlanId:plan.id,aiMVShotId:s.id,prompt:s.prompt,duration:5};ids.push(n.id);}
  bridge.configure({aiMVPlan:copy(plan)},false);commit(next,{nextMeta});selection=new Set(ids);renderSelection();
 },onJob:job=>{
  let next=doc;const nextMeta=copy(meta);
  for(const s of job.shots){let n=next.nodes.find(n=>nextMeta[n.id]?.aiMVPlanId===job.plan.id&&nextMeta[n.id]?.aiMVShotId===s.id);if(!n){const at=vacant({x:520,y:80},next.nodes,480,270),id=uid();next=addNode(next,{id,type:'video',x:at.x,y:at.y,width:480,height:270,title:s.label});n=next.nodes.find(n=>n.id===id);}next=updateNode(next,n.id,{title:s.label,asset:{url:s.url,name:s.label+'.mp4',duration:5,...(s.thumbnailUrl?{thumbnailUrl:s.thumbnailUrl}:{})}});nextMeta[n.id]={...nextMeta[n.id],aiMVPlanId:job.plan.id,aiMVShotId:s.id,jobId:job.id,prompt:s.prompt,duration:5};}
  commit(next,{nextMeta});
 }});
 let menuAnchor=null;
 function hideMenu(restore=false){
  const anchor=menuAnchor;
  menuAnchor=null;
  if(anchor?.hasAttribute('aria-haspopup'))anchor.setAttribute('aria-expanded','false');
  context.hidden=true;context.replaceChildren();
  if(restore)(anchor?.isConnected?anchor:viewport).focus({preventScroll:true});
 }
 context.addEventListener('keydown',event=>{
  // Menu navigation must never move or delete a selected canvas node.
  event.stopPropagation();
  if(event.key==='Escape'){event.preventDefault();hideMenu(true);return;}
  if(event.key==='Tab'){hideMenu(true);return;}
  if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
  event.preventDefault();
  const choices=[...context.querySelectorAll('button:enabled')];
  const index=choices.indexOf(document.activeElement);
  const step=event.key==='ArrowUp'?-1:1;
  const next=event.key==='Home'?0:event.key==='End'?choices.length-1:(index+step+choices.length)%choices.length;
  choices[next]?.focus();
 });
 function openMenu(items,position){
  const trigger=document.activeElement?.closest('[aria-controls="fc-context"]');
  hideMenu();
  menuAnchor=trigger||viewport;
  if(trigger)trigger.setAttribute('aria-expanded','true');
  items=items.filter(item=>item==='hr'||!REMOVED_ACTIONS.has(item[0]))
    .filter((item,i,list)=>item!=='hr'||i>0&&i<list.length-1&&list[i-1]!=='hr');
  const rect=root.getBoundingClientRect(),p=position||{x:rect.right-260,y:rect.top+65};context.innerHTML=items.map(item=>item==='hr'?'<hr>':`<button role="${item[5]===undefined?'menuitem':'menuitemradio'}" ${item[5]===undefined?'':`aria-checked="${item[5]}"`} data-fc-action="${item[0]}" ${item[3]?'disabled':''}>${icon(item[2]||'settings')}<span>${esc(item[1])}</span>${item[5]?icon('check'):''}${item[4]?`<kbd>${esc(item[4])}</kbd>`:''}</button>`).join('');context.hidden=false;const cr=context.getBoundingClientRect();context.style.left=`${Math.max(8,Math.min(p.x-rect.left,rect.width-cr.width-8))}px`;context.style.top=`${Math.max(8,Math.min(p.y-rect.top,rect.height-cr.height-8))}px`;
  context.querySelector('button:enabled')?.focus({preventScroll:true});
 }
 function addMenu(p){openMenu([['add-image','图片','image'],['add-video','视频','video'],['add-audio','音频','music'],['add-text','文本','text'],['director','3D 导演台','crop'],['previs','AI 3D 预演 · Beta','crop'],['editor','AI 剪辑','cut'],['upload','上传素材','upload'],'hr',['assets','素材库','folder'],['paste','粘贴','paste',!clipboard,'⌘V'],['select-all','全选','scan',!doc.nodes.length,'⌘A'],['fit','适应画布','fullscreen']],p);}
 function nodeMenu(p){const nodes=getSelected(),n=nodes[0];openMenu([['preview','打开预览','fullscreen',nodes.length!==1||!n?.asset?.url],['reference','添加为参考','link'],'hr',['copy','复制','copy',false,'⌘C'],['duplicate','创建副本','duplicate',false,'⌘D'],['rename-node','重命名','edit',nodes.length!==1],['group','创建分组','layers',nodes.length<2,'⌘G'],['ungroup','取消分组','scan',!nodes.some(n=>n.type==='group')],['connect','连接选中素材','link',nodes.length!==2],['disconnect','删除相关连线','link',!doc.edges.some(edge=>selection.has(edge.source)||selection.has(edge.target))],['download-node','下载素材','download',nodes.length!==1||!n?.asset?.url],'hr',['delete','删除','trash',false,'⌫']],p);}
 function ratioMenu(anchor){const r=anchor.getBoundingClientRect();openMenu(RATIOS.map(ratio=>[`ratio-${ratio}`,ratio,'crop',false,null,ratio===(read().studio?.ratio||'16:9')]),{x:r.left,y:r.bottom+8});}
 async function projectsDialog(){const entries=await bridge.listProjects();const items=entries.projects||entries;bridge.modal('我的画布',`<div class="fc-project-list"><div class="fc-project-list-tools">${btn('new-project','新建画布','plus')}${btn('import','导入工程','upload')}${btn('archives','回收站','trash')}</div>${items.length?items.map(p=>`<article><button data-fc-open-project="${esc(p.id)}"><span>${icon('canvas')}</span><strong>${esc(p.title||'未命名画布')}</strong><small>${p.nodeCount||0} 个素材 · ${new Date(p.updatedAt).toLocaleDateString('zh-CN')}</small></button><div><button data-fc-duplicate-project="${esc(p.id)}" aria-label="创建副本 ${esc(p.title||'未命名画布')}">${icon('duplicate')}创建副本</button><button data-fc-archive-project="${esc(p.id)}" aria-label="移入回收站 ${esc(p.title||'未命名画布')}">${icon('trash')}移入回收站</button></div></article>`).join(''):'<p class="muted">还没有保存的画布。</p>'}</div>`);}
 async function archivesDialog(){const entries=await bridge.listProjects({archived:true});const items=entries.projects||entries;bridge.modal('画布回收站',`<div class="fc-project-list"><div class="fc-project-list-tools">${btn('projects','我的画布','back')}</div>${items.length?items.map(p=>`<article><strong>${esc(p.title)}</strong><button data-fc-restore-project="${esc(p.id)}" aria-label="恢复画布 ${esc(p.title||'未命名画布')}">${icon('undo')}恢复画布</button></article>`).join(''):'<p class="muted">回收站为空。</p>'}</div>`);}
 function modalActions(action,label,{cancel='dismiss-dialog',id='',danger=false}={}){
  return `<div class="panel-footer fc-modal-actions">
   <button type="button" class="secondary" data-fc-action="${cancel}">取消</button>
   <button type="button" class="${danger?'fc-destructive':'primary'}" data-fc-action="${action}" data-node-id="${esc(id)}">${icon(danger?'trash':'check')}${esc(label)}</button>
  </div>`;
 }
 function previewChanges(operations){
  const verbs={add:['plus','新增'],remove:['trash','删除'],move:['hand','移动']};
  return operations.map(op=>{
   const [symbol,verb]=verbs[op.op]||['edit','修改'];
   const node=op.node||doc.nodes.find(item=>item.id===op.id);
   return `<li data-change="${esc(op.op)}">${icon(symbol)}<span>${verb}</span><strong>${esc(node?.title||names[node?.type]||'所选素材')}</strong></li>`;
  }).join('');
 }
 async function send(){const text=$('fc-request').value.trim();if(!text||chatBusy||polishBusy)return;const selectedImage=getSelected().find(n=>n.type==='image'&&n.asset?.url);if(selectedImage&&/(?:改成|修改|移除|换成|修图|打光|表情|编辑|扩展|背景)/.test(text))return generateSelected({kind:'image',prompt:text});if(/(?:生成|创作|画一|制作).*(?:图片|海报|封面|插画|场景图)/.test(text))return mediaPanel.open({kind:'image',prompt:text});if(read().source.id!=='sample'&&/(?:生成|制作|创作|规划).*(?:MV|视频|分镜)|(?:MV|视频|分镜).*(?:生成|制作|创作|规划)/i.test(text)){bridge.configure({prompt:text},false);return aiMVPanel.open({autoPlan:true});}if(!bridge.canvasAssistant)return toast('画布助手尚未接入');chatBusy=true;chatExpanded=true;const base=JSON.stringify(doc),origin=read().id,ids=[...selection].sort(),key=JSON.stringify([origin,'canvas',text,base,ids]);const request=pendingRequest?.key===key?pendingRequest:{request_id:uid(),instruction:text,key};const repeated=pendingRequest===request;pendingRequest=request;if(!repeated)message('user',text);renderChat();try{const result=await bridge.canvasAssistant({request_id:request.request_id,mode:'canvas',instruction:text,canvas:copy(doc),selected_ids:ids});if(origin!==read().id||base!==JSON.stringify(doc))throw Error('画布在助手处理时已修改，结果未覆盖当前画布');if(result.nextCanvas){if(read().studio?.canvasConfirm!==false&&result.operations?.length){pendingAssistantResult={origin,base,result,text};bridge.modal('确认画布调整',`<ul class="fc-changes">${previewChanges(result.operations)}</ul>${modalActions('apply-assistant-result',`应用 ${result.operations.length} 项`,{cancel:'cancel-assistant-result'})}`);
  $('modal').querySelector('[data-fc-action=cancel-assistant-result]').focus();message('assistant','调整方案已准备好，确认后写入画布。');}else{if(commit(result.nextCanvas)===false)throw Error('当前正在执行其他操作，结果尚未写入工程');message('assistant',result.message||'已更新画布。');}}else message('assistant',result.message||result.text||'没有可执行的修改。');if(!pendingAssistantResult)pendingRequest=null;if($('fc-request').value.trim()===text)$('fc-request').value='';}catch(e){if(origin===read().id)message('assistant',e.message);toast(e.message);}finally{chatBusy=false;renderChat();}}
 async function polish(){const n=getSelected()[0];if(!n||polishBusy||chatBusy)return;const text=$('fc-node-prompt')?.value.trim();if(!text)return toast('先输入提示词');saveMeta(n.id,{prompt:text});const origin=read().id,base=copy(doc),key=JSON.stringify([origin,'prompt',n.id,text,base]);let request_id=promptRequests.get(key);if(!request_id){request_id=uid();promptRequests.set(key,request_id);}polishBusy=true;syncSend();try{const result=await bridge.canvasAssistant({request_id,mode:'prompt',instruction:text,canvas:base,selected_ids:[n.id]});const activePrompt=$('fc-node-prompt');if(origin!==read().id||!doc.nodes.some(x=>x.id===n.id)||meta[n.id]?.prompt!==text||(activePrompt?.dataset.node===n.id&&activePrompt.value.trim()!==text))throw Error('素材或提示词已变化，优化结果未覆盖现有内容');if(result.text){if(saveMeta(n.id,{prompt:result.text})===false)throw Error('优化结果尚未写入工程');if(getSelected().length===1&&getSelected()[0].id===n.id){const input=$('fc-node-prompt');if(input?.dataset.node===n.id)input.value=result.text;}toast('提示词已优化');}}catch(e){toast(e.message);}finally{polishBusy=false;syncSend();}}
 async function action(name,el,event){if(REMOVED_ACTIONS.has(name))return;const selected=getSelected(),n=selected[0];
  const toggled=el?.hasAttribute('aria-haspopup')&&menuAnchor===el;
  hideMenu(!!el&&context.contains(el));
  if(toggled)return;
  if(name==='dismiss-dialog')return $('modal').close();
  if(name==='canvas-list'){bridge.modal('画布素材列表',`<div class="fc-canvas-list">${doc.nodes.length?doc.nodes.map(node=>`<button data-fc-locate-node="${esc(node.id)}">${icon(symbols[node.type])}<span>${esc(node.title||names[node.type])}</span><small>${esc(names[node.type]||'素材')}</small></button>`).join(''):'<p>画布中还没有素材</p>'}</div>`);return;}if(name==='undo')return switchUndo(undo,redo);if(name==='redo')return switchUndo(redo,undo);if(name==='zoom-200')return zoomTo(2);
  if(['group-expand','group-collapse'].includes(name)){const nextMeta=copy(meta);for(const g of selected.filter(x=>x.type==='group'))nextMeta[g.id]={...nextMeta[g.id],collapsed:name==='group-collapse'};return commit(doc,{nextMeta});}
  if(name==='group-color'){const color=event?.color||settings().groupColor;if(!/^#[a-f0-9]{6}$/i.test(color))throw Error('分组颜色无效');const nextMeta=copy(meta);for(const g of selected.filter(x=>x.type==='group'))nextMeta[g.id]={...nextMeta[g.id],color};return commit(doc,{nextMeta});}
  if(name==='group-color-next'){const colors=['#ec4899','#facc15','#a855f7','#3b82f6','#22c55e','#ffffff'],old=meta[n?.id]?.color||'#ffffff';return action('group-color',null,{color:colors[(colors.indexOf(old)+1)%colors.length]});}
  if(name==='group-color-picker'){bridge.modal('分组颜色',`<input type="color" aria-label="分组颜色" id="fc-group-color" value="${esc(meta[n?.id]?.color||settings().groupColor)}">${modalActions('apply-group-color','应用颜色')}`);return;}if(name==='apply-group-color'){if(await action('group-color',null,{color:$('fc-group-color').value})===false)return;document.getElementById('modal').close();return;}
  if(name==='extract-node-audio'&&n?.asset){const origin=read().id;const r=await bridge.canvasExtractAudio({request_id:uid(),asset_id:canvasAssetId(n.asset),start:0,end:Math.min(n.asset.duration||5,60)});if(origin!==read().id)throw Error('工程已切换，音轨已保存在素材库');return addMaterials(r.materials);}
  if(name.startsWith('ratio-')){bridge.configure({ratio:name.slice(6)},true);renderInspector();return;}
  if(['add-image','add-video','add-audio','add-text'].includes(name))return frame(name.slice(4),menuPoint);
  if(name==='return-guided'){const id=directorSession();if(!id)return;await bridge.flushSave(true);bridge.pause();location.assign(localUrl('/director.html?session='+id));return;}
  if(name==='home')return onHome();
  if(name==='home-menu')return openMenu([['home','返回首页','back'],['projects','我的画布','layers'],['new-project','新建画布','plus'],['downloads','下载','download'],['music','音乐工作台','music']],{x:20,y:65});
  if(name==='music'){await bridge.flushSave(true);bridge.pause();location.assign(document.getElementById('back-to-music')?.href||musicUrl());return;}
  if(name==='downloads')return onDownloads();
  if(name==='new-project'){document.getElementById('modal').close();await bridge.newCanvas();sync(read());return;}
  if(name==='projects')return projectsDialog();
  if(name==='archives')return archivesDialog();
  if(name==='more'){const r=el.getBoundingClientRect();return openMenu([['save-project','保存工程','save'],['rename-project','重命名项目','edit'],['duplicate-project','创建项目副本','duplicate'],['export','保存工程 JSON','download'],['import','导入工程 JSON','upload'],['history','历史版本','history'],'hr',['settings','画布设置','settings'],['shortcuts','快捷键','info']],{x:r.left,y:r.bottom+8});}
  if(name==='rename-project'){$('fc-project-title').focus();$('fc-project-title').select();return;}
  if(name==='duplicate-project'){await bridge.duplicateProject(read().id,{open:true});sync(read());return;}
  if(name==='export')return downloadJSON();if(name==='save-project'){await bridge.flushSave(true);toast('工程已保存');return;}
  if(name==='import')return $('fc-import').click();
  if(name==='share')return panels.openShare();
  if(name==='style')return panels.openStyle();
  if(name==='assets'){referenceTarget=null;return panels.openAssets();}if(name==='reference'){referenceTarget=n?.id||null;return panels.openAssets({type:'image'});}
  if(name==='voices')return panels.openAssets({library:'voices'});
  if(name==='models')return panels.openModels({category:'image'});
  if(name==='skills')return panels.openSkills();
  if(name==='templates')return templateLibrary.open();
  if(name==='settings')return canvasSettings.open();
  if(name==='ratio')return ratioMenu(el);
  if(name==='history')return bridge.history();
  if(name==='doubao-copy'&&n&&['image','video'].includes(n.type)){const input=$('fc-node-prompt'),prompt=doubaoPrompt(input?.dataset.node===n.id?input.value:meta[n.id]?.prompt);if(saveMeta(n.id,{prompt})===false)throw Error('提示词未保存，请稍后重试');try{await navigator.clipboard.writeText(prompt);toast('提示词已复制，请在豆包粘贴');}catch{input?.focus();input?.select();toast('无法自动复制，请手动复制已选中的提示词');}return;}
  if(name==='doubao-import'&&n&&['image','video'].includes(n.type)){doubaoUpload={projectId:read().id,nodeId:n.id,type:n.type};uploadTarget=null;return $('fc-file').click();}
  if(name==='upload'){doubaoUpload=null;uploadTarget=n&&!n.asset&&['image','video','audio'].includes(n.type)?n.id:null;menuPoint=center();return $('fc-file').click();}
  if(name==='replace-image'&&n?.type==='image'){doubaoUpload=null;uploadTarget=n.id;return $('fc-file').click();}
  if((name==='crop-image'||name==='transform-image')&&n?.type==='image')return imageFrameTools.open({node:n,mode:name==='crop-image'?'crop':'transform'});
  if(name==='generate-media')return generateSelected();if(name==='image-to-video')return generateSelected({kind:'video',prompt:'保持参考画面的主体和风格，镜头缓慢向前移动，人物与街景自然运动，连续稳定的电影镜头。'});
  if(name==='editor')return editorPanel.open({nodes:doc.nodes,selectedIds:[...selection]});
  if(name.startsWith('vision-'))return localVision(name.slice(7));
  if(name==='reverse-prompt'&&n?.asset){const origin=read().id,id=n.id;const result=await bridge.canvasAnalyze({request_id:uid(),references:[canvasAssetId(n.asset)],prompt:'反推这张参考图的可执行创作提示词'});if(origin!==read().id||!doc.nodes.some(x=>x.id===id))throw Error('工程或素材已变化，未覆盖提示词');saveMeta(id,{prompt:result.prompt});renderInspector();toast('已根据图片内容生成提示词');return;}
  const imagePrompts={'preset-character':'保留参考角色外观与服饰，生成同一角色的正面、侧面、背面三视图，横向排列，统一背景，无额外人物。','preset-face':'保留参考人物五官和发型，生成正面、左右侧面的脸部三视图，面部比例统一。','preset-prop':'保留参考物品，生成正面、侧面、背面三视图，清晰的产品造型结构。','preset-grid':'保留场景设计和视觉风格，生成3行3列的不同视角场景宫格图，分隔清晰，统一色彩和光照。','relight':'保持主体、构图和细节不变，改为柔和电影侧光，清晰层次，自然阴影。','expression':'保持同一人物身份、构图、服装不变，仅将表情调整为自然微笑。','outpaint':'向四周延展原图场景，保留原主体外观和中心构图，新增部分自然衔接，不增加文字。','remove-object':'移除我用标注指出的物体，以周边背景自然补全，保留其他部分。'};
  if(imagePrompts[name]){if(name==='remove-object')return directorTools.open({tool:'annotation',reference:{...n.asset,nodeId:n.id,name:n.title}});return generateSelected({prompt:imagePrompts[name]});}
  if(name==='image-presets'){const r=el.getBoundingClientRect();return openMenu([['preset-character','角色三视图','users'],['preset-face','脸部三视图','users'],['preset-prop','道具三视图','canvas'],['preset-grid','场景宫格图','canvas']],{x:r.left,y:r.bottom+8});}
  if(name==='image-more'){const r=el.getBoundingClientRect();return openMenu([['relight','打光','palette'],['expression','表情微调','users'],['vision-upscale','图片高清 · 2倍','scan'],['vision-depth','深度提取','canvas'],['transform-image','旋转与镜像','crop'],['vision-remove-background','去除背景','canvas'],['outpaint','AI图像扩展','fullscreen'],['camera','多视角','crop'],['vision-grid-split','宫格拆分 · 3×3','grid']],{x:r.left,y:r.bottom+8});}
  if(name==='node-labels'&&n){bridge.modal('素材标签',`<div class="field"><label for="fc-node-labels">用逗号分隔，最多 8 个标签</label><input id="fc-node-labels" maxlength="160" value="${esc((meta[n.id]?.labels||[]).join('，'))}"></div>${modalActions('save-node-labels','保存标签',{id:n.id})}`);$('fc-node-labels').focus();return;}
  if(name==='save-node-labels'){if(saveMeta(el.dataset.nodeId,{labels:$('fc-node-labels').value.split(/[,，]/).map(s=>s.trim().slice(0,20)).filter(Boolean).slice(0,8)})===false)return;document.getElementById('modal').close();return;}
  if(name==='add-menu'){menuPoint=center();const r=el.getBoundingClientRect();return addMenu({x:r.left-230,y:r.top});}
  if(name==='director')return previs.open({reference:n?.type==='image'?n.asset:null});
  if(name==='previs')return previs.open({reference:n?.type==='image'?n.asset:null});
  if(name==='node-type'){const box=el.getBoundingClientRect();return openMenu(['image','video','audio','text'].map(type=>[`add-${type}`,`新建${names[type]}画框`,symbols[type]]),{x:box.left,y:box.bottom+8});}
  if(name==='select-tool'||name==='hand-tool'){tool=name==='select-tool'?'select':'hand';viewport.dataset.tool=tool;root.querySelector('[data-fc-action=select-tool]').setAttribute('aria-pressed',tool==='select');root.querySelector('[data-fc-action=hand-tool]').setAttribute('aria-pressed',tool==='hand');return;}
  if(name==='deselect'){linkFrom=null;forceInspector=false;selection.clear();renderSelection();return;}
  if(name==='select-all'){selection=new Set(doc.nodes.map(n=>n.id));renderSelection();return;}
  if(name==='copy'){clipboard=copySelection(doc,[...selection]);clipboardMeta=Object.fromEntries(clipboard.nodes.filter(n=>meta[n.id]).map(n=>[n.id,copy(meta[n.id])]));toast('素材已复制');return;}
  if(name==='paste'){if(!clipboard)return;const before=new Set(doc.nodes.map(n=>n.id));const next=pasteSelection(doc,clipboard),added=next.nodes.filter(n=>!before.has(n.id)),nextMeta=copy(meta);added.forEach((n,i)=>{const old=clipboard.nodes[i];if(clipboardMeta[old.id])nextMeta[n.id]=copy(clipboardMeta[old.id]);});selection=new Set(added.map(n=>n.id));commit(next,{nextMeta});return;}
  if(name==='duplicate'){if(!selected.length)return;const before=new Set(doc.nodes.map(n=>n.id));const clip=copySelection(doc,[...selection]),next=duplicateNodes(doc,[...selection]),added=next.nodes.filter(n=>!before.has(n.id)),nextMeta=copy(meta);added.forEach((n,i)=>{const old=clip.nodes[i];if(meta[old.id])nextMeta[n.id]=copy(meta[old.id]);});selection=new Set(added.map(n=>n.id));commit(next,{nextMeta});return;}
  if(name==='group'&&selected.length>1){const before=new Set(doc.nodes.map(n=>n.id));const next=groupNodes(doc,[...selection]);const groups=next.nodes.filter(n=>!before.has(n.id));selection=new Set(groups.map(n=>n.id));const nextMeta=copy(meta);for(const g of groups)nextMeta[g.id]={color:settings().groupColor};commit(next,{nextMeta});return;}
  if(name==='ungroup'&&selected.some(n=>n.type==='group')){commit(ungroupNodes(doc,selected.filter(n=>n.type==='group').map(n=>n.id)));return;}
  if(name==='connect'&&selected.length===2){commit(connectNodes(doc,selected[0].id,selected[1].id));return;}
  if(name==='disconnect'){commit(disconnectEdges(doc,doc.edges.filter(e=>selection.has(e.source)||selection.has(e.target)).map(e=>e.id)));return;}
  if(name==='delete'&&selected.length){commit(removeNodes(doc,[...selection]));return;}
  if(name==='rename-node'&&selected.length===1){bridge.modal('重命名素材',`<label class="field">素材名称<input id="fc-rename-input" maxlength="100" value="${esc(n.title||'')}"></label>${modalActions('save-node-name','保存名称',{id:n.id})}`);$('fc-rename-input').select();return;}
  if(name==='save-node-name'){if(textChange(el.dataset.nodeId,{title:$('fc-rename-input').value.trim()||names[n.type]})===false)return;document.getElementById('modal').close();return;}
  if(name==='align'){const nodes=getSelected().sort((a,b)=>a.x-b.x);if(!nodes.length)return;let x=nodes[0].x,next=doc;for(const node of nodes){next=updateNode(next,node.id,{x,y:nodes[0].y});x+=node.width+50;}commit(next);return;}
  if(name==='fit')return fit();
  if(name==='fit-selection')return fit([...selection]);
  if(name==='zoom-in')return zoomTo(zoom*1.15);
  if(name==='zoom-out')return zoomTo(zoom/1.15);
  if(name==='zoom-100')return zoomTo(1);
  if(name==='zoom-menu'){const r=el.getBoundingClientRect();return openMenu([['zoom-100','100%','scan'],['fit','适应画布','fullscreen'],['fit-selection','适应所选','crop',!selection.size],['zoom-in','放大','plus',zoom>=4],['zoom-out','缩小','minus',zoom<=.1]],{x:r.left,y:r.top-210});}
  if(name==='minimap'){bridge.configure({canvasSettings:{...settings(),minimap:!settings().minimap}},false);renderMinimap();return;}
  if(name==='draw')return directorTools.open('sketch');
  if(name==='annotation')return directorTools.open({tool:'annotation',reference:n?.type==='image'&&n.asset?{...n.asset,nodeId:n.id,name:n.title}:null});
  if(name==='camera')return directorTools.open({tool:'camera',reference:n?.type==='image'&&n.asset?{...n.asset,nodeId:n.id,name:n.title}:null});
  if(name==='captions')return editorPanel.open({nodes:doc.nodes,selectedIds:[...selection]});
  if(name==='chat-toggle'){chatExpanded=!chatExpanded;renderChat();placeMediaToolbar();$(chatExpanded?'fc-request':'fc-chat-open').focus({preventScroll:true});return;}
  if(name==='chat-confirm-mode'){const r=el.getBoundingClientRect();return openMenu([['confirm-on','二次确认','scan',false,null,read().studio?.canvasConfirm!==false],['confirm-off','自动执行','spark',false,null,read().studio?.canvasConfirm===false]],{x:r.left,y:r.bottom+8});}if(name==='confirm-on'||name==='confirm-off'){bridge.configure({canvasConfirm:name==='confirm-on'},false);renderChat();return;}if(name==='apply-assistant-result'){const pending=pendingAssistantResult;if(!pending)return;if(pending.origin!==read().id||pending.base!==JSON.stringify(doc))throw Error('画布已变化，请重新发出调整指令');if(commit(pending.result.nextCanvas)===false)return;message('assistant',pending.result.message||'调整已应用。');pendingAssistantResult=null;pendingRequest=null;document.getElementById('modal').close();return;}if(name==='cancel-assistant-result'){pendingAssistantResult=null;document.getElementById('modal').close();return;}if(name==='chat-sessions'){const saved=read().studio?.canvasConversations||[],id=read().studio?.canvasConversationId||'main',current={id,title:read().studio?.canvasChat?.find(m=>m.role==='user')?.text.slice(0,35)||'当前会话',messages:read().studio?.canvasChat||[]};const all=[current,...saved.filter(x=>x.id!==id)];bridge.modal('全部会话',`<div class="fc-project-list"><div class="fc-project-list-tools">${btn('chat-new','新建会话','plus',chatBusy?'disabled':'')}${btn('chat-clear','清空当前会话','trash',!current.messages.length||chatBusy?'disabled':'')}</div>${all.map(item=>`<article><button data-fc-session="${esc(item.id)}" aria-current="${item.id===id}" ${chatBusy?'disabled':''}>${icon(item.id===id?'check':'history')}<strong>${esc(item.title||'会话')}</strong><small>${item.messages?.length||0} 条记录</small></button></article>`).join('')}</div>`);return;}if(name==='chat-new'){const saved=read().studio?.canvasConversations||[],id=read().studio?.canvasConversationId||'main',messages=read().studio?.canvasChat||[];bridge.configure({canvasConversations:[{id,title:messages.find(m=>m.role==='user')?.text.slice(0,35)||'会话',messages},...saved.filter(x=>x.id!==id)].slice(0,20),canvasConversationId:uid(),canvasChat:[]},false);document.getElementById('modal').close();chatExpanded=true;renderChat();return;}if(name==='chat-clear'){
   if(chatBusy||!read().studio?.canvasChat?.length)return;
   bridge.modal(`清空当前会话的 ${read().studio.canvasChat.length} 条记录？`,modalActions('confirm-clear','清空',{cancel:'chat-sessions',danger:true}));
   $('modal').querySelector('[data-fc-action=chat-sessions]').focus();
   return;
  }
  if(name==='confirm-clear'){
   if(chatBusy||bridge.configure({canvasChat:[]},false)===false)return;
   pendingRequest=null;renderChat();
   return action('chat-sessions');
  }
  if(name==='send')return send();
  if(name==='polish')return polish();
  if(name==='preview'&&n?.asset?.url)return bridge.previewMaterial({kind:n.type,name:n.title,url:n.asset.url});
  if(name==='download-node'&&n?.asset?.url){const a=document.createElement('a');a.href=isSafeUrl(n.asset.url);a.download=n.asset.name||n.title;a.click();return;}
  if(name==='use-audio'&&n?.asset?.id){await bridge.useMaterialAsMusic(n.asset.id);sync(read());toast('已用作 MV 音乐');return;}
  if(name==='engine'){document.getElementById('modal').close();return aiMVPanel.open();}
  if(name==='engine-close'){bridge.pause();overlay.hidden=true;bridge.closeEngine?.();viewport.focus();return;}
  if(name==='shortcuts')return bridge.modal('画布快捷键',`<div class="fc-shortcuts">${[['复制','⌘ / Ctrl C'],['粘贴','⌘ / Ctrl V'],['创建副本','⌘ / Ctrl D'],['分组','⌘ / Ctrl G'],['撤销 / 重做','⌘ / Ctrl Z / Shift Z'],['删除','Delete / Backspace'],['全选','⌘ / Ctrl A'],['拖动画布','按住空格拖动 / 鼠标中键'],['缩放','⌘ / Ctrl + 滚轮'],['适应画布','0'],['添加画框','双击空白 / 右键']].map(([a,b])=>`<p><span>${a}</span><kbd>${b}</kbd></p>`).join('')}</div>`);
 }
 function downloadJSON(){const url=URL.createObjectURL(new Blob([JSON.stringify(read(),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=`${read().title||'Osmanthus'}-工程.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 document.addEventListener('click',async event=>{const el=event.target.closest('[data-fc-action],[data-fc-title],[data-fc-node-more],[data-fc-focus],[data-fc-port-out],[data-fc-port-in],[data-fc-open-project],[data-fc-archive-project],[data-fc-duplicate-project],[data-fc-restore-project],[data-fc-upload-target],[data-fc-session],[data-fc-locate-node]');try{if(!el){if(!context.contains(event.target))hideMenu();return;}if(el.disabled)return;
  if(el.dataset.fcLocateNode){const id=el.dataset.fcLocateNode;if(doc.nodes.some(node=>node.id===id)){document.getElementById('modal').close();choose(id);fit([id]);}return;}if(el.dataset.fcUploadTarget){doubaoUpload=null;selection=new Set([el.dataset.fcUploadTarget]);renderSelection();uploadTarget=el.dataset.fcUploadTarget;$('fc-file').click();return;}
  if(el.dataset.fcSession){const id=read().studio?.canvasConversationId||'main';if(el.dataset.fcSession!==id){const saved=read().studio?.canvasConversations||[],target=saved.find(x=>x.id===el.dataset.fcSession);if(target){const messages=read().studio?.canvasChat||[];bridge.configure({canvasConversations:[{id,title:messages.find(m=>m.role==='user')?.text.slice(0,35)||'会话',messages},...saved.filter(x=>x.id!==id&&x.id!==target.id)].slice(0,20),canvasConversationId:target.id,canvasChat:target.messages||[]},false);}}document.getElementById('modal').close();chatExpanded=true;renderChat();return;}if(el.dataset.fcAction){const owner=el.closest('[data-fc-node]');if(owner&&(selection.size!==1||!selection.has(owner.dataset.fcNode))){selection=new Set([owner.dataset.fcNode]);renderSelection();}return await action(el.dataset.fcAction,el,event);}
  if(el.hasAttribute('aria-haspopup'))el.focus({preventScroll:true});
  if(el.dataset.fcTitle){if(event.detail===0)choose(el.dataset.fcTitle,event);return;}
  if(el.dataset.fcNodeMore){
    if(menuAnchor===el){hideMenu(true);return;}
    const box=el.getBoundingClientRect();
    choose(el.dataset.fcNodeMore);
    return nodeMenu(event.detail?{x:event.clientX,y:event.clientY}:{x:box.left,y:box.bottom});
  }
  if(el.dataset.fcFocus){fit([el.dataset.fcFocus]);return;}
  if(el.dataset.fcPortOut){
   linkFrom=linkFrom===el.dataset.fcPortOut?null:el.dataset.fcPortOut;
   renderPorts();
   if(linkFrom)toast('选择目标素材左侧接口');
   return;
  }
  if(el.dataset.fcPortIn){
   if(linkFrom&&linkFrom!==el.dataset.fcPortIn&&commit(connectNodes(doc,linkFrom,el.dataset.fcPortIn)))linkFrom=null;
   renderPorts();return;
  }
  if(el.dataset.fcOpenProject){document.getElementById('modal').close();await bridge.openProject(el.dataset.fcOpenProject);sync(read());return;}
  if(el.dataset.fcDuplicateProject){await bridge.duplicateProject(el.dataset.fcDuplicateProject);return projectsDialog();}
  if(el.dataset.fcArchiveProject){await bridge.archiveProject(el.dataset.fcArchiveProject);return projectsDialog();}
  if(el.dataset.fcRestoreProject){await bridge.restoreProject(el.dataset.fcRestoreProject);return archivesDialog();}
 }catch(e){toast(e.message)}});
 $('fc-file').onchange=async e=>{const target=uploadTarget,pending=doubaoUpload,projectAtStart=read().id;uploadTarget=null;doubaoUpload=null;try{if(!e.target.files?.length)return;if(pending&&read().id!==pending.projectId)throw Error('工程已切换，请回到原工程重新选择文件');if(pending&&e.target.files.length!==1)throw Error('请为当前画框选择一个生成结果');const items=await uploadMaterials(e.target.files);if(pending){const first=items[0];const plan=doubaoImportPlan({expected:pending,currentProjectId:read().id,nodes:doc.nodes,item:first});if(plan.addVersion){await addMaterials([first],center(),{originNodeId:plan.node.id,prompt:meta[plan.node.id]?.prompt||'',provider:'doubao-manual'});toast('已作为新素材加入画布并连接原画框');}else{if(commit(updateNode(doc,plan.node.id,{asset:first.asset||{id:first.id,url:first.url,name:first.name,mimeType:first.mimeType,duration:first.duration},title:first.name||plan.node.title}))===false)throw Error('画布忙，素材已保留在素材库');toast('已导入当前画框');}return;}if(read().id!==projectAtStart)throw Error('工程已切换，素材已保留在资产库');const node=doc.nodes.find(n=>n.id===target),first=items[0];if(node&&first&&(first.kind||first.type)===node.type){commit(updateNode(doc,node.id,{asset:first.asset||{id:first.id,url:first.url,name:first.name,mimeType:first.mimeType,duration:first.duration},title:first.name||node.title}));if(items.length>1)await addMaterials(items.slice(1),menuPoint);}else await addMaterials(items,menuPoint);}catch(err){toast(err.message)}finally{e.target.value=''}};
 $('fc-import').onchange=async e=>{const file=e.target.files[0];if(file)try{await bridge.importProject(file);sync(read());document.getElementById('modal').close();}catch(err){toast(err.message)}e.target.value=''};
 $('fc-project-title').onchange=e=>bridge.rename(e.target.value.trim()||'未命名项目');
 $('fc-project-title').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();e.target.blur()}};
 root.addEventListener('change',e=>{if(e.target.dataset.fcText)textChange(e.target.dataset.fcText,{content:e.target.value});if(e.target.dataset.fcInspectorText)textChange(e.target.dataset.fcInspectorText,{content:e.target.value});if(e.target.id==='fc-node-prompt'){
  savingPrompt=true;
  try{saveMeta(e.target.dataset.node,{prompt:e.target.value});}finally{savingPrompt=false;}
 }if(e.target.dataset.fcMeta&&getSelected().length===1)saveMeta(getSelected()[0].id,{[e.target.dataset.fcMeta]:Number(e.target.value)});});
 root.addEventListener('dblclick',e=>{if(e.target.closest('button,input,textarea,video,audio,.fc-chat,.fc-inspector,.fc-projectbar'))return;const node=e.target.closest('[data-fc-node]');if(node){choose(node.dataset.fcNode);forceInspector=true;renderInspector();if(getSelected()[0]?.asset?.url)action('preview',node,e);return;}menuPoint=point(e);addMenu({x:e.clientX,y:e.clientY});});
 root.addEventListener('contextmenu',e=>{if(editable(e.target))return;e.preventDefault();const node=e.target.closest('[data-fc-node]');menuPoint=point(e);if(node){if(!selection.has(node.dataset.fcNode))selection=new Set([node.dataset.fcNode]);renderSelection();nodeMenu({x:e.clientX,y:e.clientY});}else addMenu({x:e.clientX,y:e.clientY});});
 nodeHost.addEventListener('keydown',event=>{
  const id=event.target.dataset.fcResize;
  const delta={ArrowRight:[1,0],ArrowLeft:[-1,0],ArrowDown:[0,1],ArrowUp:[0,-1]}[event.key];
  if(!id||!Array.isArray(delta)||event.altKey||event.metaKey||event.ctrlKey)return;
  const node=doc.nodes.find(node=>node.id===id);
  if(!node)return;
  event.preventDefault();
  const step=event.shiftKey?24:4;
  commit(resizeNode(doc,id,Math.max(160,node.width+step*delta[0]),Math.max(100,node.height+step*delta[1])));
 });
 viewport.addEventListener('pointerdown',e=>{const handle=e.target.closest('[data-fc-drag]'),onTitle=e.target.closest('[data-fc-title]');if(e.target.closest('input,textarea,video,audio,button,a')&&!(handle&&onTitle))return;hideMenu();lastFocus=document.activeElement;viewport.focus();const n=e.target.closest('[data-fc-node]'),p=point(e);selectionBefore=copy([...selection]);if(e.button===1||space||tool==='hand'){drag={kind:'pan',x:e.clientX,y:e.clientY,start:copy(pan)};e.preventDefault();}
  else if(e.button===0&&tool==='draw'){stroke={color:'#e7a0d2',width:3,points:[[p.x,p.y]]};drag={kind:'draw'};e.preventDefault();}
  else if(e.button===0&&n){if(e.shiftKey||e.metaKey||e.ctrlKey){choose(n.dataset.fcNode,e);return;}if(!selection.has(n.dataset.fcNode))choose(n.dataset.fcNode,e);drag={kind:'nodes',x:e.clientX,y:e.clientY,start:copy(doc),changed:false};e.preventDefault();}
  else if(e.button===0){if(!e.shiftKey)selection.clear();renderSelection();drag={kind:'box',start:p,shift:e.shiftKey,x:e.clientX,y:e.clientY};$('fc-selection-box').hidden=false;}
  if(drag){if(drag.kind==='pan')autoView=false;viewport.setPointerCapture(e.pointerId);}
 });
 root.addEventListener('pointerdown',e=>{const el=e.target.closest('[data-fc-resize]');if(!el)return;e.stopPropagation();e.preventDefault();selection=new Set([el.dataset.fcResize]);const n=getSelected()[0];drag={kind:'resize',id:n.id,x:e.clientX,y:e.clientY,width:n.width,height:n.height,start:copy(doc),changed:false};viewport.setPointerCapture(e.pointerId);renderSelection();});
 viewport.addEventListener('pointermove',e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(drag.kind==='pan'){pan={x:drag.start.x+dx,y:drag.start.y+dy};transform();}
  if(drag.kind==='nodes'){let mx=dx/zoom,my=dy/zoom;if(settings().snap){mx=Math.round(mx/12)*12;my=Math.round(my/12)*12;}const moved=moveNodes(drag.start,[...selection],mx,my);doc=moved;drag.changed=!!(mx||my);for(const n of doc.nodes){const el=nodeHost.querySelector(`[data-fc-node="${CSS.escape(n.id)}"]`);if(el){el.style.left=n.x+'px';el.style.top=n.y+'px';}}drawEdges();renderMinimap();}
  if(drag.kind==='resize'){doc=resizeNode(drag.start,drag.id,Math.max(160,drag.width+dx/zoom),Math.max(100,drag.height+dy/zoom));drag.changed=true;const n=doc.nodes.find(n=>n.id===drag.id),el=nodeHost.querySelector(`[data-fc-node="${CSS.escape(n.id)}"]`);el.style.width=n.width+'px';el.style.height=n.height+'px';drawEdges();}
  if(drag.kind==='box'){const p=point(e),left=Math.min(p.x,drag.start.x),top=Math.min(p.y,drag.start.y),right=Math.max(p.x,drag.start.x),bottom=Math.max(p.y,drag.start.y),r=viewport.getBoundingClientRect(),box=$('fc-selection-box');box.style.cssText=`left:${left*zoom+pan.x}px;top:${top*zoom+pan.y}px;width:${(right-left)*zoom}px;height:${(bottom-top)*zoom}px`;selection=new Set([...(drag.shift?selectionBefore:[]),...doc.nodes.filter(n=>n.x<right&&n.x+n.width>left&&n.y<bottom&&n.y+n.height>top).map(n=>n.id)]);renderSelection();}
  if(drag.kind==='draw'){const p=point(e);stroke.points.push([p.x,p.y]);$('fc-ink').innerHTML+=`<path d="M ${stroke.points.at(-2).join(',')} L ${p.x},${p.y}" fill="none" stroke="#e7a0d2" stroke-width="3" stroke-linecap="round"/>`;}
 });
 const finishDrag=()=>{if(!drag)return;const currentDrag=drag;drag=null;$('fc-selection-box').hidden=true;if(['nodes','resize'].includes(currentDrag.kind)&&currentDrag.changed){const next=doc;doc=currentDrag.start;commit(next);}if(currentDrag.kind==='pan')saveViewport();if(currentDrag.kind==='draw'){if(stroke?.points.length>1)commit(doc,{nextInk:[...ink,stroke].slice(-200)});stroke=null;}};
 viewport.addEventListener('pointerup',finishDrag);viewport.addEventListener('pointercancel',finishDrag);
 viewport.addEventListener('wheel',e=>{if(e.target.closest('textarea,video,audio'))return;e.preventDefault();autoView=false;if(e.ctrlKey||e.metaKey){const r=viewport.getBoundingClientRect();zoomTo(zoom*Math.exp(-e.deltaY*.005),{x:e.clientX-r.left,y:e.clientY-r.top});}else{pan.x-=e.deltaX;pan.y-=e.deltaY;transform();clearTimeout(viewport._savePan);viewport._savePan=setTimeout(saveViewport,180)}},{passive:false});
 for(const target of [viewport,$('fc-chat')]){target.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();root.classList.add('fc-dropping')}});target.addEventListener('dragleave',()=>root.classList.remove('fc-dropping'));target.addEventListener('drop',async e=>{if(!e.dataTransfer.files.length)return;e.preventDefault();root.classList.remove('fc-dropping');const origin=read().id,at=point(e);try{const items=await uploadMaterials(e.dataTransfer.files);if(origin!==read().id)throw Error('工程已切换，素材已保留在资产库');await addMaterials(items,at);}catch(err){toast(err.message)}});}
 document.addEventListener('paste',async e=>{if(!viewVisible||document.querySelector('dialog[open]')||(editable(e.target)&&e.target.id!=='fc-request'))return;const files=[...e.clipboardData.files];if(files.length){e.preventDefault();const origin=read().id,at=center();try{const items=await uploadMaterials(files);if(origin!==read().id)throw Error('工程已切换，素材已保留在资产库');await addMaterials(items,at);}catch(err){toast(err.message)}}});
 document.addEventListener('keydown',e=>{if(e.defaultPrevented||!viewVisible||document.querySelector('dialog[open]')||!overlay.hidden||editable(e.target)||!context.hidden)return;
  if(e.target.closest('button,a,video,audio')&&['Space','Enter','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Delete','Backspace'].includes(e.code))return;
  const mod=e.metaKey||e.ctrlKey;const custom=matchCanvasShortcut(e,settings());if(custom){e.preventDefault();const mapped=resolveCanvasSettingsAction(custom);Promise.resolve(action(settingsActions[mapped.action]||mapped.action,viewport,{...e,...mapped.payload})).catch(err=>toast(err.message));return;}if(e.code==='Space'){space=true;e.preventDefault();viewport.dataset.tool='hand';return;}if(e.key==='Escape'){selection.clear();linkFrom=null;hideMenu();action('select-tool');renderSelection();return;}let a;if(mod&&e.key.toLowerCase()==='a')a='select-all';if(mod&&e.key.toLowerCase()==='c')a='copy';if(mod&&e.key.toLowerCase()==='v')a='paste';if(mod&&e.key.toLowerCase()==='d')a='duplicate';if(mod&&e.key.toLowerCase()==='g')a=e.shiftKey?'ungroup':'group';if(mod&&e.key.toLowerCase()==='z'){e.preventDefault();switchUndo(e.shiftKey?redo:undo,e.shiftKey?undo:redo);return;}if(e.key==='Delete'||e.key==='Backspace')a='delete';if(mod&&e.key.toLowerCase()==='s')a='save-project';if(e.key==='0')a='fit';if(e.key==='+'||e.key==='=')a='zoom-in';if(e.key==='-')a='zoom-out';if(a){e.preventDefault();Promise.resolve(action(a,viewport,e)).catch(err=>toast(err.message));}if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)&&selection.size){e.preventDefault();const step=e.shiftKey?24:4;commit(moveNodes(doc,[...selection],e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0,e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0));}});
 document.addEventListener('keyup',e=>{if(e.code==='Space'){space=false;viewport.dataset.tool=tool}});
 $('fc-request').addEventListener('keydown',e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();send()}});
 $('modal').addEventListener('keydown',event=>{
  if(event.key!=='Enter'||event.isComposing||event.keyCode===229||!event.target.matches('#fc-rename-input,#fc-node-labels'))return;
  event.preventDefault();
  $('modal').querySelector('.fc-modal-actions .primary')?.click();
 });
 document.getElementById('modal').addEventListener('close',()=>{pendingAssistantResult=null;});window.addEventListener('resize',()=>{if(autoView&&viewVisible&&!disposed)transform();else{renderMinimap();placeMediaToolbar();}});
 sync(read());
 const api={sync,activate,visible,fit,panels,directorTools,imageFrameTools,aiMVPanel,mediaPanel,templateLibrary,editorPanel,previs,addMaterials,openProjects:projectsDialog,openEngine:options=>aiMVPanel.open(options),get doc(){return copy(doc)},get selection(){return[...selection]},get transform(){return{zoom,pan:copy(pan)}},destroy(){disposed=true;chatSuggestions.destroy();panels.destroy();directorTools.destroy();imageFrameTools.destroy();aiMVPanel.destroy();mediaPanel.destroy();templateLibrary.destroy();editorPanel.destroy();previs.destroy();overlay.remove()}};
 window.OSMANTHUS_CANVAS=api;return api;
}
