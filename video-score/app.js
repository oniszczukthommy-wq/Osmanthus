"use strict";
const el = (id) => document.getElementById(id);
const video = el("video");
const music = el("music");
const state = { videoId: "", audio: "", busy: false, hasOriginal: false, sample: false, ark: null, scorePrompt: "", suggestion: "", draftKey: "", versions:[], active:null, image:false, duration:0 };
let examples = {};
const clipStorage = "guihua.video-score.clip";

function message(text, error = false) {
  clearTimeout(message.hide);
  el("status").classList.remove("quiet");
  el("status").textContent = text;
  el("status").classList.toggle("error", error);
  if (!error) message.hide = setTimeout(() => {
    if (!state.busy) el("status").classList.add("quiet");
  }, 4400);
}

function controls() {
  document.querySelector(".workspace").setAttribute("aria-busy",String(state.busy));
  el("prompt-count").value=el("prompt").value.length+" / "+el("prompt").maxLength;
  for (const id of ["upload", "empty-screen", "sample", "station", "prompt", "from", "to", "pin", "cut", "align", "patch-prompt", "replace", "photo-use", "photo-cancel", "volume"]) el(id).disabled = state.busy;
  for (const button of el("versions").children) button.disabled = state.busy;
  el("duck").disabled = state.busy || !el("original").checked;
  el("align-options").hidden = !state.audio || el("cut").options.length < 2;
  el("patch").hidden = !state.audio;
  el("remake").disabled = state.busy || !state.audio || !state.ark?.configured || !el("patch-prompt").value.trim();
  el("copy-prompt").disabled = state.busy || !el("prompt").value.trim();
  el("restore-analysis").disabled = state.busy;
  el("import").disabled = state.busy || !state.videoId;
  el("scenes").disabled = el("import").disabled;
  el("smart-panel").hidden = !state.audio;
  for (const control of el("smart-panel").querySelectorAll("button,select,input")) control.disabled = state.busy;
  el("clear-accents").disabled = state.busy || !state.accents?.length;
  el("example-score").disabled = state.busy || !state.sample;
  el("original").disabled = state.busy || !state.hasOriginal;
  el("export").disabled = state.busy || !state.audio;
  const prompt = el("prompt").value.trim();
  el("restore-analysis").hidden = !state.suggestion || el("prompt").value === state.suggestion;
  el("generate").disabled = state.busy || !state.videoId || !prompt || !state.ark?.configured;
  el("generate").title = !state.videoId ? "请先选择视频或照片" :
    !prompt ? "请补充配乐描述" : !state.ark?.configured ? "请先配置方舟服务" : "";
  const changed = Boolean(!state.active?.partial && state.scorePrompt && state.scorePrompt !== prompt);
  el("score-context").hidden = !changed;
  el("score-context").textContent = changed ? "当前试听使用上次生成的配乐。修改描述后，可再次生成。" : "";
}

async function perform(progress, action) {
  if (state.busy) return;
  state.busy = true;
  controls();
  message(progress);
  try {
    await action();
  } catch (error) {
    message(error.message || "这一步未完成，请重试。", true);
  } finally {
    state.busy = false;
    controls();
  }
}

async function request(path, options) {
  const response = await fetch(path, options);
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || result.message || "请求失败（" + response.status + "），请重试。");
  return result;
}

function postJson(path, data) {
  return request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
}

function postFile(path, blob, name) {
  return request(path, {
    method: "POST",
    headers: { "Content-Type": blob.type || "application/octet-stream", "X-Filename": encodeURIComponent(name) },
    body: blob
  });
}

function timeLabel(seconds) {
  const hundredths = Math.round((Number(seconds) || 0) * 100);
  const integer = Math.floor(hundredths / 100);
  const fraction = hundredths % 100;
  const suffix = fraction ? "." + String(fraction).padStart(2, "0").replace(/0$/, "") : "";
  return Math.floor(integer / 60) + ":" + String(integer % 60).padStart(2, "0") + suffix;
}

function clearDownload() {
  // Send the dry inputs and current mix settings, never a flattened MP4.
  const link = el("to-soundtrack");
  const ids = state.audio.match(/^\/media\/([a-f0-9]{32})\/track-([a-f0-9]{32})\.m4a$/);
  link.hidden = !ids || ids[1] !== state.videoId || window.parent === window;
  if (!link.hidden) {
    link.search = "?source=" + ["score-edit", ids[1], ids[2], el("volume").value,
      Number(el("original").checked), Number(duckOn())].join("/");
  }
  el("download").hidden = true;
  el("download").removeAttribute("href");
}

