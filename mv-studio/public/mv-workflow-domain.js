import {cutToMusic,filmDirection,preferredRoute} from './mv-creation-path.js';
import {timedLyrics} from './mv-director-domain.js';

// kind is shared with the conversation editor (story, performance, concept).
export const filmKinds=['叙事 MV','对口型 MV','概念 MV'];
export const workflowSteps=['创意蓝图','创意脚本','视觉素材','故事板','最终视频'];
export const teamRoles=[
  {job:'首席创意官',name:'桂花',glyph:'spark'},
  {job:'视觉设计师',name:'Nova',glyph:'palette'},
  {job:'故事导演',name:'Sage',glyph:'clapper'}
];
export function musicProfile(song,range){
  const lines=timedLyrics(song).filter(x=>x.start<range.end&&x.end>range.start);
  const tags=[range.duration.toFixed(2).replace(/\.?0+$/,'')+' 秒'];
  const a=song.analysis?.rhythm;
  if(a?.bpm&&a.confidence>=.46)tags.push(Math.round(a.bpm)+' BPM');
  if(lines.length)tags.push(lines.length+' 句歌词');
  const summary=song.unit?.production?.music?.summary||'';
  for(const [re,label] of [[/女声/,'女声'],[/男声/,'男声'],[/流行/,'流行'],[/轻快/,'轻快'],[/摇滚/,'摇滚'],[/爵士/,'爵士']]){
    if(re.test(summary))tags.push(label);
  }
  return tags;
}
export function workflowState(draft){
  if(!draft.workflow)draft.workflow={step:draft.shots.length?3:0,assets:{},captions:true,dirty:false};
  const f=draft.workflow;
  if(!draft.shots.length)f.step=0;
  else if(!f.step)f.step=3;
  return f;
}
// Each timed line belongs to the shot with the longest overlap. A line
// crossing a cut must not be duplicated or dropped from the script.
export function distributeLines(lyrics,shots){
  const groups=shots.map(()=>[]);
  for(const line of lyrics){
    let index=-1,best=0;
    shots.forEach((s,i)=>{
      const overlap=Math.min(line.end,s.end)-Math.max(line.start,s.start);
      if(overlap>best){index=i;best=overlap;}
    });
    if(index>=0)groups[index].push(line);
  }
  return groups;
}
export function movieCaptions(song,d){
  const lines=timedLyrics(song);
  if(!d.shots.some(s=>s.captionEdited))return lines;
  const groups=distributeLines(lines,d.shots);
  return d.shots.flatMap((s,i)=>{
    if(!s.captionEdited)return groups[i];
    if(!s.lyric)return [];
    const lines=s.lyric.split(/\n/).filter(Boolean);
    const start=groups[i][0]?.start??s.start;
    const end=groups[i].at(-1)?.end??s.end;
    return lines.map((text,n)=>({text,start:start+(end-start)*n/lines.length,end:start+(end-start)*(n+1)/lines.length}));
  }).sort((a,b)=>a.start-b.start);
}
export function prepareScript(song,draft){
  const f=workflowState(draft);
  const prior=draft.shots;
  const art=filmDirection(song,draft);
  if(f.customArt){
    art.place=draft.place;art.subject=draft.subject;
    if(!art.place||!art.subject)throw Error('请补充人物和场景');
  }
  const plan={...draft,...art};
  const slots=cutToMusic(song,plan);
  const lines=distributeLines(timedLyrics(song),slots);
  const shots=slots.map((shot,i)=>{
    shot.lyric=lines[i].map(l=>l.text).join('\n');
    const old=prior.find(x=>sameCut(x,shot));
    if(old?.locked||old?.edited)return old;
    if(old&&old.asset===shot.asset){
      for(const key of ['take','still','localVideo'])if(Object.hasOwn(old,key))shot[key]=old[key];
      if(old.captionEdited){shot.lyric=old.lyric;shot.captionEdited=true;}
    }
    const original=song.plan?.shots?.find(x=>x.id===shot.asset);
    const cast=original?.characterIds?.map(id=>song.plan.characters?.find(c=>c.id===id)?.name).filter(Boolean).join('、');
    const scene=song.plan?.scenes?.find(x=>x.id===original?.sceneId)?.name;
    if(plan.kind===1)shot.description=['正面中近景，主唱抬眼进入第一句','切至侧前方，保留完整嘴型','镜头缓慢拉远，在尾音定住'][i===0?0:shot.end===plan.range.end?2:1]+(shot.lyric?'。对唱「'+shot.lyric+'」':'');
    let section=original?.section||shot.lyrics.find(x=>x.section)?.section||'';
    if(!section&&shot.musicCue?.entry&&!/选段起点/.test(shot.musicCue.entry))section=shot.musicCue.entry;
    return {...shot,section:section||'乐句 '+(i+1),cast:!f.customArt&&cast||'',scene:!f.customArt&&scene||''};
  });
  Object.assign(draft,art,{shots,stage:'cut',review:null});
  f.step=Math.max(1,prior.length?Math.min(3,f.step):1);
  f.dirty=false;
  return shots;
}
export function selectDirection(draft,kind,look){
  if(!filmKinds[kind])throw Error('无法使用此创意模式');
  draft.kind=kind;draft.look=look;
  workflowState(draft).dirty=!!draft.shots.length;
}
export function startWorkflow(draft){
  if(draft.kind==null)draft.kind=draft.look?.kind??preferredRoute(draft.idea);
  if(draft.stage==='start')draft.stage='route';
  return workflowState(draft);
}
export function sameCut(a,b){
  return a?.id===b?.id&&Math.abs(a.start-b.start)<.005&&Math.abs(a.end-b.end)<.005;
}
export function availableTakes(song,shot){
  if(!shot.asset)return [];
  return (song.outputs||[]).flatMap((out,index)=>{
    const cuts=song.unit?.reports?.[out.id]?.storyboard?.shots;
    const source=cuts?.find(x=>sameCut(x,shot));
    if(!source||!out.url||!cuts?.length||source.end-cuts[0].start>out.duration+.05)return [];
    return [{index,url:out.url,offset:source.start-cuts[0].start,image:source.image}];
  });
}
export function activeTake(song,shot){
  if(shot.still)return null;
  const list=availableTakes(song,shot);
  if(shot.take!==undefined)return list.find(x=>x.index===shot.take)||null;
  return list.at(-1)||null;
}
export function updateShot(draft,i,changes){
  const shot=draft.shots[i];
  if(!shot||shot.locked)throw Error('这镜已锁定，请先解锁');
  if(changes.description!==undefined&&!changes.description.trim())throw Error('请保留画面描述');
  if(Object.hasOwn(changes,'lyric')&&changes.lyric!==shot.lyric)changes={...changes,captionEdited:true};
  const edited=shot.edited||['description','cast','scene','section'].some(k=>Object.hasOwn(changes,k)&&changes[k]!==shot[k]);
  draft.shots[i]={...shot,...changes,edited};
  draft.review=null;draft.stage='cut';
  const f=workflowState(draft);f.step=Math.min(f.step,3);
}
export function filmAssets(song,draft){
  const f=workflowState(draft);
  const media=[];
  const cast=draft.subject.split('、').filter(Boolean).slice(0,6);
  const build=(isScene,name,i)=>{
    const source=draft.original?(isScene?song.plan?.scenes:song.plan?.characters)?.[i]:null;
    const id=(isScene?'scene-':'character-')+(i+1);
    const existing=f.assets[id]||{};
    const fallback=source?.description||(isScene?draft.place:draft.subject);
    media.push({id,isScene,name,description:existing.description||fallback,photo:existing.photo||'',
      image:source?.id,history:existing.history||[]});
  };
  cast.forEach((name,i)=>build(false,name,i));build(true,draft.place,0);
  return media;
}
export function changeAsset(song,draft,id,name,description,photo){
  const item=filmAssets(song,draft).find(x=>x.id===id);
  if(!item||!name?.trim()||!description?.trim())throw Error('请填写名称和描述');
  if(!item.isScene&&name.includes('、'))throw Error('每次只修改一个角色');
  const f=workflowState(draft);
  const history=[{name:item.name,description:item.description,photo:item.photo},...item.history].slice(0,5);
  f.assets[id]={description,photo,history};
  if(item.isScene)draft.place=name;
  else draft.subject=draft.subject.split('、').map((x,i)=>i===Number(id.split('-')[1])-1?name:x).join('、');
  for(const shot of draft.shots){
    if(shot.locked)continue;
    if(item.isScene&&shot.scene===item.name)shot.scene=name;
    if(!item.isScene&&shot.cast)shot.cast=shot.cast.split('、').map(x=>x===item.name?name:x).join('、');
  }
  f.customArt=true;
}
export function workflowText(d){
  const f=workflowState(d);
  return [filmKinds[d.kind],d.look?.title||'自动风格',d.ratio,d.direction||d.idea,
    '人物 / '+d.subject,'场景 / '+d.place,...Object.values(f.assets).map(x=>x.description),
    ...d.shots.map((s,i)=>`${i+1}. ${s.start.toFixed(2)}–${s.end.toFixed(2)}s ${s.locked?'[锁定] ':''}${s.section||s.move} · ${s.scene||d.place} · ${s.cast||d.subject}\n${s.description}${s.lyric?'\n「'+s.lyric+'」':''}`),
    ...d.notes.map(n=>n.text)].filter(Boolean).join('\n');
}
