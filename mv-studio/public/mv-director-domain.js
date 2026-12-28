// Shared by the guided MV page and server. All times are original-song seconds.
export const DIRECTOR_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'];
export const clone = value => JSON.parse(JSON.stringify(value));
const round = value => Math.round(value * 1000) / 1000;
export function timedLyrics(project) {
  return (project.lyrics || []).map((line, index) => ({...line, index}))
    .filter(line => Number.isFinite(line.start) && Number.isFinite(line.end) && line.start >= 0 && line.end > line.start && line.end <= project.source.duration + .15 && typeof line.text === 'string')
    .sort((a, b) => a.start - b.start);
}
export function selectMusicRange(project, selection) {
  const total = project.source?.duration;
  if (!Number.isFinite(total) || total < 2 || total > 1200) throw Error('歌曲时长不可用');
  let start, end;
  if (selection?.mode === 'full') { start = 0; end = total; }
  else if (selection?.mode === 'lyrics') {
    const lines = timedLyrics(project), from = selection.from, to = selection.to;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= lines.length) throw Error('请选择一句或连续多句歌词');
    start = Math.max(0, lines[from].start - .18); end = Math.min(total, lines[to].end + .3);
    if (selection.start !== undefined) start = selection.start;
    if (selection.end !== undefined) end = selection.end;
  } else if (selection?.mode === 'range') { start = selection.start; end = selection.end; }
  else throw Error('请选择歌词、时间片段或整首歌曲');
  if (![start, end].every(Number.isFinite) || start < 0 || end > total + .001 || end - start < 2 || end - start > 600) throw Error('音乐范围需为歌曲内的 2 秒至 10 分钟');
  return {mode: selection.mode, start: round(start), end: round(end), duration: round(end - start), ...(selection.mode === 'lyrics' ? {from: selection.from, to: selection.to} : {})};
}

// Keep the existing phrase / energy fallback for sparse, short or unsteady
// excerpts. Evenly distributed manual lyrics are captions, not acoustic evidence.
function phraseCuts(lyrics, range, analysis) {
  const candidates = [...lyrics.map(l => ({time: l.end + .12, weight: 1.4})), ...(analysis.accents || []).map(time => ({time, weight: .25}))];
  const cuts = [range.start];
  while (round(range.end - cuts.at(-1)) > 10) {
    const last = cuts.at(-1), energy = (analysis.energy || []).filter(x => x.time >= last && x.time < last + 8);
    const mean = energy.reduce((n, x) => n + x.value, 0) / Math.max(1, energy.length);
    const target = last + (mean > .6 ? 5 : 7);
    const valid = candidates.filter(x => x.time - last >= 3 && x.time - last <= 10 && range.end - x.time >= 2);
    valid.sort((a, b) => (Math.abs(a.time - target) - a.weight) - (Math.abs(b.time - target) - b.weight));
    cuts.push(round(valid[0]?.time ?? Math.min(last + 7, range.end - 2)));
  }
  cuts.push(range.end);
  return cuts.map(time=>({time}));
}

function averageEnergy(blocks, start, end) {
  const inside = blocks.filter(x=>x.time >= start && x.time < end);
  return round(inside.reduce((sum,x)=>sum+x.value,0) / Math.max(1,inside.length));
}