function drawShots(shots) {
  const group = el("shot-list");
  group.replaceChildren();
  for (const shot of shots || []) {
    const button = document.createElement("button");
    button.type = "button";
    const thumbnail = document.createElement("img");
    thumbnail.alt = "";
    thumbnail.src = shot.thumbnail;
    thumbnail.loading = "lazy";
    const span = document.createElement("span");
    const range = document.createElement("small");
    range.textContent = timeLabel(shot.start) + " – " + timeLabel(shot.end);
    if (shot.shotCount > 1) range.textContent += " · 合并 " + shot.shotCount + " 镜";
    const scene = document.createElement("strong");
    scene.textContent = shot.scene;
    if (shot.needsReview && !shot.scene.includes("待确认")) scene.textContent += " · 待确认";
    span.append(range, scene);
    button.append(thumbnail, span);
    button.title = "查看原片 " + timeLabel(shot.frameTime);
    button.onclick = () => { if (video.readyState) video.currentTime = shot.frameTime; };
    group.append(button);
  }
  el("shot-review").hidden = !group.childElementCount;
}

function showVideo(result, name, sample, selection = "") {
  if (!result.id || !result.video) throw new Error("服务未返回可预览的视频，请重试。");
  video.pause();
  music.pause();
  music.removeAttribute("src");
  music.load();
  state.videoId = result.id;
  state.audio = "";
  state.active = null;
  state.versions = result.versions || [];
  state.image = Boolean(result.image);
  state.duration = result.duration;
  setupFit(result);
  el("photo-options").hidden = true;
  el("from").max = el("to").max = result.duration;
  el("from").value = 0;
  el("to").value = Math.min(5,result.duration);
  el("patch").open = false;
  el("patch-prompt").value = "";
  el("versions").replaceChildren();
  el("cut").replaceChildren(new Option("自动选择转场", ""));
  for (const cue of result.cues || []) el("cut").add(new Option(timeLabel(cue.time)+" 处的转场",cue.time));
  const speech = result.speech || [];
  el("duck-control").hidden = !speech.length;
  el("duck").checked = !!speech.length;
  el("speech-note").hidden = !result.hasOriginal;
  el("speech-note").textContent = speech.length
    ? "检测到 " + speech.length + " 段疑似对白。开启避让后，说话时配乐自动降至 25%。"
    : result.speech ? "未检测到明显对白。" : "当前无法检测对白，请手动调节音量。";
  state.scorePrompt = "";
  state.sample = sample;
  state.hasOriginal = result.hasOriginal === true;
  el("original-label").textContent = state.hasOriginal ? "保留视频原声" : state.image ? "照片无原声" : "此视频无原声音轨";
  explainArk();
  el("official-example").hidden = !sample || !examples.score;
  el("analysis-note").textContent = result.visionAvailable
    ? "场景来自本机关键帧识别。配器是创作建议，可直接修改上方描述。"
    : "本机视觉模型暂不可用，草稿按画面节奏起草。可手动补充场景。";
  video.src = result.video;
  el("original").checked = state.hasOriginal;
  video.muted = !state.hasOriginal;
  el("source-download").href = result.video;
  el("source-download").download = name.replace(/\.[^.]+$/, "") + ".mp4";
  el("source-download").hidden = false;
  el("empty-screen").hidden = true;
  el("clip-name").textContent = name;
  el("clip-time").textContent = timeLabel(result.duration);
  state.suggestion = result.suggestion || "";
  state.draftKey = clipStorage + ".draft." + result.id;
  let draft;
  try { draft = sessionStorage.getItem(state.draftKey); } catch { /* Storage is optional. */ }
  el("prompt").value = draft ?? state.versions.find(item=>item.prompt && !item.partial)?.prompt ?? state.suggestion;
  drawShots(result.shots);
  clearDownload();
  el("mix-state").textContent = "配乐就绪后，播放上方视频即可试听混音。";
  message("视频已就绪，可以编辑配乐描述。");
  if (result.latestScore?.audio) {
    const active = state.versions.find(item=>item.audio===selection) || result.latestScore;
    if (active.hasVideo) {
      el("original").checked = false;
      video.muted = true;
    }
    readyScore(active, "已保存的配乐", active.prompt);
    message(["已恢复配乐版本。", active.note].filter(Boolean).join(" "));
  }
  rememberClip();
}

