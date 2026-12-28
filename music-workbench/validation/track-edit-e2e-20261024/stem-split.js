export function initStemSplitter({root,icons,openStudio,pausePlayback}) {
  const nav=root.querySelector('.studio-sidebar-nav');
  const button=document.createElement('button');
  button.type='button'; button.dataset.studioNav='stems'; button.setAttribute('aria-pressed','false');
  button.innerHTML='<i data-lucide="audio-lines" aria-hidden="true"></i><span>音轨分离</span>';
  nav.append(button);
  const link=document.createElement('link'); link.rel='stylesheet'; link.href='/stem-split.css'; document.head.append(link);
  const page=document.createElement('main'); page.className='studio-shell-main stem-page'; page.dataset.studioStems=''; page.hidden=true;
  page.innerHTML=`<div class="stem-wrap"><header class="stem-heading"><h1>音轨分离</h1></header>
    <section class="stem-card" aria-label="上传音频"><div class="stem-drop"><div class="stem-drop-icon"><i data-lucide="audio-waveform" aria-hidden="true"></i></div><h2>拖入一首歌</h2><p id="stem-limits">MP3 / WAV / FLAC / M4A　最长 10 分钟　150 MB 内</p><button class="stem-choose" type="button" aria-describedby="stem-limits"><i data-lucide="upload" aria-hidden="true"></i>选择音频</button><input class="stem-file" type="file" accept=".mp3,.wav,.flac,.m4a,audio/mpeg,audio/wav,audio/flac,audio/mp4" hidden></div>
    <fieldset class="stem-quality"><legend>分离模式</legend><label><input type="radio" name="stem-quality" value="standard" checked><span><strong>标准</strong></span></label><label><input type="radio" name="stem-quality" value="fine" disabled><span><strong>精细</strong></span></label><p class="stem-quality-note" role="status">正在检查分轨组件…</p></fieldset>
    <div class="stem-selected" hidden><div><strong class="stem-filename"></strong><span class="stem-size"></span></div><button type="button" class="stem-clear"><i data-lucide="refresh-cw" aria-hidden="true"></i>更换音频</button></div><div class="stem-actions"><button type="button" class="primary stem-start" disabled><i data-lucide="split" aria-hidden="true"></i>开始分离</button><span>本机处理</span></div></section>
    <section class="stem-progress" hidden aria-live="polite"><div><strong class="stem-progress-title"></strong><p class="stem-progress-message"></p></div><progress aria-label="音轨分离进度"></progress></section>
    <section class="stem-results" hidden aria-label="分离结果">
      <div class="stem-results-header"><div><h2>分离完成</h2><p></p></div><button type="button" class="stem-again"><i data-lucide="plus" aria-hidden="true"></i>分离另一首</button></div>
      <div class="stem-import"><button type="button" class="primary stem-open"><i data-lucide="sliders-horizontal" aria-hidden="true"></i><b>在 Studio 中编辑</b></button>
        <span>四轨工程将存入作品库</span><a class="stem-source"><i data-lucide="download" aria-hidden="true"></i>下载原件</a></div>
      <div class="stem-list"></div></section>
    <p class="stem-error" role="alert" hidden></p></div>`;
  root.querySelector('[data-studio-home]').before(page);
  const el=s=>page.querySelector(s),input=el('.stem-file'),drop=el('.stem-drop'),selected=el('.stem-selected'),start=el('.stem-start'),notice=el('.stem-error'),progress=el('.stem-progress'),results=el('.stem-results');
  const storageKey='osmanthus-stem-split-job'; let file=null, busy=false, jobId=null, timer=null, standardReady=false, fineReady=false;
  const setError=message=>{notice.textContent=message||'';notice.hidden=!message;};
  const setBusy=value=>{busy=value;start.disabled=value||!file||!standardReady;el('.stem-choose').disabled=value;el('.stem-clear').disabled=value;el('input[value=standard]').disabled=value||!standardReady;el('input[value=fine]').disabled=value||!fineReady;drop.classList.toggle('is-disabled',value);};
  async function checkCapabilities(){
    let note='';
    try {
      const response=await fetch('/api/stem-split/capabilities',{cache:'no-store'});
      if(!response.ok)throw Error('unavailable');
      const data=await response.json();
      standardReady=data.standard!==false;
      fineReady=standardReady&&data.fine===true;
      if(!standardReady)note=data.standard_error||'本机分轨组件暂不可用';
      else if(!fineReady)note='精细模式暂不可用';
    } catch {
      standardReady=true;
      note='精细模式暂不可用';
    }
    el('.stem-quality-note').textContent=note;
    setBusy(busy);
  }
  const qualityLabel=value=>value==='fine'?'精细':'标准';
  function restoreQuality(value){const quality=value==='fine'?'fine':'standard';el(`input[value=${quality}]`).checked=true;}
  const fmtSize=n=>`${(n/1024/1024).toFixed(1)} MB`;
  function chooseFile(next) {
    if(busy||!next)return;
    if(!/\.(mp3|wav|flac|m4a)$/i.test(next.name)){setError('请选择 MP3、WAV、FLAC 或 M4A 文件。');return;}
    if(next.size===0||next.size>150*1024*1024){setError('音频文件不能为空，且不能超过 150 MB。');return;}
    file=next;setError('');el('.stem-filename').textContent=next.name;el('.stem-size').textContent=fmtSize(next.size);selected.hidden=false;start.disabled=!standardReady;results.hidden=true;progress.hidden=true;
  }
  drop.addEventListener('click',e=>{if(!busy&&e.target!==input)input.click();});
  ['dragenter','dragover'].forEach(type=>drop.addEventListener(type,e=>{e.preventDefault();if(!busy)drop.classList.add('is-dragging');}));
  ['dragleave','drop'].forEach(type=>drop.addEventListener(type,e=>{e.preventDefault();drop.classList.remove('is-dragging');}));
  drop.addEventListener('drop',e=>chooseFile(e.dataTransfer?.files?.[0]));
  input.addEventListener('change',()=>{chooseFile(input.files?.[0]);input.value='';});
  el('.stem-clear').addEventListener('click',()=>{if(!busy)input.click();});
  function progressState(title,message){progress.hidden=false;el('.stem-progress-title').textContent=title;el('.stem-progress-message').textContent=message;}
  function renderResults(data){
    const list=el('.stem-list');list.replaceChildren();
    for(const stem of data.stems||[]){
      let url;try{url=new URL(stem.url,location.href);if(url.origin!==location.origin)continue;}catch{continue;}
      const row=document.createElement('div');row.className='stem-row';
      const text=document.createElement('strong');text.textContent=stem.label||stem.id;
      const audio=document.createElement('audio');audio.controls=true;audio.setAttribute('aria-label','试听'+text.textContent);audio.preload='metadata';audio.src=url.href;
      audio.addEventListener('play',()=>{pausePlayback();list.querySelectorAll('audio').forEach(other=>{if(other!==audio)other.pause();});});
      const a=document.createElement('a');a.href=url.href;a.download=`${stem.id}.wav`;a.setAttribute('aria-label','下载'+text.textContent+' WAV');a.innerHTML='<i data-lucide="download" aria-hidden="true"></i>下载';row.append(text,audio,a);list.append(row);
    }
    icons();
    if(!list.children.length){setError('任务已完成，但没有找到可试听的音轨。');return;}
    el('.stem-card').hidden=true;
    el('.stem-source').href='/api/stem-split/jobs/'+encodeURIComponent(data.id)+'/source';
    el('.stem-source').download=data.filename;
    const detail=[data.filename,`${qualityLabel(data.quality)}模式`,Number.isFinite(data.processing_seconds)?`处理约 ${Math.round(data.processing_seconds)} 秒`:null].filter(Boolean);el('.stem-results-header p').textContent=detail.join('　');results.hidden=false;start.disabled=true;
    if(!page.hidden && page.contains(document.activeElement))el('.stem-open').focus();
  }
  async function poll(){
    if(!jobId)return;
    try {
      const response=await fetch(`/api/stem-split/jobs/${encodeURIComponent(jobId)}`,{cache:'no-store'});
      const data=await response.json(); if(response.status===404){clearTimeout(timer);jobId=null;try{localStorage.removeItem(storageKey);}catch{};setBusy(false);progress.hidden=true;setError(data.error||'找不到该任务，请重新选择音频。');return;} if(!response.ok)throw Error(data.error||`查询失败 (${response.status})`);
      setError('');restoreQuality(data.quality);
      if(data.status==='ready'){clearTimeout(timer);setBusy(false);progress.hidden=true;renderResults(data);return;}
      if(data.status==='error'){clearTimeout(timer);setBusy(false);progress.hidden=true;setError(data.error||'分离失败，请更换音频后重试。');return;}
      progressState(data.status==='queued'?'等待处理':'正在分离音轨',data.status==='queued'?`${qualityLabel(data.quality)}模式`:`${qualityLabel(data.quality)}模式　本机处理`);
    } catch(error){progressState('等待连接','暂时无法查询进度，正在重试，请保持服务运行。');}
    timer=setTimeout(poll,3000);
  }
  start.addEventListener('click',async()=>{
    if(!file||busy||!standardReady)return;const quality=el('input[name=stem-quality]:checked')?.value||'standard';if(quality==='fine'&&!fineReady){setError('精细模式暂不可用，请刷新页面或选择标准模式。');return;}setError('');setBusy(true);progressState('正在上传音频','请稍候，大文件上传可能需要一些时间。');
    try{
      const response=await fetch(`/api/stem-split/jobs?filename=${encodeURIComponent(file.name)}&quality=${encodeURIComponent(quality)}`,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file});
      const data=await response.json();if(!response.ok)throw Error(data.error||`上传失败 (${response.status})`);if(!data.id)throw Error('服务未返回任务编号。');
      jobId=data.id;try{localStorage.setItem(storageKey,jobId);}catch{};await poll();
    }catch(error){setBusy(false);progress.hidden=true;setError(error.message||'上传失败，请检查服务后重试。');}
  });
  const stopStems=()=>page.querySelectorAll('audio').forEach(audio=>audio.pause());
  const open=el('.stem-open'),again=el('.stem-again');
  open.addEventListener('click',async()=>{
    if(!jobId||busy)return;
    stopStems();setError('');setBusy(true);
    open.disabled=again.disabled=true;open.querySelector('b').textContent='正在载入四轨…';
    try{
      await openStudio(jobId);
      el('.stem-import span').textContent='已保存到作品库，下次打开会保留修改。';
    }catch(error){setError(error.message||'打开失败，请重试。');}
    finally{setBusy(false);open.disabled=again.disabled=false;open.querySelector('b').textContent='在 Studio 中编辑';}
  });
  again.addEventListener('click',()=>{
    stopStems();clearTimeout(timer);jobId=null;
    try{localStorage.removeItem(storageKey);}catch{}
    file=null;selected.hidden=true;results.hidden=true;progress.hidden=true;
    el('.stem-card').hidden=false;el('.stem-import span').textContent='四轨工程将存入作品库';
    setError('');setBusy(false);el('.stem-choose').focus();
  });
  new MutationObserver(()=>{if(page.hidden)stopStems();}).observe(page,{attributes:true,attributeFilter:['hidden']});
  try{jobId=localStorage.getItem(storageKey);}catch{};if(jobId){setBusy(true);progressState('正在恢复分离任务','正在查询任务状态。');void poll();}
  void checkCapabilities();
  icons();
}
