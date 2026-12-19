// Optional artwork and typography belongs to the template. Keep it when switching designs.
const specs={
 pulse:{primary:'荧光绿'},
 wave:{primary:'主紫色',colors:{深紫色:'#4a12c9',粉色条:'#f3a6cf',青色条:'#7fd3f0',黄色条:'#f2e27c',墨色:'#16112a',纸色:'#f7f5ff'}},
 album:{fields:['顶部小字'],primary:'频谱色'},
 widget:{primary:'频谱色'},ring:{primary:'光环颜色'},
 glass:{fields:['侧卡 1 文字','侧卡 2 文字','侧卡 3 文字','侧卡 4 文字'],photos:['侧卡图 1','侧卡图 2','侧卡图 3','侧卡图 4']},
 code:{primary:'高亮霓虹色',colors:{代码雨主色:'#a246e8',背景色:'#04000a'}},
 cd:{primary:'歌词颜色',photos:['背景图']},
 glow:{primary:'关键词',colors:{歌词颜色:'#faf6f4'}},
 crystal:{primary:'波形颜色',fields:['左上角标签'],colors:{低频光:'#e8c534',中频光:'#2f5be0',高频光:'#ee4a3a',主文字:'#121317'}},
 lock:{fields:['锁屏时间'],primary:'频谱色'},ribbon:{fields:['节日问候','顶栏文字','星星短句']},
 ruby:{fields:['标语'],photos:['中心图片']},island:{primary:'频谱色'},
 lily:{fields:['歌名副题','歌手副题']},popdisc:{fields:['歌名副题','歌手副题']},
 silk:{fields:['顶部状态文字','左下角标签']},
 terminal:{primary:'控制台强调色',colors:{控制台背景:'#141413',正文:'#f0ede6'},photos:['封面图']},
 story:{fields:['署名']},
 dance:{fields:['角色名','名牌','开场标题','副歌标题','纯音乐词'],photos:['插图']},
 slab:{fields:['间奏字幕']},data:{photos:['拍立得照片']},
 aura:{fields:['署名'],primary:'主色',colors:{背景色:'#7cc0e5',暗部色:'#1a82e5',点缀色:'#6750e5'}}
};
const states=new Map();
function make(tag,child){const node=document.createElement(tag);if(child)node.append(child);return node}
export function configure(model,draw,loadImage,report,reset=false){
 const {id,color}=model.template;
 const {fields=[],colors={},photos=[],primary='主题色'}=specs[id]||{};
 const box=document.querySelector('#templateFields');
 if(reset){
   for(const im of states.get(id)?.photos||[])if(im)URL.revokeObjectURL(im.src);
   states.delete(id);
 }
 if(!states.has(id))states.set(id,{fields:[],colors:Object.values(colors),photos:[],color});
 const state=states.get(id);model.options=state;
 model.color=state.color;
 const main=document.querySelector('#color');main.value=state.color;
 main.oninput=()=>{state.color=model.color=main.value;draw()};
 document.querySelector('#mainColorLabel').textContent=primary;
 box.replaceChildren();
 fields.forEach((name,i)=>{
   const label=make('label',name),field=make('input');
   field.maxLength=48;field.value=state.fields[i]||'';field.placeholder=name==='锁屏时间'?'例如 10:24':'选填';
   field.oninput=()=>{state.fields[i]=field.value;draw()};label.append(field);box.append(label)
 });
 if(id==='dance'){
    const label=make('label','进阶编排 JSON'),field=make('textarea');
    field.title='按起始秒数切换舞台字幕';field.placeholder='[{"at":0,"text":"开场"},{"at":5,"text":"合唱"}]';
    field.value=state.cues?JSON.stringify(state.cues):'';
    field.onchange=()=>{
      try{const list=JSON.parse(field.value||'[]');
        if(!Array.isArray(list)||list.length>120||!list.every(v=>Number.isFinite(v.at)&&v.at>=0&&typeof v.text==='string'))throw Error();
        state.cues=list.sort((a,b)=>a.at-b.at);draw();
      }catch{report('请按示例填写 at 秒数和 text 字幕，当前沿用上一次有效编排');field.value=state.cues?JSON.stringify(state.cues):''}
    };label.append(field);box.append(label)
 }
 const row=make('div');row.className='imagePickers';
 photos.forEach((name,i)=>{
   const pick=make('input');pick.type='file';pick.accept='image/png,image/jpeg,image/webp';pick.hidden=true;
   const button=make('button'),preview=make('img');preview.alt='';preview.src=(state.photos[i]||model.template.art).src;
   button.title='重选'+name;button.append(preview,name);button.onclick=()=>pick.click();
   pick.onchange=async()=>{
     if(!pick.files.length)return;
     const url=URL.createObjectURL(pick.files[0]);
     try{
       const im=await loadImage(url);if(state.photos[i])URL.revokeObjectURL(state.photos[i].src);
       state.photos[i]=im;preview.src=url;draw()
     }catch(e){URL.revokeObjectURL(url);report(e)}
     pick.value=''
   };row.append(button,pick)
 });
 if(photos.length)box.append(row);
 const palette=make('div');palette.className='colorPickers';
 Object.keys(colors).forEach((name,i)=>{
   const field=make('input');field.type='color';field.value=state.colors[i];
   field.oninput=()=>{state.colors[i]=field.value;draw()};
   const label=make('label',name);label.append(field);palette.append(label);
 });
 if(state.colors.length)box.append(palette);
}
