export const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
export function atTime(list,time,get=x=>x.start){
  let lo=0,hi=list.length;
  while(lo<hi){
    const m=(lo+hi)>>>1;
    if(get(list[m])<=time) lo=m+1; else hi=m;
  }
  return lo-1;
}
export function buildShots(map,start,end,density=4,seed=0){
  const beats=map.beats.filter(x=>x>=start && x<end);
  let cuts=[start];
  // The first lyric can be a pickup. Snap to the original pulse grid without
  // imposing a beat on silence. Don't leave a flash frame at the end.
  if(beats.length>=2&&map.bpm){
    const step=60/map.bpm;
    for(let k=beats[0]-start>step*.55?density-1:density;k<beats.length;k+=density){
      if(beats[k]-cuts.at(-1)>.49&&end-beats[k]>.53*step*density)cuts.push(beats[k]);
    }
  }else{
    const count=Math.max(1,Math.round((end-start)/(density*.68)));
    for(let i=1;i<count;i++)cuts.push(start+(end-start)*i/count);
  }
  const sequence=[0,1,3,2,4,5,1,0,2,3,5,4];
  return cuts.map((t,i)=>({start:t,end:cuts[i+1]??end,lens:sequence[(i+seed)%sequence.length],scene:null,clip:null}));
}
export const steadyShot=shot=>shot?.steady===true&&shot.scene===2&&shot.lens===0&&!shot.clip;
export function frameAt(state,time){
  const {shots,map,trace}=state;
  const shot=shots[Math.max(0,atTime(shots,time))];
  const i=atTime(map.beats,time,x=>x);
  const delta=i<0?100:time-map.beats[i];
  const row=trace?.frames[Math.floor(time*trace.fps)];
  const energy=row?.length?row.reduce((a,b)=>a+b,0)/(255*row.length):.42;
  return {tm:time,u:clamp((time-shot.start)/(shot.end-shot.start),0,1),
    kick:Math.exp(-10*delta),energy,lens:shot.lens,scene:shot.scene??state.scene,
    ...(steadyShot(shot)?{steady:true}:{})};
}
export function captionAt(lines,time){
  const row=lines[atTime(lines,time)];
  if(!row||time>=row.end) return null;
  return {...row,progress:(time-row.start)/(row.end-row.start)};
}
export function dims(ratio,short){
  const long=2*Math.round(short*8/9);
  if(ratio==='4:3')return [2*Math.round(short*2/3),short];
  if(ratio==='3:4')return [short,2*Math.round(short*2/3)];
  return ratio==='9:16'?[short,long]:ratio==='1:1'?[short,short]:[long,short];
}
export function mediaTime(duration,elapsed,span){
  const pos=Math.max(0,elapsed)*fitRate(duration,span);
  const phase=elapsed>=span?Math.min(span,duration):pos%duration;
  return Math.max(0,Math.min(phase,duration-1/30));
}
export function timeText(t){
  const whole=Math.max(0,Math.round(t*100));
  return Math.floor(whole/6000)+':'+String(Math.floor(whole/100)%60).padStart(2,'0')+'.'+String(whole%100).padStart(2,'0');
}

export function lyricScene(text){
  return /雨|街|伞|站台|路灯|玻璃|城市|末班|车窗|地铁|窗外|凌晨|rain|street|train|city/i.test(text)?3:
    /月|星|晚安|夜空|梦|蓝色|海洋|宇宙|moon|dream|star/i.test(text)?1:
    /跳舞|奔跑|派对|转身|闪烁|霓虹|疾驰|dance|neon/i.test(text)?2:
    /太阳|阳光|日出|夕阳|余晖|光芒|一圈|sunset|sunrise/i.test(text)?0:null;
}

// Use only timed words overlapping this shot. A simple visual motif is a suggestion,
// not a claim to have inferred the singer's emotions or a full plot.
export function arrange(shots,lines,trace){
  let last=0;
  for(let i=0;i<shots.length;i++){
    const s=shots[i],mid=(s.start+s.end)/2;
    const cue=captionAt(lines,mid);
    const text=cue?.text||'';
    const frame=trace?.frames[Math.floor(mid*trace.fps)];
    const high=frame?.length&&frame.slice(0,8).reduce((a,x)=>a+x,0)>8*196;
    let motif=lyricScene(text);
    if(motif===null){
      const block=Math.floor(i/2);
      motif=i%2?last:high&&block%3===2?2:[0,1,3,1,0,2][block%6];
    }
    if(shots.length>=5&&i===shots.length-1&&text&&!/雨|城市|月|星/.test(text))motif=shots[0].scene??last;
    if(!s.clip&&!s.locked)s.scene=motif;
    last=motif;
  }
}

export function wrapWords(text,width){
  const rows=[];
  let chars=Array.from(text.trim());
  while(chars.length>width&&rows.length<2){
    const ideal=chars.length/Math.ceil(chars.length/width);
    let split=Math.round(ideal),score=Infinity;
    for(let i=1;i<=width;i++){
      const left=chars.slice(0,i).join('').trim();
      const right=chars.slice(i).join('').trim();
      if(!left||!right)continue;
      const boundary=/\s|[，。？！、,.!?]/.test(chars[i-1])||/\s/.test(chars[i]);
      const cost=Math.abs(i-ideal)+(boundary?0:3)+(right.length<2||left.length<2?10:0)
        +(right.length>width*(2-rows.length)?5:0);
      if(cost<score){score=cost;split=i;}
    }
    rows.push(chars.splice(0,split).join('').trim());
    while(chars.length&&/\s/.test(chars[0]))chars.shift();
  }
  if(chars.length)rows.push(chars.length>width?chars.slice(0,width-1).join('')+'…':chars.join(''));
  return rows;
}

export function directorShots(start,end,raw,seed=0){
  if(!raw||raw.length>4000||!(end>start))return null;
  const inner=raw==='single'?[]:raw.split(',').map(x=>/^\d{1,4}(?:\.\d{1,4})?$/.test(x)?Number(x):NaN);
  const edges=[start,...inner,end];
  if(inner.length>299||edges.some((t,i)=>!Number.isFinite(t)||(i>0&&t-edges[i-1]<.49)))return null;
  return edges.slice(0,-1).map((time,index)=>({start:time,end:edges[index+1],
    lens:[0,1,3,2,4,5][(index+seed)%6],scene:null,clip:null}));
}
export function fitRate(duration,span){
  // Slow down short takes or repeat in even cycles when covering a long shot.
  if(duration>=span)return 1;
  return Math.ceil(span/duration*.5)*duration/span;
}