async function loadVideo(file, name, sample = false) {
  showVideo(await postFile("/api/video?duration=" + el("photo-seconds").value, file, name), name, sample);
}

function useSample(station = false) {
  return perform("正在加载并分析示例视频…", async () => {
    const response = await fetch(station ? "/station.mp4" : "/sample.mp4");
    if (!response.ok) throw new Error("示例视频暂时无法读取，请上传本地视频。");
    await loadVideo(await response.blob(), station ? "末班列车 · 合成站台广播.mp4" : "末班列车.mp4", true);
    if (station && examples.score && !state.audio) await loadExampleScore();
  });
}

function receiveVideo(file) {
  if (!file || state.busy) return;
  if (file.size > 80 * 1024 * 1024) {
    message("视频超过 80 MB，请选取较短的片段。", true);
    return;
  }
  if (file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file.name)) {
    el("photo-options").hidden = false;
    el("photo-use").onclick = () => perform("正在识别照片并创建静态短片…", () => loadVideo(file, file.name));
    el("photo-cancel").onclick = () => { el("photo-options").hidden = true; el("photo-use").onclick = null; };
    el("photo-options").scrollIntoView({block:"nearest"});
    return;
  }
  perform("正在本机分镜、识别画面与对白…", () => loadVideo(file, file.name));
}

el("sample").onclick = () => useSample(false);
el("station").onclick = () => useSample(true);
el("upload").onclick = () => el("video-file").click();
el("video-file").onchange = event => {
  receiveVideo(event.target.files[0]);
  event.target.value = "";
};
const dropZone = el("drop-zone");
dropZone.ondragover = event => { event.preventDefault(); dropZone.classList.add("dragging"); };
dropZone.ondragleave = event => { if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove("dragging"); };
dropZone.ondrop = event => {
  event.preventDefault();
  dropZone.classList.remove("dragging");
  receiveVideo(event.dataTransfer.files[0]);
};

el("prompt").oninput = () => {
  if (state.draftKey) {
    try { sessionStorage.setItem(state.draftKey, el("prompt").value); } catch { /* Keep the edit in memory. */ }
  }
  controls();
};
el("restore-analysis").onclick = () => {
  el("prompt").value = state.suggestion;
  el("prompt").oninput();
};
el("copy-prompt").onclick = async () => {
  const input = el("prompt");
  try {
    await navigator.clipboard.writeText(input.value);
    message("配乐描述已复制，可在即梦中粘贴。");
  } catch {
    input.focus();
    input.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch { /* Keep the text selected for manual copying. */ }
    message(copied ? "配乐描述已复制，可在即梦中粘贴。" : "已选中配乐描述，按 Ctrl+C 或长按复制。");
  }
};

function rememberClip() {
  try {
    sessionStorage.setItem(clipStorage, JSON.stringify({id:state.videoId,name:el("clip-name").textContent,sample:state.sample,selection:state.audio}));
  } catch { /* optional session restore */ }
}

function duckOn() {
  return !!(state.active?.ducked && el("duck").checked && el("original").checked);
}

function selectSound() {
  const src = duckOn() ? state.active.ducked : state.audio;
  if (!src || src===music.getAttribute("src")) return;
  music.pause();
  music.src = src;
  syncVolume();
}

function readyScore(result, fallbackLabel, scorePrompt = "") {
  if (!result.audio || result.id!==state.videoId) throw new Error("未取得配乐文件，请检查任务结果。");
  state.active = result;
  el("track-source").hidden = !result.credit;
  el("track-credit").textContent = result.credit || "";
  el("listen-fit").hidden = !result.smart;
  el("listen-fit").textContent = result.smart?.marks?.length ? "试听卡点" : "播放试听";
  if (result.smart) {
    el("fit-length").value = "";
    state.accents = result.smart.marks.slice();
  }
  showAccents();
  state.audio = result.audio;
  state.scorePrompt = scorePrompt || "";
  if (!state.versions.some(item=>item.audio===state.audio)) state.versions.unshift(result);
  const group=el("versions");
  group.replaceChildren();
  for (const [index, item] of state.versions.entries()) {
    const choice = document.createElement("button");
    choice.textContent = "V" + (state.versions.length-index) + " · " + (item.providerLabel || fallbackLabel);
    choice.title = item.prompt || item.note || "从当前位置试听这个版本";
    choice.setAttribute("aria-pressed", String(state.audio === item.audio));
    choice.onclick = () => {
      if (state.busy || state.audio===item.audio) return;
      readyScore(item, fallbackLabel, item.prompt);
      controls();
      message("已切换版本，保留当前播放位置。");
    };
    group.append(choice);
  }
  selectSound();
  rememberClip();
  el("mix-state").textContent = result.note || (state.versions.length>1 ? "播放时可直接切换版本，在同一位置比较。" : "播放视频即可试听。再导入一首或生成配乐，可切换版本对比。");
  clearDownload();
  message("配乐已就绪。可调整配乐音量或视频原声，再导出 MP4。");
}

