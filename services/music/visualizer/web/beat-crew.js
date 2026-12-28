import {atTime,captionAt,lyricScene} from './beat-plan.js';

// A director handoff must match the validated cut list in full. Never shift
// assignments past one missing shot, or apply them to a new automatic edit.
export function applyHandoff(shots,raw,locks){
  if(!shots.length||shots.length>300||typeof raw!=='string'||raw.length!==shots.length*4-1)return false;
  const codes=raw.split(',');
  if(codes.length!==shots.length||codes.some(code=>!(/^[0-3]\.[0-5]$/.test(code))))return false;
  const mask=typeof locks==='string'&&locks.length===shots.length&&/^[01]+$/.test(locks);
  codes.forEach((code,i)=>{
    shots[i].scene=+code[0];shots[i].lens=+code[2];
    if(mask)shots[i].locked=locks[i]==='1';
  });
  return true;
}

export const reserved=shot=>!!(shot.clip||shot.locked);
const view=(s,scene)=>({scene:s.scene??scene,lens:s.lens});
const equal=(a,b)=>a?.scene===b.scene&&a?.lens===b.lens;

// Source seconds are absolute even when opening only the second chorus.
// Read a bounded sample window, not the whole track, for every shot.
function listen(shot,{map,trace,lyrics}){
  const {start,end}=shot;
  const beats=map.beats;
  const count=atTime(beats,end-1e-6,x=>x)-atTime(beats,start-1e-6,x=>x);
  let peak=-1,focus=(start+end)/2,sum=0,n=0;
  if(trace?.fps){
    const from=Math.ceil(start*trace.fps),to=Math.min(trace.frames.length,Math.ceil(end*trace.fps));
    for(let j=from;j<to;j+=Math.max(1,Math.ceil((to-from)/128))){
      const bins=trace.frames[j];
      if(!bins?.length)continue;
      const energy=bins.reduce((a,b)=>a+b,0)/bins.length;
      sum+=energy;n++;
      if(energy>peak){peak=energy;focus=j/trace.fps;}
    }
  }
  const line=captionAt(lyrics,focus)||captionAt(lyrics,(start+end)/2);
  return {count,focus,level:n?sum/n:null,motif:lyricScene(line?.text||'')};
}

function art(cues,mode,i,anchor){
  const cue=cues[i];
  if(mode==='match')return {scene:anchor,why:'延续选中镜头'};
  if(mode==='pulse'&&cue.high)return {scene:2,why:'强化高能段落'};
  if(cue.motif!==null)return {scene:cue.motif,why:'呼应歌词意象'};
  if(i>1&&i===cues.length-1)return {scene:cues[0].motif??anchor,why:'回到开场色调'};
  if(mode==='pulse'&&cue.count>=4)return {scene:i%2?1:2,why:'按拍组换景'};
  return {scene:cue.high?0:anchor,why:cue.high?'提亮高能段落':'延续主色调'};
}

function camera(cue,mode,i,total){
  if(mode==='pulse')return [3,2,4,1,5,0][(i+Math.min(4,cue.count))%6];
  if(i===total-1&&total>1)return 5;
  if(cue.high)return [3,4][i%2];
  return [1,3,2,5][i%4];
}

// Inspect the actual neighbors after combining the art and camera decisions.
// The reviewer can change a camera, never an edit point or a protected take.
function review(rows){
  for(const [i,row] of rows.entries()){
    if(row.hold)continue;
    const neighbors=[rows[i-1],rows[i+1]].filter(n=>n&&!n.clip);
    if(neighbors.some(n=>equal(n.after,row.after))){
      while(neighbors.some(n=>equal(n.after,row.after)))row.after.lens=(row.after.lens+1)%6;
      row.corrected=true;
    }
    row.changed=!equal(row.before,row.after);
  }
}

export function crewPlan(state,{focus=0,one=false,mode='lyric',reference=focus}={}){
  const {shots,scene}=state;
  const cues=shots.map(s=>listen(s,state));
  const measured=cues.map(c=>c.level).filter(x=>x!==null);
  const mean=measured.reduce((a,b)=>a+b,0)/(measured.length||1);
  for(const cue of cues)cue.high=cue.level!==null&&cue.level>mean+Math.max(3,mean*.035);
  const anchor=shots[reference]?.scene??scene;
  const rows=shots.map((s,i)=>{
    const before=view(s,scene),cue=cues[i],clip=!!s.clip;
    const hold=clip?'已导入视频':s.locked?'已锁定':one&&focus!==i?'保留其他镜头':'';
    const design=art(cues,mode,i,anchor);
    const after=hold?{...before}:{scene:design.scene,lens:camera(cue,mode,i,shots.length)};
    // A request for an alternate take should still offer a useful view when
    // the shot already happens to use the preferred camera for this mode.
    if(!hold&&(one||shots.length===1)&&equal(before,after))after.lens=(after.lens+2)%6;
    return {shot:s,before,after,cue,hold,clip,why:design.why,changed:false};
  });
  review(rows);
  return {rows,changes:rows.filter(row=>row.changed),protected:shots.filter(reserved).length};
}

// Store only the two generated properties. Edits made after applying the
// proposal, locked shots and imported videos always win over undo.
export function applyCrew(state,plan){
  const applied=[],live=new Set(state.shots);
  for(const row of plan.changes){
    const s=row.shot;
    if(!live.has(s)||reserved(s)||!equal(view(s,state.scene),row.before))continue;
    applied.push({s,scene:s.scene,lens:s.lens,next:row.after});
    Object.assign(s,row.after);
  }
  return {count:applied.length,undo(){
    let restored=0;
    const current=new Set(state.shots);
    for(const {s,scene,lens,next} of applied.splice(0)){
      if(!current.has(s)||reserved(s)||!equal(s,next))continue;
      Object.assign(s,{scene,lens});restored++;
    }
    return restored;
  }};
}
