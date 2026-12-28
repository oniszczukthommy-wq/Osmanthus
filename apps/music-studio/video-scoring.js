const el = id => document.getElementById(id);
const media = el('video');
const score = el('score');
const storageKey = 'osmanthus-video-scoring-v1';
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const fresh = () => ({material:null, direction:'', prompt:'', cues:[], job:null, gain:.8, original:false, render:null});
let project = fresh();
try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey));
  if (saved && uuidPattern.test(saved.material?.id)) project = {...fresh(), ...saved};
} catch {}
let busy = '';
let timer = null;
let rendering = false;
let originalRequestMissing = false;
let pollBusy = false;
const message = text => { el('status').textContent = text; };
const time = value => {
  const sec = Math.max(0, Math.floor(Number(value) || 0));
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
};
function save() {
  try { sessionStorage.setItem(storageKey, JSON.stringify(project)); return true; }
  catch { return false; }
}
function completeUrl() { return '/api/generation/media/' + project.job.id + '/complete'; }
function pending() { return project.job && !['ready','failed'].includes(project.job.state); }
function keyedPath(value, prefix) {
  return typeof value === 'string' && value.startsWith(prefix) && !value.includes('..') && !/[?#\\]/.test(value);
}
function exportReason() {
  if (!project.material || project.material.duration > 60) return '支持合成最长 60 秒的视频，可下载完整配乐。';
  if (!Number.isFinite(score.duration)) return '正在读取配乐时长。';
  if (score.duration + .05 < project.material.duration) return '配乐比视频短，可先试听或下载配乐。';
  return '';
}
function controls() {
  const locked = !!busy || !!pending() || rendering;
  document.querySelector('.work').setAttribute('aria-busy',String(locked));
  el('file').disabled = locked;
  el('choose').disabled = locked;
  el('replace').disabled = locked;
  el('analyze').disabled = locked || !project.material || project.material.duration > 60 || project.material.duration < .1;
  el('direction').disabled = locked;
  el('music-provider').disabled = locked;
  el('prompt').disabled = locked || !project.material;
  el('generate').disabled = locked || !project.material || el('prompt').disabled || el('prompt').value.trim().length < 3;
  el('check').hidden = !['uncertain','offline'].includes(project.job?.state);
  el('check').disabled = !!busy || pollBusy;
  el('resubmit').hidden = !originalRequestMissing || project.job?.state !== 'uncertain';
  el('resubmit').disabled = !!busy || pollBusy;
  el('recover').hidden = project.job?.state !== 'recoverable';
  el('recover').disabled = !!busy || pollBusy;
  el('gain').disabled = rendering;
  el('original').disabled = rendering;
  if (project.job?.state === 'ready') {
    const reason = exportReason();
    el('render').disabled = locked || !!reason;
    if (!rendering && reason && !el('movie').hasAttribute('href')) el('export-status').textContent = reason;
  }
}
async function request(url, options = {}) {
  const res = await fetch(url, {...options,cache:'no-store'});
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || typeof body !== 'object') {
    throw Object.assign(new Error(body?.error || '服务未返回可用结果（HTTP ' + res.status + '）。'), {
      status:res.status, responseInvalid:!body || typeof body.error !== 'string'
    });
  }
  return body;
}
const post = (url, body) => request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const upload = (blob, name) => request('/mv/api/materials',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Filename':encodeURIComponent(name)},body:blob});
function drawMaterial() {
  const material = project.material;
  el('local-score').querySelector('span').textContent = material ? '用当前视频编辑分轨与音效' : '本地分轨与音效';
  el('choose').hidden = !!material;
  el('replace').hidden = !material;
  media.hidden = !material;
  if (material && keyedPath(material.url, '/files/materials/')) {
    if (media.getAttribute('src') !== '/mv' + material.url) media.src = '/mv' + material.url;
    el('file-info').textContent = material.name + ' · ' + time(material.duration);
  }
  el('direction').value = project.direction;
  el('prompt').value = project.prompt;
  el('gain').value = project.gain;
  updateGain();
  el('original').checked = project.original;
  el('timeline').hidden = !project.cues.length;
  el('cues').replaceChildren(...project.cues.map(cue => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    const timestamps = document.createElement('time');
    button.type = 'button';
    timestamps.textContent = time(cue.start) + ' – ' + time(cue.end);
    button.append(timestamps,document.createTextNode(cue.description));
    button.onclick = () => { if (media.readyState) media.currentTime = cue.start; };
    li.append(button);
    return li;
  }));
}
function clearPreview() {
  media.pause();
  score.pause();
  score.removeAttribute('src');
  score.load();
  media.muted = false;
  el('mix').hidden = true;
  el('export-panel').hidden = true;
  el('media-status').textContent = '';
  el('movie').hidden = true;
  el('movie').removeAttribute('href');
  el('export-status').textContent = '';
}
function showPreview() {
  const url = completeUrl();
  if (score.getAttribute('src') !== url) {
    media.pause();
    if (media.readyState) media.currentTime = 0;
    score.src = url;
  }
  el('mix').hidden = false;
  el('export-panel').hidden = false;
  media.muted = !project.original;
  score.volume = Number(project.gain);
  el('download').href = url;
  if (keyedPath(project.render?.url, '/files/canvas-edits/')) {
    el('movie').href = '/mv' + project.render.url;
    el('movie').hidden = false;
  }
  controls();
}
async function choose(file) {
  if (!file || busy || pending() || rendering) return;
  if (!/\.(mp4|mov|webm)$/i.test(file.name) || !file.size || file.size > 80_000_000) {
    message('请选择不超过 80 MB 的 MP4、MOV 或 WebM 视频。'); return;
  }
  if (project.material && (project.prompt || project.direction || project.job) &&
      !await window.confirmMusicAction({title:'更换视频？', message:'当前配乐方案和试听版本会从本页移除。', accept:'更换视频', danger:true})) {
    el('file').value = '';
    return;
  }
  busy = 'upload'; controls(); message('正在上传视频…');
  try {
    const {material} = await upload(file,file.name);
    if (material?.kind !== 'video' || !uuidPattern.test(material.id) || !keyedPath(material.url, '/files/materials/')) throw Error('视频素材无效。');
    clearTimeout(timer); clearPreview();
    project = {...fresh(),material};
    save(); drawMaterial();
    message(material.duration < .1 || material.duration > 60 ? '自动分析支持 0.1 至 60 秒的视频。你也可以为当前视频手写提示词，生成配乐试听。' : '视频已就绪，可以开始分析，或手写配乐提示词。');
  } catch (error) { message(error.message); }
  finally { busy = ''; controls(); el('file').value = ''; }
}
el('choose').onclick = el('replace').onclick = () => el('file').click();
el('local-score').onclick=event=>{
  if(!project.material)return;
  event.preventDefault();
  if(project.material.duration>60||project.material.duration<.1){message('本地动效支持 0.1 至 60 秒，先裁短视频再打开。');return;}
  if(!save()){message('请允许保存本机页面状态，或从本地配乐页重新选择视频。');return;}
  location.assign('/soundtrack?material='+encodeURIComponent(project.material.id));
};
el('file').onchange = event => void choose(event.target.files[0]);
el('drop').ondragover = event => { event.preventDefault(); el('drop').classList.add('over'); };
el('drop').ondragleave = () => el('drop').classList.remove('over');
el('drop').ondrop = event => {
  event.preventDefault(); el('drop').classList.remove('over'); void choose(event.dataTransfer.files[0]);
};
el('direction').oninput = () => { project.direction = el('direction').value; save(); };
el('prompt').oninput = () => {
  project.prompt = el('prompt').value;
  if (project.job?.state === 'ready' && project.prompt.trim() !== project.job.prompt) message('当前试听的是上次生成的配乐。点击生成纯音乐即可使用修改后的提示词。');
  save(); controls();
};
el('analyze').onclick = async () => {
  if (busy || !project.material || pending() || rendering) return;
  if (project.prompt.trim() && !await window.confirmMusicAction({
    title:'重新分析视频？', message:'分析成功后会替换当前提示词和时间线。', accept:'重新分析'
  })) return;
  busy = 'analyze'; controls(); message('正在分析画面与节奏变化…');
  try {
    const result = await post('/mv/api/video-scoring/analyze',{materialId:project.material.id,direction:project.direction});
    if (result.materialId !== project.material.id || typeof result.prompt !== 'string' || !result.prompt.trim() || !Array.isArray(result.cues)) throw Error('分析结果不完整，请重新分析。');
    project.prompt = result.prompt;
    project.cues = result.cues;
    save(); drawMaterial(); message('方案已生成。可以修改提示词，再生成纯音乐。');
  } catch (error) { message(error.message); }
  finally { busy = ''; controls(); }
};
function handleJob(job) {
  if (!project.job || job.id !== project.job.id) throw Error('没有收到对应的音乐任务。');
  clearTimeout(timer);
  if (job.download_ready) {
    project.job.state = 'ready';
    message('配乐已完成。播放视频即可试听。');
    showPreview();
  } else if (job.stage === 'error' || job.status === 'fail' || job.status === 'cancelled') {
    project.job.state = job.submission_uncertain ? 'uncertain' : job.can_resume ? 'recoverable' : 'failed';
    message(job.submission_uncertain ? '服务未返回任务编号，无法确认是否已生成。请查询原任务，避免重复提交。' : job.pipeline_error || job.error || '配乐任务未能完成。');
  } else {
    project.job.state = 'waiting';
    message('配乐生成中，可以保留此页等待结果。');
    timer = setTimeout(checkJob, 4000);
  }
  save(); controls();
}
async function checkJob() {
  if (!project.job || pollBusy) return;
  pollBusy = true; controls();
  originalRequestMissing = false;
  try { handleJob(await request('/api/generation/jobs/' + project.job.id)); }
  catch (error) {
    originalRequestMissing = error.status === 404 && !error.responseInvalid;
    project.job.state = originalRequestMissing ? 'uncertain' : 'offline';
    save();
    message(originalRequestMissing ? '暂未查到原任务，可以再次查询，或继续提交同一任务。' : '暂时无法查询配乐，稍后可查询原任务。');
  } finally { pollBusy = false; controls(); }
}
async function submitMusic(reuse = false) {
  if (busy || rendering || (!reuse && pending())) return;
  busy = 'music'; clearTimeout(timer);
  try {
    if (!reuse) {
      const prompt = el('prompt').value.trim();
      if (prompt.length < 3 || prompt.length > 3000) throw Error('配乐提示词需为 3 至 3000 字。');
      const previous = project.job;
      project.job = {id:crypto.randomUUID(),prompt,provider:el('music-provider').value,state:'submitting'};
      if (!save()) {
        project.job = previous;
        message('浏览器无法保存任务编号，请启用站点存储后再生成。');
        return;
      }
      project.render = null;
      save(); clearPreview();
    }
    originalRequestMissing = false; controls(); message('正在提交纯音乐创作…');
    const job = await post('/api/video-score/music',{request_id:project.job.id,prompt:project.job.prompt,provider:project.job.provider||'yinchao'});
    handleJob(job);
  } catch (error) {
    if (project.job) {
      const rejected = !error.responseInvalid && [400,401,403,413,422,429].includes(error.status);
      project.job.state = rejected ? 'failed' : 'uncertain';
      message(rejected ? error.message : error.message + ' 可查询原任务确认进度。');
      save();
    } else { message(error.message); }
  } finally { busy = ''; controls(); }
}
el('generate').onclick = async () => {
  if (busy || pending() || rendering || !project.material) return;
  const provider = el('music-provider').selectedOptions[0].textContent;
  const replacing = project.job?.state === 'ready' ? '\n新任务会替换本页试听版本，请先下载要保留的配乐。' : '';
  if (await window.confirmMusicAction({
    title:'生成纯音乐？', message:provider + '\n将提交配乐提示词，按服务商实际用量计费。' + replacing, accept:'确认生成'
  })) await submitMusic();
};
el('check').onclick = () => void checkJob();
el('resubmit').onclick = () => { if (originalRequestMissing) void submitMusic(true); };
el('recover').onclick = async () => {
  if (busy || project.job?.state !== 'recoverable') return;
  busy = 'recover'; controls(); message('正在恢复原配乐任务…');
  try { handleJob(await post('/api/generation/jobs/' + project.job.id + '/resume',{})); }
  catch (error) { message(error.message); }
  finally { busy = ''; controls(); }
};
function updateGain() {
  const value = Math.round(Number(el('gain').value) * 100) + '%';
  el('gain-value').value = value;
  el('gain').setAttribute('aria-valuetext', value);
}
function mixChanged() {
  project.gain = Number(el('gain').value);
  updateGain();
  project.original = el('original').checked;
  score.volume = project.gain;
  media.muted = !project.original;
  project.render = null;
  el('movie').hidden = true; el('movie').removeAttribute('href');
  el('export-status').textContent = '';
  save(); controls();
}
el('gain').oninput = mixChanged;
el('original').onchange = mixChanged;
function syncScore(force = false) {
  if (project.job?.state !== 'ready' || !Number.isFinite(score.duration)) return;
  const at = Math.min(media.currentTime,score.duration);
  if (force || Math.abs(score.currentTime - at) > .30) score.currentTime = at;
  score.playbackRate = media.playbackRate;
}
const playScore = () => {
  if (project.job?.state !== 'ready' || media.paused) return;
  syncScore(true);
  if (Number.isFinite(score.duration) && media.currentTime >= score.duration) return;
  score.play().catch(error => {
    if (error.name !== 'AbortError' && !media.paused) {
      media.pause(); el('media-status').textContent = '配乐无法播放，请检查音频或重新按播放。';
    }
  });
};
media.addEventListener('playing',playScore);
media.addEventListener('play',playScore);
for (const event of ['pause','ended','waiting','seeking']) media.addEventListener(event,() => score.pause());
media.addEventListener('seeked',() => { syncScore(true); if (!media.paused) playScore(); });
media.addEventListener('timeupdate',() => syncScore());
media.addEventListener('ratechange',() => syncScore(true));
media.addEventListener('error',() => { el('media-status').textContent = '浏览器无法预览此视频编码，可换用 H.264 编码的 MP4。'; });
score.addEventListener('error',() => { if (score.hasAttribute('src')) el('media-status').textContent = '配乐暂时无法读取，请检查下载链接后刷新。'; });
score.addEventListener('loadedmetadata',() => {
  el('export-status').textContent = '';
  controls();
});
el('render').onclick = async () => {
  if (rendering || busy || project.job?.state !== 'ready' || exportReason()) return;
  rendering = true; controls(); el('export-status').textContent = '正在准备配乐素材…';
  try {
    if (!project.job.audioMaterialId) {
      const response = await fetch(completeUrl());
      if (!response.ok) throw Error('配乐下载失败，稍后可以重新合成。');
      const {material} = await upload(await response.blob(),'score-' + project.job.id + '.mp3');
      if (!uuidPattern.test(material?.id) || material.kind !== 'audio') throw Error('配乐素材无效。');
      project.job.audioMaterialId = material.id;
    }
    if (!project.render) project.render = {requestId:crypto.randomUUID()};
    save();
    el('export-status').textContent = '正在为原视频合成配乐…';
    const result = await post('/mv/api/video-scoring/render',{
      requestId:project.render.requestId,materialId:project.material.id,audioMaterialId:project.job.audioMaterialId,
      keepOriginal:project.original,musicGain:project.gain
    });
    if (!keyedPath(result.url, '/files/canvas-edits/')) throw Error('未收到可下载的成片。');
    project.render.url = result.url; save(); showPreview();
    el('export-status').textContent = '成片已就绪。';
  } catch (error) { el('export-status').textContent = error.message; }
  finally { rendering = false; controls(); }
};
window.addEventListener('pagehide',() => { clearTimeout(timer); score.pause(); media.pause(); });
window.addEventListener('pageshow',event => { if (event.persisted && pending()) void checkJob(); });
drawMaterial(); controls(); window.lucide?.createIcons({attrs:{'stroke-width':1.8,'aria-hidden':'true'}});
if (project.job?.state === 'ready') {showPreview(); message('配乐已完成。播放视频即可试听。');}
else if (project.job?.state === 'failed') message('上次配乐任务未能完成。');
else if (pending()) void checkJob();