function explainArk() {
  if (!state.ark?.configured) return;
  const ref = state.image ? "照片" : state.ark.referenceMode === "video" ? "参考视频" : "拼成一张图的关键帧";
  el("ark-status").textContent = "生成时将" + ref + "及描述提交火山方舟，按账户用量计费。";
}

async function checkArk() {
  try {
    state.ark = await request("/api/ark/status");
    const ark = state.ark;
    if (ark.configured && ["frames", "video"].includes(ark.referenceMode)) {
      explainArk();
    } else {
      state.ark = null;
      el("ark-status").textContent = ark.detail || "方舟生成暂未配置，可从即梦或本地导入配乐。";
    }
  } catch {
    state.ark = null;
    el("ark-status").textContent = "暂时无法读取方舟配置，可从即梦或本地导入配乐。";
  }
  controls();
}

function selection(minimum) {
  const start=el("from").valueAsNumber, end=el("to").valueAsNumber;
  if (!(start>=0 && end<=state.duration && end-start>=minimum-1e-5)) {
    message("请在画面范围内选择至少 "+minimum+" 秒。",true);
    return null;
  }
  return {start,end,audio:state.audio};
}

async function generate(partial) {
  if (state.busy || !state.ark?.configured || !state.videoId) return;
  const prompt = el(partial ? "patch-prompt":"prompt").value.trim();
  if (!prompt) return;
  const span = partial ? selection(4) : {};
  if (!span) return;
  const length = partial ? (span.end-span.start).toFixed(2) : state.duration;
  const bill = el("bill");
  bill.returnValue = "cancel";
  const ref = state.image ? "照片" : state.ark.referenceMode === "video" ? "视频" : "关键帧";
  el("bill-detail").textContent = "本次生成" + (partial?"选区":"整段") + "配乐，目标时长 " + length + " 秒。将上传" + ref + "及描述到火山方舟，按账户实际用量计费。";
  const answer = new Promise(resolve=>bill.addEventListener("close",()=>resolve(bill.returnValue),{once:true}));
  bill.showModal();
  if (await answer !== "submit") return;
  return perform("已提交配乐请求，请保持页面打开。生成可能需要几分钟。", async () => {
    const action=el(partial ? "remake" : "generate");
    const label=action.textContent;
    action.textContent = "正在生成…";
    try {
      let result;
      try {
        result = await postJson("/api/ark/score", {id:state.videoId,prompt,...span});
      } catch (error) {
        if (error instanceof TypeError) throw new Error("连接中断，方舟生成状态待确认。请刷新查看是否已有结果。");
        throw error;
      }
      if (result.id !== state.videoId || !result.audio) throw new Error("本次生成结果待确认，请刷新查看是否已有配乐。");
      readyScore(result, "Seed Audio 1.5", prompt);
      if (partial) video.currentTime = Math.max(0,span.start-.4);
      message(["配乐已就绪，播放视频即可试听。", result.note].filter(Boolean).join(" "));
    } finally {
      action.textContent = label;
    }
  });
}

