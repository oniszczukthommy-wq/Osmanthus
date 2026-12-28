// Storyboards refer to source-song seconds. No external requests are made here.
export const scenes = ['落日回环','蓝色行星','穿越霓虹','雨夜车窗'];
const lenses = ['正面推进','右侧推进','左侧推进','近景拉远','侧面近景','全景拉远'];
export function angles(scene) {
  if(scene===3)return ['远景','中远景','中景','近景','低角度远景','低角度中远景'];
  if(scene===2)return lenses.map((_,i)=>'旋转机位 '+pad(i));
  return lenses;
}
const visuals = [
  ['山脊上的光环渐亮','水面先露出一道金光，光环在远处合拢','把最后一点暖光留在湖面'],
  ['行星从暗蓝的山后升起','行星的光沿水面铺向镜头','星环隐入蓝色的天际线'],
  ['第一道光环掠过镜头','穿过连续的霓虹光圈，让最近一环擦过画框','穿出光隧道，留下中心的微光'],
  ['车窗上的雨滴映出街灯','雨水向下滑，街灯从玻璃后掠过','让车灯远去，焦点留在玻璃上的雨痕']
];
const motif = t=>/雨|街|伞|车站|路灯|城市|车窗|地铁|霓虹街|rain|city|street/i.test(t)?3:
  /月|星|梦|蓝|宇宙|夜空|planet|moon|dream/i.test(t)?1:
  /跳舞|奔跑|派对|旋转|闪烁|霓虹|疾驰|dance|neon/i.test(t)?2:
  /太阳|落日|日出|日落|夕阳|余晖|光芒|一圈|sunset|sunrise/i.test(t)?0:null;
