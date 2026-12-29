import {selectMusicRange,DIRECTOR_RATIOS} from './public/mv-director-domain.js';

export const unitSteps = {
  'unit-pitch':'已听完选段，三个方向待选',
  'unit-board':'分镜已就绪',
  'unit-review':'审片完成',
  'unit-fix':'返工脚本已写好'
};
export function valid(ok,message='导演组返回的内容不完整，原版本已保留') {
  if(!ok)throw Object.assign(Error(message),{status:400});
}
export function text(value,max=480) {
  valid(typeof value==='string' && value.trim() && value.length<=max && !value.includes('\0'));
  return value.trim();
}
export function list(rows, slots, format) {
  valid(Array.isArray(rows) && rows.length===slots.length &&
    rows.every((r,i)=>r && r.id===slots[i].id),'镜头数量或编号不符，未覆盖原方案');
  return rows.map(format);
}
const fields={
  'unit-pitch':['selection','idea','ratio','references'],
  'unit-board':['index','draftId'],
  'unit-review':['output','locked'],
  'unit-fix':['output','ids','note']
};
export function issueSet(ids,shots){
  return Array.isArray(ids) && new Set(ids).size===ids.length && ids.every(id=>shots.some(s=>s.id===id));
}
export function checkUnit(s,kind,input,config) {
  valid(config,'请启用百炼导演组');
  valid(input?.confirmed===true && Object.keys(input).every(k=>k==='confirmed'||fields[kind].includes(k)),'请确认本次模型调用');
  if(kind==='unit-pitch'){
    const range=selectMusicRange(s.project,input.selection);
    valid(range.duration<=60,'请选取 2 到 60 秒的音乐');
    valid(DIRECTOR_RATIOS.includes(input.ratio) && typeof input.idea==='string' && input.idea.length<=2000 &&
      Array.isArray(input.references) && input.references.length<=3,'请检查创作要求和画幅');
    return;
  }
  if(kind==='unit-board'){
    valid(input.draftId && input.draftId===s.unit?.draft?.id && Number.isInteger(input.index) &&
      s.unit?.draft?.directions?.[input.index] && s.unit.draft.revision===s.revision,'创意选段已改变，请重新听歌');
    return;
  }
  valid(s.plan && !s.planStale && s.generated && s.generated.id===input.output && s.generated.revision===s.revision &&
    s.range.duration<=60 && s.plan.shots.length<=12,'请选择当前分镜的成片，最多 60 秒、12 镜');
  if(kind==='unit-review'){
    valid(issueSet(input.locked,s.plan.shots),'请确认锁定的镜头');
    valid(!s.unit?.reports?.[input.output],'此版本已有审片记录');
  }else{
    valid(input.note===undefined || (typeof input.note==='string' && input.note.length<=300),'请将导演备注控制在 300 字以内');
    const report=s.unit?.reports?.[input.output];
    valid(report && input.ids?.length && issueSet(input.ids,report.issues.filter(it=>it.editable)),
      '请只选择可返工镜头，锁定镜头和外部素材会保留');
    valid(!s.productionMode,'自动重拍仅支持标准图生视频工程，请用专业模式手动修改');
  }
}