// Pick a path through actual beats. A whole-excerpt search avoids leaving a tiny
// final shot after a greedy cut. Endpoints always remain exactly as selected.
function rhythmCuts(lines, range, rhythm, energy) {
  const period=60/rhythm.bpm;
  const marks=lines.flatMap(l=>[l.start,l.end]);
  // Repeated, similarly spaced lines often indicate a hook. Favour matching
  // its natural line length over interrupting one line to hit a generic pace.
  const gaps=lines.slice(1).map((l,i)=>l.start-lines[i].start).filter(v=>v>=4 && v<=8).sort((a,b)=>a-b);
  const typical=gaps[Math.floor(gaps.length/2)];
  const regular=gaps.length>=2 && gaps.filter(v=>Math.abs(v-typical)<.72).length>=Math.max(2,(lines.length-1)*.55);
  const accents=new Set(rhythm.accents);
  const nodes=[{time:range.start, cost:0}, ...rhythm.beats
    .filter(time=>time >= range.start+2 && time <= range.end-2)
    .map(time=>{
      const phrase=marks.some(t=>Math.abs(t-time)<=Math.min(.3,period*.5));
      const inside=!phrase && lines.some(l=>l.start<time && l.end>time);
      return {time,phrase,strong:accents.has(time),inside};
    }), {time:range.end}];
  if (range.end-range.start<=10) return [nodes[0],nodes.at(-1)];
  const mean=averageEnergy(energy,range.start,range.end);
  for (let i=1; i<nodes.length; ++i) {
    const node=nodes[i];
    const local=averageEnergy(energy,node.time-6,node.time);
    const base=local>Math.max(.01, Math.min(.55,mean*1.08)) ? 5 : 6.5;
    const target=regular ? .32*base+.68*typical : base;
    const alignment=(node.phrase ? .78 : 0)+(node.strong ? .47 : 0)-(node.inside ? .5 : 0);
    node.cost=Infinity;
    for (let j=i-1; j>=0; --j) {
      const length=round(node.time-nodes[j].time);
      if (length>10) break;
      if (length<2) continue;
      const short=Math.max(0,4-length);
      const cost=nodes[j].cost + 1 + ((length-target)/2.25)**2 + short**2 - alignment;
      if (cost<node.cost) {node.cost=cost;node.from=j;}
    }
  }
  if (!Number.isFinite(nodes.at(-1).cost)) return null;
  const cuts=[];
  for (let i=nodes.length-1; i!=null; i=nodes[i].from) cuts.push(nodes[i]);
  return cuts.reverse();
}

export function musicSlots(project, range, analysis = {}) {
  const lyrics=timedLyrics(project);
  const lines=project.lyricsSource==='manual-even' ? [] :
    lyrics.filter(l=>l.text.trim() && l.start<range.end && l.end>range.start && l.end-l.start>=.3);
  const {rhythm,energy=[]}=analysis;
  const grid=rhythm?.confidence>=.46 && rhythm.bpm>=45 && rhythm.bpm<=205 &&
    Array.isArray(rhythm.beats) && rhythm.beats.length>=5 && Array.isArray(rhythm.accents) &&
    rhythm.beats.every((v,i,a)=>Number.isFinite(v) && v>=range.start && v<=range.end && (!i || v>a[i-1]));
  const aligned=grid && rhythmCuts(lines,range,rhythm,energy);
  const cuts=aligned || phraseCuts(lines,range,analysis);
  return cuts.slice(0,-1).map((node,i)=>{
    const start=node.time,end=cuts[i+1].time,duration=round(end-start);
    const slot={id:`shot-${i+1}`,start,end,duration,
      lyrics:lyrics.filter(l=>l.end>start && l.start<end).map(l=>({start:l.start,end:l.end,text:l.text}))};
    if (aligned) {
      const impact=rhythm.accents.filter(t=>t>=start+.45 && t<=end-.45)
        .sort((a,b)=>Math.abs(a-start-duration*.55)-Math.abs(b-start-duration*.55))[0];
      slot.musicCue={bpm:rhythm.bpm,energy:averageEnergy(energy,start,end),
        entry:i===0?'选段起点':(node.phrase?'乐句':'')+(node.strong?'重拍':'拍点'),
        ...(impact!=null ? {impactAt:round(impact-start)} : {})};
    }
    return slot;
  });
}
function text(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /\0/.test(value)) throw Error(`${label}内容不完整`);
  return value.trim();
}
export function validateCreativePlan(raw, slots) {
  if (!raw || !Array.isArray(raw.characters) || raw.characters.length > 3 || !Array.isArray(raw.scenes) || !raw.scenes.length || raw.scenes.length > 8 || !Array.isArray(raw.shots) || raw.shots.length !== slots.length) throw Error('角色、场景或分镜数量不完整');
  const entities = (list, prefix) => list.map((e, i) => ({id: `${prefix}-${i + 1}`, name: text(e.name, 60, '名称'), description: text(e.description, 650, '形象描述')}));
  const characters = entities(raw.characters, 'character'), scenes = entities(raw.scenes, 'scene');
  const shots = raw.shots.map((s, i) => {
    if (s.id !== slots[i].id || !scenes.some(x => x.id === s.sceneId) || !Array.isArray(s.characterIds) || s.characterIds.length > 2 || new Set(s.characterIds).size !== s.characterIds.length || s.characterIds.some(id => !characters.some(c => c.id === id))) throw Error('分镜关联的角色或场景不完整');
    return {...slots[i], name: text(s.name, 60, '分镜名称'), description: text(s.description, 650, '镜头描述'), sceneId: s.sceneId, characterIds: s.characterIds};
  });
  return {summary: text(raw.summary, 600, '方案说明'), style: text(raw.style, 300, '整体画风'), characters, scenes, shots};
}
export function affectedShots(plan, target) {
  if (target === 'all') return plan.shots.map(s => s.id);
  if (plan.shots.some(s => s.id === target)) return [target];
  if (plan.characters.some(s => s.id === target)) return plan.shots.filter(s => s.characterIds.includes(target)).map(s => s.id);
  if (plan.scenes.some(s => s.id === target)) return plan.shots.filter(s => s.sceneId === target).map(s => s.id);
  throw Error('请选择要修改的角色、场景或分镜');
}
export function applyCreativeEdit(plan, target, response) {
  const result = clone(plan); affectedShots(result, target);
  if (target === 'all') return validateCreativePlan(response, result.shots.map(({id, start, end, duration, lyrics, musicCue}) => ({id, start, end, duration, lyrics, ...(musicCue ? {musicCue} : {})})));
  const item = [...result.characters, ...result.scenes, ...result.shots].find(x => x.id === target);
  item.name = text(response.name, 60, '名称'); item.description = text(response.description, 650, '修改描述');
  return result;
}
const TEMPORAL_MARK = /(然后|接着|随后|之后|紧接着|再|最后)/;

