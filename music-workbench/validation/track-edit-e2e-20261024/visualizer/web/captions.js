// All imported timestamps refer to the full source, never the cropped output.
function seconds(value){
 const parts=value.trim().replace(',','.').split(':');
 return parts.reduce((v,n)=>60*v+Number(n),0);
}
export function captions(body,format,duration){
 const rows=body.replace(/^\uFEFF/,'').split(/\r?\n/);
 const records=[];
 function add(start,end,raw){
   const text=raw.replace(/<[^>]*>|\{\\[^}]*\}/g,'').replace(/\\[Nn]/g,' ').trim().slice(0,180);
   // Empty LRC time tags end the preceding lyric during breaks.
   if((text||format==='lrc')&&Number.isFinite(start)&&start>=0&&start<duration&&end>start)records.push({text,start,end:Math.min(end,duration)});
 }
 if(format==='lrc'){
   const offset=Number(body.match(/\[offset:([+-]?\d+)\]/i)?.[1]||0)/1000;
   for(const row of rows)for(const match of row.matchAll(/\[(\d+:\d+(?:[.,]\d+)?)\]/g)){
     add(Math.max(0,seconds(match[1])-offset),duration,row.replace(/\[[^\]]*\]/g,''));
   }
 }else if(format==='ass'){
   for(const row of rows)if(/^Dialogue:/i.test(row)){
     const parts=row.split(',');if(parts.length>=10)add(seconds(parts[1]),seconds(parts[2]),parts.slice(9).join(','));
   }
 }else{
   for(let i=0;i<rows.length;i++){
     const mark=rows[i].match(/^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)/);if(!mark)continue;
     const start=i+1;
     while(i+1<rows.length&&rows[i+1].trim()&&!rows[i+1].includes('-->'))i++;
     add(seconds(mark[1]),seconds(mark[2]),rows.slice(start,i+1).join(' '));
   }
 }
 records.sort((a,b)=>a.start-b.start);
 const out=[];
 for(const row of records){
   const prev=out.at(-1);
   if(prev&&row.start===prev.start){prev.text=[prev.text,row.text].filter(Boolean).join(' / ').slice(0,180);continue}
   if(prev)prev.end=Math.min(prev.end,row.start);
   out.push(row);
 }
 return out.filter(row=>row.text);
}

export function clipLines(lines,start,end){
 return lines.filter(l=>Math.min(l.end,end)-Math.max(l.start,start)>.005).map(l=>({
   start:Math.max(0,l.start-start),end:Math.min(end,l.end)-start,text:l.text
 }));
}

// Favor strong, sustained music and repeated sung lines. This is a local
// suggestion, not a semantic chorus detector. Snap to a lyric boundary.
export function highlight(item,spectrum,seconds){
 const fps=spectrum.fps,frames=spectrum.frames;
 const span=Math.min(seconds,item.duration),last=Math.max(0,item.duration-span);
 const prefix=new Float64Array(frames.length+1);
 for(let i=0;i<frames.length;i++){
   const f=frames[i];let total=0;
   for(let j=0;j<f.length;j++)total+=f[j]*f[j]*(j<12?1.1:1);
   prefix[i+1]=prefix[i]+total/(f.length*255**2);
 }
 const at=time=>prefix[Math.min(frames.length,Math.max(0,Math.round(time*fps)))];
 const counts=new Map();
 for(const l of item.lyrics)counts.set(l.text,(counts.get(l.text)||0)+1);
 let best=-Infinity,start=0;
 const candidates=item.lyrics.length?item.lyrics.map(l=>l.start):Array.from({length:Math.ceil(last*2)+1},(_,i)=>i/2);
 for(const pos of candidates){
   const a=Math.min(last,pos),b=a+span;
   let score=(at(b)-at(a))/Math.max(1,fps*span);
   for(const l of item.lyrics){
     if(l.end<=a||l.start>=b)continue;
     if(counts.get(l.text)>1)score+=.16*(Math.min(l.end,b)-Math.max(a,l.start))/span;
     if(l.start<b-.15&&l.end>b+.15)score-=.018;
   }
   if(score>best){best=score;start=a}
 }
 return {start,end:start+span}
}