el("generate").onclick = () => generate(false);
el("remake").onclick = () => generate(true);
el("patch-prompt").oninput = controls;
el("pin").onclick = () => {
  const start = Math.min(video.currentTime,state.duration-.3);
  el("from").value = start.toFixed(2);
  el("to").value = Math.min(state.duration,start+5).toFixed(2);
};
el("replace").onclick = () => { if (selection(.3)) el("patch-file").click(); };
el("patch-file").onchange = event => {
  const file=event.target.files[0], span=selection(.3);
  event.target.value="";
  if (!file || !span) return;
  if (file.size>80*1024*1024) return message("音频文件不能超过 80 MB。",true);
  perform("正在交叉淡化片段接缝…",async () => {
    const query=new URLSearchParams({id:state.videoId,...span});
    readyScore(await postFile("/api/replace?"+query,file,file.name),"局部替换");
    video.currentTime=Math.max(0,span.start-.4);
  });
};
el("align").onclick = () => perform("正在分析转场附近的重音…",async () => {
  const mark = el("cut").value;
  const result = await postJson("/api/align",{id:state.videoId,audio:state.audio,mark:mark?Number(mark):null});
  readyScore(result,"重音卡点");
  message(result.note);
});

function fitSeconds() {
  return Number(el("fit-length").value) || state.duration;
}

function checkAccent(t) {
  if (t < .6 || t > fitSeconds()-.6) return "卡点需要距片头和片尾至少 0.6 秒。";
  if (state.accents.some(a=>Math.abs(a-t)<.8999)) return "相邻卡点至少间隔 0.9 秒。";
  if (state.accents.length>=8) return "最多选择 8 处卡点。";
  return "";
}

function syncCutTransport() {
  const cursor=el("cut-cursor"), playing=!video.paused && !video.ended;
  const now=Math.min(fitSeconds(),video.currentTime||0);
  const label=timeLabel(now);
  cursor.value=now;
  cursor.setAttribute("aria-valuetext",label);
  el("cut-now").value=label;
  el("cut-rail").style.setProperty("--played", 100*now/(fitSeconds()||1)+"%");
  const button=el("cut-play");
  button.setAttribute("aria-label",playing?"暂停卡点预览":"播放卡点预览");
  button.querySelector("path").setAttribute("d",playing?"M6 4h4v16H6zM14 4h4v16h-4z":"M7 4v16l13-8z");
}
el("cut-cursor").oninput=e=>{
  video.currentTime=Number(e.target.value);
  syncCutTransport();
};
el("cut-play").onclick=()=>{
  if(!video.paused){video.pause();return;}
  if(video.currentTime>=fitSeconds()-.01)video.currentTime=0;
  video.play().catch(()=>message("请点击视频开始播放",true));
};
for(const event of ["timeupdate","play","pause","seeked"])video.addEventListener(event,()=>{
  if(!state.duration||!el("smart-panel").open)return;
  syncCutTransport();
});
el("smart-panel").addEventListener("toggle",syncCutTransport);
function showAccents() {
  el("cut-cursor").max=fitSeconds();
  el("cut-marks").replaceChildren(...state.accents.map(mark=>{
    const pin=document.createElement("i");
    pin.style.left=100*mark/(fitSeconds()||1)+"%";
    return pin;
  }));
  syncCutTransport();
  const list = el("accent-list");
  list.replaceChildren();
  const report = state.active?.smart;
  const unchanged = report && String(report.marks) === String(state.accents) && fitSeconds()===state.duration;
  for (const mark of state.accents) {
    const item = document.createElement("span");
    const link = document.createElement("button");
    const missed = unchanged && report.missed.includes(mark);
    if (missed) item.className = "missed";
    link.textContent = timeLabel(mark) + (missed ? " 未匹配" : unchanged ? " ✓" : "");
    link.title = "从卡点前半秒试听";
    link.onclick = () => listenAt(mark);
    const remove = document.createElement("button");
    remove.textContent = "×";
    remove.setAttribute("aria-label", "移除 " + timeLabel(mark) + " 的卡点");
    remove.onclick = () => { state.accents = state.accents.filter(a=>a!==mark); showAccents(); };
    item.append(link, remove);
    list.append(item);
  }
  el("clear-accents").disabled = state.busy || !state.accents.length;
  el("fit-note").textContent = fitSeconds() < state.duration
    ? "另存前 " + fitSeconds() + " 秒的画面与新配乐。原片和旧版配乐将保留。"
    : "原片 " + state.duration + " 秒，短配乐自动循环。";
}

function autoAccents() {
  state.accents = [];
  for (const t of state.cues) if (!checkAccent(t)) state.accents.push(t);
  showAccents();
}