const pad = i=>String(i+1).padStart(2,'0');
export function parts(slot,lines) {
  const overlaps=lines.filter(l=>l.end>slot.start && l.start<slot.end && l.text.trim());
  const span=l=>Math.min(l.end,slot.end)-Math.max(l.start,slot.start);
  const main=overlaps.sort((a,b)=>span(b)-span(a))[0];
  return {lyric:main?.text.trim()||'',accent:Number.isFinite(slot.accent)&&slot.accent>=slot.start&&slot.accent<slot.end?slot.accent:null};
}
export function localBoard({slots,lines,idea='',manual=false,productionMode='legacy'}){
  if(!slots.length)throw Error('请先选一段音乐');
  const pieces=slots.map(s=>parts(s,manual?[]:lines));
  const palette=motif(idea);
  const key=palette??motif(pieces[0].lyric)??0;
  const circle=[0,1,3,2],start=circle.indexOf(key);
  const shots=slots.map(({start:from,end},i)=>{
    const part=pieces[i],last=i===slots.length-1;
    const fallback=circle[(start+Math.floor((i+1)/2))%4];
    const scene=i===0?key:last&&i>=3?key:motif(part.lyric)??(palette!==null&&i%2===0?key:fallback);
    const lens=i===0?0:last?5:part.accent!==null?(i%2?3:4):[2,1,3,4][i%4];
    const row={...part,id:'shot-'+(i+1),start:from,end,scene,lens,locked:false};
    return {...row,story:visuals[scene][i===0?0:last?2:1],camera:angles(scene)[lens],
      face:productionMode==='lip-sync'&&!!part.lyric};
  });
  const result={shots,brief:'',look:'',summary:'',model:''};
  return audit(result);
}
export function audit(board) {
  const first=board.shots[0], last=board.shots.at(-1);
  return {...board,shots:board.shots.map((s,i,shots)=>{
    const left=shots[i-1],right=shots[i+1];
    const same=o=>o&&o.scene===s.scene&&o.lens===s.lens;
    const duplicate=same(left)?i-1:same(right)?i+1:null;
    const cut=left?.scene===s.scene;
    const review=duplicate!==null?'和第 '+pad(duplicate)+' 镜的场景、机位相同，建议换个景别。':
      s.face?'演唱镜头要留出嘴部，抽象样片只用于试节奏。':
      !left?(right?'先交代环境，留出下一镜的运动空间。':'用一次完整运镜走完这句。'):
      s===last&&first.scene===s.scene?'呼应开场的'+scenes[first.scene]+'，尾音落下再淡出。':
      cut?'保留'+scenes[s.scene]+'的光线，用景别变化接上镜。':
      '从'+scenes[left.scene]+'切入，保持上一镜的运动方向。';
    return {...s,duplicate,review:s.fromModel?s.review:review};
  })};
}
export function changeShot(board,i,patch){
  const s=board.shots[i];
  if(!s||s.locked)return board;
  const next={...s,...patch};
  if(patch.scene!=null && patch.scene!==s.scene && !s.fromModel&&!s.edited)
    next.story=visuals[patch.scene][i===0?0:i===board.shots.length-1?2:1];
  if(!s.fromModel)next.camera=angles(next.scene)[next.lens];
  if(patch.story!=null && s.fromModel)next.reviewChanged=true;
  if(patch.story!=null)next.edited=true;
  return audit({...board,shots:board.shots.map((row,j)=>j===i?next:row)});
}
export function retake(board,i) {
  const shot=board.shots[i];
  if(!shot||shot.locked)return board;
  for(let k=1;k<6;k++){
    const lens=(shot.lens+k)%6;
    if([board.shots[i-1],board.shots[i+1]].every(s=>!s||s.scene!==shot.scene||s.lens!==lens))
      return changeShot(board,i,{lens});
  }
  return board;
}
export function applyTeam(board,reply){
  if(reply.shots.length!==board.shots.length||reply.shots.some((s,i)=>s.id!==board.shots[i].id))
    throw Error('提案与当前分镜不匹配，请重新选择片段');
  const {model,brief,look,summary}=reply;
  return audit({model,brief,look,summary,shots:board.shots.map((s,i)=>{
    if(s.locked)return s;
    const {story,camera,review}=reply.shots[i];
    const scene=motif(story)??motif(look)??s.scene;
    const lens=/拉远|远离/.test(camera)?5:/特写/.test(camera)?4:/拉开|近景/.test(camera)?3:
      /向左/.test(camera)?2:/向右/.test(camera)?1:/推近|推进/.test(camera)?0:s.lens;
    return {...s,scene,lens,story,camera,review,fromModel:true,edited:false,reviewChanged:false};
  })});
}
export function briefText(original,board,lockedOnly=false){
  const notes=board.shots.map((s,i)=>{
    if(lockedOnly&&!s.locked)return '';
    const cue=s.accent===null?'':'，镜内 '+(s.accent-s.start).toFixed(2)+' 秒落动作';
    const note=s.fromModel&&!s.reviewChanged?'。审片建议 '+s.review:s.face?'，人物正面演唱，嘴部无遮挡':'';
    return (s.locked?'[保留] ':'')+'镜'+pad(i)+' '+s.story.trim()+'。'+s.camera+cue+note;
  }).filter(Boolean);
  if(!notes.length)return original;
  const head=lockedOnly?'以下镜头已锁定，请围绕这些镜头设计其余部分。':'【导演组分镜】';
  const value=[original,head,...(lockedOnly?[]:[board.brief,board.look]),...notes].filter(Boolean).join('\n');
  if(value.length>3000)throw Error('合计超出 '+(value.length-3000)+' 字，请精简想法或缩短选段');
  return value;
}
export function sampleURL(id,ratio,shots){
  if(!id||!shots.length)return '';
  const p=new URLSearchParams({song:id,start:shots[0].start,end:shots.at(-1).end,ratio,
    cuts:shots.slice(1).map(s=>s.start).join(',')||'single',
    crew:shots.map(s=>s.scene+'.'+s.lens).join(','),
    crewLocks:shots.map(s=>s.locked?'1':'0').join('')});
  return '/visualizer/beat-mv.html?'+p;
}
