import {musicSlots,selectMusicRange,timedLyrics} from './mv-director-domain.js';

// All choices below work offline. A template never counts as a model invocation.
export const looks=[
  {id:'city-pop',title:'雨夜电影',kind:0,subject:'末班车里的两个人',place:'雨中的街口，橘红车灯映在玻璃上',motion:'隔着雨窗缓慢推近',finish:'车开了，留在玻璃上的倒影渐渐散开'},
  {id:'pop-rock',title:'现场实录',kind:1,subject:'舞台中央的主唱',place:'小型现场，红色背光和薄雾',motion:'手持跟拍，从琴弦抬到人群',finish:'最后一束逆光落在抬起的手上'},
  {id:'dream-pop',title:'粉色梦游',kind:2,subject:'漂浮的月亮',place:'粉紫云层下，无风的浅海',motion:'贴着水面向月光滑行',finish:'月亮沉进海里，画面回到第一圈波纹'},
  {id:'cinematic',title:'公路来信',kind:0,subject:'独自旅行的人',place:'日落前的山路，远处覆雪的山尖',motion:'从后视镜拉向远山',finish:'车尾消失在山口，天光留在后视镜里'},
  {id:'urban-folk',title:'日落民谣',kind:0,subject:'背着吉他的少年',place:'木窗边的黄昏，光落在旧吉他上',motion:'沿窗边光斑横移至指尖',finish:'弦的余震消失，街灯亮起'},
  {id:'synth-pop',title:'复古合成器',kind:2,subject:'紫色的复古合成器',place:'日落的云海与远山',motion:'紧贴琴键穿行，借反光切换远景',finish:'最后一个音符融入暮色'},
  {id:'electronic-dance',title:'霓虹舞池',kind:1,subject:'光束下的领舞',place:'深蓝色舞池，镜面球切出碎光',motion:'环绕舞者切至镜面球特写',finish:'灯光熄灭，只留下舞者剪影'}
];
export const routes=['讲一个故事','拍一场表演','跟着音乐做视觉'];
export function creationRange(song,from,seconds){
  const total=song.source.duration;
  if(!(total>=3))throw Error('音乐至少需要 3 秒');
  const span=Math.min(total,60,Math.max(3,seconds||30));
  const start=Math.max(0,Math.min(total-span,from||0));
  return selectMusicRange(song,{mode:'range',start,end:Math.min(total,start+span)});
}
export function newCreation(song,selection,ratio='16:9'){
  const given=song&&selection?.mode==='lyrics'?selectMusicRange(song,selection):
    selection?.mode==='range'?selection:song?.range;
  const range=song?creationRange(song,given?.start,given?given.end-given.start:30):null;
  return {range,ratio,mode:'manual',stage:'start',look:null,kind:null,idea:'',direction:'',
    subject:'',place:'',shots:[],refs:[],notes:[],log:[],coords:{},review:null,original:false};
}
export function cueText(song,range){
  if(!song||!range)return '';
  const lines=timedLyrics(song).filter(l=>l.start<range.end&&l.end>range.start);
  return lines.map(l=>l.text.trim()).filter(Boolean).slice(0,2).join('，');
}
export function preferredRoute(idea){
  if(/演唱|表演|舞台|现场|乐队|对口型|主唱/.test(idea))return 1;
  if(/抽象|视觉|意象|梦境|光影/.test(idea))return 2;
  return 0;
}
export function filmDirection(song,draft){
  const source=song?.plan,kind=draft.kind??draft.look?.kind??preferredRoute(draft.idea);
  const look=draft.look||looks[kind];
  // In the guided view, style is a separate choice from the story and cast.
  const original=!!(source?.shots?.length&&kind===0&&(!draft.look||draft.workflow)&&!draft.refs.length&&
    source.shots.some(shot=>shot.end>draft.range.start&&shot.start<draft.range.end));
  const subject=original&&source.characters?.length?source.characters.map(c=>c.name).join('、'):look.subject;
  const place=original&&source.scenes?.length?source.scenes[0].name:look.place;
  const premise=draft.idea||(original&&source.summary)||[subject,place,look.finish].join('，');
  return {subject,place,original,kind,direction:premise};
}
export function cutToMusic(song,draft){
  const range=selectMusicRange(song,draft.range);
  if(range.duration>60)throw Error('请选取 60 秒以内的片段');
  const look=draft.look||looks[draft.kind]||looks[0];
  const slots=musicSlots(song,range,song.analysis||{});
  const previous=song.plan?.shots||[];
  return slots.map((slot,i)=>{
    const overlap=item=>Math.max(0,Math.min(item.end,slot.end)-Math.max(item.start,slot.start));
    const best=items=>[...items].sort((a,b)=>overlap(b)-overlap(a))[0];
    const lyric=best(slot.lyrics)?.text||'';
    const ref=best(previous.filter(overlap));
    const move=i===0?'开场':i===slots.length-1?'收尾':['转场','跟拍','特写'][i%3];
    const action=i===0?draft.place+'，'+draft.subject+'入画':i===slots.length-1?look.finish:
      [look.motion,'给'+draft.subject+'一个特写，停一拍','镜头绕到侧面，顺着光线移向远处'][i%3];
    const description=draft.original&&ref?ref.description:
      (i===0&&draft.idea?draft.idea.trim().split(/[。！？\n]/)[0]+'。':'')+action;
    return {...slot,lyric,move,description,locked:false,asset:draft.original?ref?.id:null};
  });
}
export function shotInstruction(text,selected,shots){
  const hit=text.match(/第\s*([0-9]+|[一二三四五六七八九十两])\s*(?:个)?\s*(?:镜头|镜|幅|段)/);
  const token=hit?.[1];
  const n=token==='两'?2:Number(token)||'零一二三四五六七八九十'.indexOf(token);
  const id=hit?'shot-'+n:selected;
  const shot=shots.find(x=>x.id===id);
  if(!shot)return {error:hit?'这版没有第 '+n+' 镜。':'请先选中镜头，或写明第几镜。'};
  const at=shots.indexOf(shot)+1;
  const body=text.replace(hit?.[0]||/^\s*/,'').replace(/^\s*(请|帮我)?(把|将|给)?\s*[,，:：]?\s*/,'').trim();
  if(/^(解锁|取消锁定|锁定|锁住)[。！! ]*$/.test(body)){
    const locked=!/解锁|取消/.test(body);
    return {id,changes:{locked},reply:'第 '+at+' 镜已'+(locked?'锁定。':'解锁。')};
  }
  if(shot.locked)return {error:'第 '+at+' 镜已锁定。解锁后再改。'};
  const description=body.replace(/^(改成|改为|换成|换为|改一下|改|换|用)\s*[:：]?\s*/,'').trim();
  if(!description)return {error:'想把第 '+at+' 镜改成什么？'};
  return {id,changes:{description:description.slice(0,600),edited:true},reply:'第 '+at+' 镜的分镜词已更新。'};
}
export function reviewCuts(shots,range){
  const issues=[];
  const add=(shot,msg,fix=null)=>issues.push({id:shot.id,msg,fix});
  shots.forEach((s,i)=>{
    if(Math.abs(s.start-(i?shots[i-1].end:range.start))>.005||s.end<=s.start||
        (i===shots.length-1&&Math.abs(s.end-range.end)>.005))add(s,'时间没有接上，请重新排镜');
    if(!s.description?.trim())add(s,'缺少画面描述','跟随主体，慢慢推近');
    else if(i&&shots[i-1].description.trim()===s.description.trim())
      add(s,'和上一镜重复','切到反向近景，保留前一镜的光线'+(s.lyric?'，落在「'+s.lyric+'」':''));
    else if(s.musicCue?.impactAt&&!/拍|节奏|鼓点|乐句/.test(s.description)){
      const beat=s.musicCue.impactAt.toFixed(1);
      add(s,'第 '+beat+' 秒有重拍，可加一个动作落点',s.description.replace(/[。！!]+$/,'')+'。第 '+beat+' 秒随重拍停住镜头。');
    }
  });
  return issues;
}
export function applyNotes(shots,issues){
  return shots.map(shot=>{
    const note=issues.find(x=>x.id===shot.id&&x.fix);
    return note&&!shot.locked?{...shot,description:note.fix,edited:true}:shot;
  });
}
export function creationText(song,d){
  return ['《'+song.title+'》  '+d.ratio, routes[d.kind], d.direction,
    '人物 / '+d.subject, '场景 / '+d.place,...d.notes.map(x=>x.text),
    ...d.shots.map((s,i)=>`${i+1}. ${s.start.toFixed(2)}–${s.end.toFixed(2)}s ${s.locked?'[锁定] ':''}${s.description}${s.lyric?'\n「'+s.lyric+'」':''}`)].filter(Boolean).join('\n');
}
