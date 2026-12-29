import {selectMusicRange,musicSlots} from './mv-director-domain.js';

// Editable starting points. These are local presets, never billed model turns.
export const treatments=[
  {title:'剧情短片',tone:'让一个小动作改变两个人的关系',beats:['用一个近景抛出悬念','用空间和视线交代关系','把回应留给最后一个重拍']},
  {title:'现场表演',tone:'跟着呼吸和重拍切换景别',beats:['从准备开口的瞬间开始','移向侧面，跟随表演者的动作','在最后一个长音回到正面']},
  {title:'视觉随想',tone:'让颜色、光影和形状跟着歌变化',beats:['从一种材质的细节开始','用运动或形状衔接两幅画面','回到第一个意象，让光线变化']}
];
export function offlineBoard(s,options){
  const range=selectMusicRange(s,{mode:'range',start:options.start,end:options.end});
  if(range.duration>60)throw Error('请选取 2 至 60 秒的音乐');
  const idea=options.idea.trim();
  const current=treatments[options.approach]||treatments[0];
  const slots=musicSlots(s,range,s.analysis);
  const shots=slots.map((slot,i)=>{
    const overlap=l=>Math.min(slot.end,l.end)-Math.max(slot.start,l.start);
    const lyric=[...slot.lyrics].sort((a,b)=>overlap(b)-overlap(a))[0]?.text;
    const beat=i===0?0:slot.id===slots.at(-1).id?2:1;
    const description=current.beats[beat]+(lyric?'，落在「'+lyric+'」':'');
    return {...slot,name:lyric||'镜头 '+(i+1),description};
  });
  return {...s,range,ratio:options.ratio,idea,outputs:[],generated:null,importedShots:{},
    planStale:false,unit:null,previews:{},local:true,plan:{style:current.title,summary:idea||current.tone,shots}};
}

export function bindComparison(current,previous,slider){
  const frame=()=>{if(Math.abs(previous.currentTime-current.currentTime)>.085)previous.currentTime=current.currentTime;};
  const sync=()=>{
    frame();
    previous.playbackRate=current.playbackRate;
    if(current.paused)previous.pause();
    else if(previous.paused)previous.play().catch(()=>{});
  };
  previous.muted=true;
  for(const name of ['play','pause','seeking','seeked','timeupdate','ratechange','ended'])current.addEventListener(name,sync);
  previous.addEventListener('loadedmetadata',sync,{once:true});
  slider.oninput=()=>slider.parentElement.style.setProperty('--compare',slider.value+'%');
  slider.oninput();
}

export function remember(key,value){
  try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}
}
export function recall(key){
  try{return JSON.parse(localStorage.getItem(key));}catch{return null;}
}

// The reel follows parent IDs, so an unrelated export can never be counted as a repair.
export function buildHistory(session){
  const reports=session.unit?.reports||{}, repairs=session.unit?.repairs||{};
  const outputs=session.outputs||[];
  const chain=[];
  let index=outputs.length-1;
  while(index>=0){
    const output=outputs[index];
    const report=reports[output.id];
    if(!report)break;
    const parent=outputs.findIndex(o=>o.id===report.parentId);
    const before=repairs[report.parentId]||(session.unit?.repair?.parentId===report.parentId?session.unit?.repair:null);
    const after=chain.length?repairs[output.id]||(session.unit?.repair?.parentId===output.id?session.unit.repair:null):null;
    const target=after?.tasks[0]||before?.tasks[0];
    const cut=report.cuts?.find(c=>c.id===target?.id);
    if(!cut)break;
    const patch=before?.patches.find(p=>p.id===cut.id);
    const prior=before?.tasks.find(t=>t.id===cut.id);
    chain.unshift({index,cut,patch,prior,report,issue:report.issues.find(i=>i.id===cut.id),
      comparison:report.comparison?.find(i=>i.id===cut.id),dispatch:after?.tasks[0]});
    if(parent<0||parent>=index)break;
    index=parent;
  }
  return chain.length>=2?chain:[];
}