// A shot description often narrates two beats ("画笑脸，然后转身走远").
// The still generator renders that as a split panel, so keep the first beat only.
function firstMoment(description) {
  const match = TEMPORAL_MARK.exec(description);
  if (!match) return description;
  const head = description.slice(0, match.index).replace(/[，,。；;、\s]+$/, '');
  return head.length >= 6 ? head : description;
}

export function previewRecipe(plan, item, ratio, references = []) {
  const isShot = item.id.startsWith('shot-');
  const dependencies = isShot ? [...item.characterIds, item.sceneId] : [];
  const details = dependencies.map(id => [...plan.characters, ...plan.scenes].find(x => x.id === id));
  const body = isShot ? firstMoment(item.description) : item.description;
  const framing = isShot
    ? 'MV单个镜头关键画面，参考图中的角色和场景保持一致。'
    : item.id.startsWith('character-')
      ? 'MV角色形象设定，单人清晰全身形象，保持外貌和服装。'
      : 'MV场景设定，展示空间、光线和环境。';
  const single = isShot ? '单幅画面，只表现上述一个瞬间，不要左右分屏、双联、多格或拼贴。' : '';
  const prompt = `${plan.style}。${framing}${body}。${details.map(x => x.description).join('。')}。${single}无文字、无字幕。`.slice(0, 1200);
  return {prompt, ratio, dependencies, references: isShot ? [] : references};
}
export function videoRecipe(shot, image, ratio) {
  // A single time in shot-local seconds is actionable without passing a dense
  // beat grid. Leave all pre-existing shots without a cue byte-for-byte intact.
  const at=shot.musicCue?.impactAt;
  const timing=Number.isFinite(at) && at>0 && at<shot.duration
    ? `约第${round(at)}秒让主要动作或运镜落到重拍，镜内保持连续。` : '';
  return {prompt: `${shot.description}。${timing}保持首帧的主体外貌、服装、场景和画风。自然连续运动，画面不添加文字。`, ratio, duration: Math.max(2, Math.ceil(shot.duration)), image: {material_id: image.materialId}};
}