function setupFit(result) {
  state.cues = (result.cues || []).map(c=>c.time);
  state.parent = result.parent || "";
  el("fit-return").hidden = !state.parent;
  el("fit-length").value = "";
  for (const option of el("fit-length").options) option.disabled = Number(option.value)>state.duration;
  el("auto-accents").hidden = !state.cues.length;
  el("listen-fit").hidden = true;
  el("track-source").hidden = true;
  el("smart-panel").open = false;
  autoAccents();
}

function listenAt(mark) {
  video.currentTime = Math.max(0, mark-.5);
  video.play().catch(()=>message("请在上方播放器点击播放。",true));
}

el("pin-accent").onclick = () => {
  const t = Number(video.currentTime.toFixed(3));
  const error = checkAccent(t);
  if (error) return message(error,true);
  state.accents.push(t);
  state.accents.sort((a,b)=>a-b);
  showAccents();
};
el("auto-accents").onclick = autoAccents;
el("clear-accents").onclick = () => { state.accents = []; showAccents(); };
el("fit-length").onchange = () => {
  state.accents = state.accents.filter(t=>t<=fitSeconds()-.6);
  showAccents();
};
el("listen-fit").onclick = () => listenAt(state.active?.smart?.marks[0] || 0);
el("fit-return").onclick = () => perform("正在打开原片…", async () => {
  const base = await request("/api/video?id="+encodeURIComponent(state.parent));
  showVideo(base, el("clip-name").textContent.replace(/ · 前\d+秒$/, ""), false, state.active?.smart?.source);
  el("smart-panel").open = true;
});
el("smart-cut").onclick = () => perform("正在匹配声画重音和片长…", async () => {
  video.pause();
  const duration = fitSeconds();
  const {clip,score} = await postJson("/api/smart-cut", {
    id:state.videoId,audio:state.audio,duration,marks:state.accents
  });
  if (clip) {
    const original = el("original").checked, duck = el("duck").checked;
    showVideo(clip, el("clip-name").textContent+" · 前"+duration+"秒", false, score.audio);
    el("original").checked = original && state.hasOriginal;
    video.muted = !el("original").checked;
    el("duck").checked = duck;
    selectSound();
    clearDownload();
  } else {
    readyScore(score, "智能卡点");
    video.currentTime = Math.max(0,(score.smart.marks[0] || 0)-.5);
  }
  el("smart-panel").open = true;
  message("已选中试听版。可以播放核对、导出，或切回旧版。");
});

el("scenes").onclick = () => perform("正在打开场景曲库…", async () => {
  const {openScenes} = await import("/scene-picker.js");
  video.pause();
  openScenes({onPlay:()=>video.pause(), apply: async ({url,title,credit})=>{
    if (state.busy) throw new Error("请等当前操作完成。");
    state.busy = true;
    controls();
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error("暂时无法读取这首样曲。");
      await importScore(await response.blob(), title+".mp3", false, {title,credit});
    } finally {
      state.busy = false;
      controls();
    }
  }});
});
el("copy-credit").onclick = async () => {
  try {
    await navigator.clipboard.writeText(el("track-credit").textContent);
    message("署名已复制，发布时请附上。");
  } catch {
    window.getSelection()?.selectAllChildren(el("track-credit"));
    message("已选中署名，请手动复制。");
  }
};

async function importScore(file, name, official = false, scene = null) {
  if (file.size > 80 * 1024 * 1024) throw new Error("配乐文件超过 80 MB，请缩短或压缩后重试。");
  const query = new URLSearchParams({id:state.videoId,...scene});
  if (official) query.set("example","1");
  const result = await postFile("/api/audio?" + query, file, name);
  const combined = result.hasVideo ?? (file.type.startsWith("video/") || (!file.type && /\.(mp4|mov|mkv|m4v|webm|avi)$/i.test(name)));
  el("original").checked = state.hasOriginal && !combined;
  video.muted = !el("original").checked;
  if (combined) {
    el("volume").value = 100;
    el("volume-text").value = "100%";
  }
  readyScore(official ? { ...result, providerLabel: "Seed Audio 1.5 官方样音" } : result, "已导入");
  if (combined || result.note || official) message([official ? "官方公开样音已导入，供演示混音。" : combined ? "已提取完整音轨，按原音量试听，原片声音已关闭。" : "配乐已就绪。", result.note].filter(Boolean).join(" "));
}

