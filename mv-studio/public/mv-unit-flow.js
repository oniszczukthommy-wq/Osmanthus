// Both paths use the regular, versioned director queue. A reload never starts a paid call.
export const eligible = report => report?.issues.filter(i=>i.editable&&!i.locked) ?? [];
export const reportFor = s => s.unit?.reports?.[s.generated?.id];
export const level = s => {
  if (s.unit?.draft?.revision===s.revision) return 'pitch';
  if (reportFor(s)) return 'review';
  if (s.generated) return 'movie';
  return s.plan&&!s.planStale ? 'board' : 'start';
};

export async function runSequence({initial,first,input,auto,limit,run,quote,stopped,locked,subtitles}){
  let s=initial, kind=first, remaining=limit;
  // Only an initial pass can initiate a repair. Rechecks always hand back to the creator.
  let repaired=first==='unit-fix'||s.unit?.repair?.revision===s.revision;
  for(let hop=0;hop<10;hop++){
    if(stopped())break;
    let fields={};
    if(kind===first&&hop===0)fields=input;
    else if(kind==='unit-board')fields={draftId:s.unit.draft.id,index:0};
    else if(kind==='unit-review')fields={output:s.generated.id,locked};
    else if(kind==='unit-fix')fields={output:s.generated.id,ids:eligible(reportFor(s)).filter(i=>i.automatic).map(i=>i.id)};
    if(kind==='preview'||kind==='render'){
      const q=await quote(s);
      if(!q.canComplete)throw Error('图片或视频额度不足，已保留分镜');
      const predicted=kind==='preview'?q.imageCost:q.videoCost;
      const required=auto?q.total:predicted;
      if(!Number.isFinite(predicted)||!Number.isFinite(required)||!Number.isFinite(remaining)||
        required>remaining+.001)throw Error('已到图像与视频预算上限，未继续生成');
      remaining=Math.round((remaining-predicted)*100)/100;
      fields={unitLimit:predicted,...(kind==='render'?{subtitles}:{})};
    }
    if(stopped())break;
    s=await run(kind,{...fields,confirmed:true},s);
    if(!auto||stopped())break;
    if(kind==='unit-review'){
      if(repaired||!eligible(reportFor(s)).some(i=>i.automatic))break;
      repaired=true;
    }
    if(kind==='unit-board')repaired=false;
    kind=({'unit-pitch':'unit-board','unit-board':'preview',preview:'render',render:'unit-review',
      'unit-review':'unit-fix','unit-fix':'preview'})[kind];
    if(!kind)break;
  }
  return s;
}