el("import").onclick = () => el("audio-file").click();
el("audio-file").onchange = event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (file) perform("正在读取配乐文件…", () => importScore(file, file.name));
};
el("example-score").onclick = () => {
  if (!state.sample) return;
  perform("正在载入 Seed Audio 1.5 官方公开样音…", loadExampleScore);
};
async function loadExampleScore() {
  const existing = state.versions.find(v=>v.providerLabel==="Seed Audio 1.5 官方样音");
  if (existing) return readyScore(existing,"官方样音");
  const response = await fetch("/example-score.wav");
  if (!response.ok) throw new Error("暂时无法载入官方样音，仍可导入自己的配乐。");
  await importScore(await response.blob(), "example-score.wav", true);
}

function alignMusic() {
  if (!state.audio || !music.readyState) return;
  const position = Math.min(video.currentTime, Number.isFinite(music.duration) ? music.duration : video.currentTime);
  if (Math.abs(music.currentTime - position) > 0.08) music.currentTime = position;
}

function playTogether() {
  if (!state.audio || video.paused || video.seeking || video.ended) return;
  alignMusic();
  if (video.currentTime >= music.duration) return;
  music.playbackRate = video.playbackRate;
  music.play().catch(error => {
    if (error.name !== "AbortError") message("配乐暂时无法播放，请暂停后重新播放。", true);
  });
}

for (const event of ["pause", "ended", "waiting", "seeking"]) video.addEventListener(event, () => music.pause());
video.addEventListener("playing", playTogether);
video.addEventListener("seeked", () => { alignMusic(); playTogether(); });
video.addEventListener("ratechange", () => { music.playbackRate = video.playbackRate; });
music.addEventListener("loadedmetadata", () => { alignMusic(); playTogether(); });
video.addEventListener("timeupdate", () => {
  if (!video.paused && !music.paused && !music.seeking) alignMusic();
});
video.addEventListener("volumechange", () => {
  syncVolume();
  if (state.hasOriginal && el("original").checked !== !video.muted) {
    el("original").checked = !video.muted;
    selectSound();
    controls();
    clearDownload();
  }
});
el("original").onchange = () => { video.muted = !el("original").checked; selectSound(); controls(); clearDownload(); };
el("duck").onchange = () => { selectSound(); clearDownload(); };
function syncVolume() {
  music.volume = video.volume * Number(el("volume").value) / 100;
}
el("volume").oninput = () => {
  el("volume-text").value = el("volume").value + "%";
  syncVolume();
  clearDownload();
};

el("export").onclick = () => perform("正在混合原声与配乐并导出 MP4…", async () => {
  el("original").disabled = el("volume").disabled = true;
  const original = el("original").checked;
  try {
    const result = await postJson("/api/export", {
      id: state.videoId, audio: state.audio, volume: Number(el("volume").value) / 100, original, duck:duckOn()
    });
    if (!result.video) throw new Error("服务未返回成片，请重试导出。");
    if (original !== el("original").checked) {
      clearDownload();
      message("导出期间已更改原声设置，请按当前设置重新导出。");
      return;
    }
    const download = el("download");
    download.href = result.video;
    download.hidden = false;
    message(window.parent === window ? "成片已生成，可下载保存。" : "成片已生成，可下载保存或继续分轨编辑。");
  } finally {
    el("original").disabled = !state.hasOriginal;
    el("volume").disabled = false;
  }
});

async function initialClip() {
  try { examples = await request("/api/examples"); } catch { /* Samples are optional. */ }
  for (const key of ["sample","station"]) el(key).hidden = !examples[key];
  if (state.busy || state.videoId) return;
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(clipStorage)); } catch { /* optional session restore */ }
  const linked = new URLSearchParams(location.search).get("clip");
  if (/^[a-f0-9]{32}$/.test(linked || "")) {
    saved = {id: linked, name: "分镜配乐示例", sample: false};
    history.replaceState(null, "", location.pathname);
  }
  if (saved?.id && typeof saved.name === "string") {
    return perform("正在打开上次的视频…", async () => {
      try {
        const result = await request("/api/video?id=" + encodeURIComponent(saved.id));
        showVideo(result, saved.name, saved.sample === true, saved.selection);
      } catch {
        try { sessionStorage.removeItem(clipStorage); } catch { /* optional session restore */ }
        message("上次的视频暂时无法读取，请重新上传。", true);
      }
    });
  }
  if (examples.sample || examples.station) return useSample(!examples.sample);
}

checkArk();
initialClip();

el('empty-screen').addEventListener('click', () => el('upload').click());
