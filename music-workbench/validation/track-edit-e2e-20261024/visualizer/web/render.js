import {players,extra,drawPlayer} from './collection.js';
import {special,drawSpecial} from './special.js';
const originals = [
  ['pulse','brat 字效','大字随鼓点切换，在荧光绿和黑色间翻转。','歌词视频 节拍律动','indie-pop','#c2fa08'],
  ['chat','歌词聊天框','两个人的对话，一句歌词一条消息。','歌词视频','city-pop','#1683ff'],
  ['wave','条纹巨字','紫色声波穿过海报，字形跟着重拍推近。','节拍律动 歌词视频 赛博朋克','synth-pop','#6529ff'],
  ['album','浅色播放页','柔光封面与轻盈频谱，搭配滚动歌词。','歌词视频 梦幻','dream-pop','#e35b9e'],
  ['vinyl','黑胶唱片','从封套抽出黑胶，唱片随旋律转动。','封面动效','bright-acoustic','#ffb64c'],
  ['tracks','编曲时间线','各频段变成彩色音轨，沿播放头展开。','节拍律动 赛博朋克','lofi','#4addbf'],
  ['ring','熔金声环','金色光环随低频伸缩，放大每一次心跳。','节拍律动 封面动效','urban-folk','#ffc36a'],
  ['film','电影播放器歌词','宽银幕、胶片颗粒与双行字幕。','歌词视频 梦幻','cinematic','#ffdf79'],
  ['night','雨夜电台','霓虹街景和白色频谱，记录深夜心情。','歌词视频 节拍律动','city-pop','#45f9df'],
  ['orbit','星轨律动','一圈发光的波纹绕着封面起伏。','梦幻 封面动效 节拍律动','gentle-piano','#b7acff'],
  ['poster','胶片日记','留白相纸叠上歌词，像翻开一本旧相册。','封面动效 歌词视频','chinese-pop','#983627'],
  ['echo','回声动态字','复古红底，文字的残影踩着重拍散开。','歌词视频 赛博朋克 节拍律动','synth-pop','#ff4740']
];
export const templates = [...originals.slice(0,4), players[0],...originals.slice(5,8), ...players.slice(1), ...special, originals[11], ...extra, originals[4], ...originals.slice(8,11)].map(([id,name,info,tags,asset,color])=>({id,name,info,tags,asset,color}));

export function getImage(src){
  return new Promise((resolve,reject)=>{
    const image=new Image();
    image.onload=()=>resolve(image);
    image.onerror=()=>reject(new Error('封面无法读取，请换一张图片'));
    image.src=src;
  });
}
export async function loadArt(){
  const assets=new Map();
  await Promise.all([...new Set(templates.map(t=>t.asset))].map(async key=>{
    assets.set(key,await getImage('./'+key+'.webp'));
  }));
  for(const template of templates) template.art=assets.get(template.asset);
}

const twoPi=Math.PI*2;
const clamp=x=>Math.min(1,Math.max(0,x));
const font='"Microsoft YaHei UI","PingFang SC",Arial,sans-serif';
const blurred=new WeakMap();
function softCover(image){
  if(blurred.has(image))return blurred.get(image);
  const bg=document.createElement('canvas');
  bg.width=bg.height=240;
  const ctx=bg.getContext('2d');
  ctx.filter='blur(14px)';
  ctx.drawImage(image,-32,-32,304,304);
  blurred.set(image,bg);
  return bg;
}
function crop(ctx,image,x,y,w,h,r=0){
  const ratio=Math.max(w/image.width,h/image.height);
  const sw=w/ratio,sh=h/ratio;
  ctx.save();
  if(r){ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.clip();}
  ctx.drawImage(image,(image.width-sw)/2,(image.height-sh)/2,sw,sh,x,y,w,h);
  ctx.restore();
}
function linesOf(text){
  const chars=Array.from(text);
  if(chars.length<8)return [text];
  const mid=Math.ceil(chars.length/2);
  const pos=text.lastIndexOf(' ',mid+2);
  const i=pos>mid/2?pos:mid;
  return [chars.slice(0,i).join('').trim(),chars.slice(i).join('').trim()];
}
function stamp(num){
  return String(Math.floor(num/60)).padStart(2,'0')+':'+String(Math.floor(num%60)).padStart(2,'0');
}

export function drawScene(canvas,model,time){
  const ctx=canvas.getContext('2d');
  const {template,spectrum,title,artist,lines,color,subtitle,duration}=model;
  const image=model.image||template.art;
  const {colors:inks=[],fields:fields=[]}=model.options||{};
  const scale=Math.min(canvas.width,canvas.height)/540;
  const w=canvas.width/scale,h=canvas.height/scale,x=w/2,y=h/2;
  const wide=w/h>1.22;
  ctx.setTransform(scale,0,0,scale,0,0);
  ctx.save();
  const absolute=time+model.start;
  const fi=Math.floor(absolute*(spectrum?.fps||30));
  const frame=spectrum?.frames[Math.min(fi,spectrum.frames.length-1)];
  const level=(i)=>frame?frame[Math.abs(i)%48]/255:.3+.6*Math.abs(Math.sin(i*4.27+time*2)*Math.cos(i*.13+time));
  const bass=(level(3)+level(5)+level(7))/3;
  const progress=clamp(time/duration);
  const current=lines.findIndex(line=>line.start<=time&&time<line.end);
  const line=current<0?null:lines[current];
  const words=line?.text||title;
  const age=line?time-line.start:time;
  const accent=color||template.color;
  function rect(a,b,width,height,fill,r=0){
    ctx.fillStyle=fill;
    if(!r){ctx.fillRect(a,b,width,height);return;}
    ctx.beginPath();ctx.roundRect(a,b,width,height,r);ctx.fill();
  }
  function circle(a,b,r,fill){
    ctx.beginPath();ctx.arc(a,b,r,0,twoPi);ctx.fillStyle=fill;ctx.fill();
  }
  function text(value,a,b,size,fill,weight=500,align='center',max=w*.9,family=font){
    if(!value)return;
    if(['pulse','chat','wave','album','vinyl','tracks','ring','night','orbit','poster','echo'].includes(template.id)&&lines.some(l=>l.text===value))size*=model.lyricScale||1;
    ctx.font=weight+' '+size+'px '+family;
    ctx.textAlign=align;ctx.textBaseline='middle';ctx.fillStyle=fill;
    ctx.fillText(value,a,b,max);
  }
  function bars(a,b,width,amp,fill,n=56,split=false){
    const step=width/n;
    for(let j=0;j<n;j++){
      const energy=level(Math.floor(47*(split?Math.abs(2*j/n-1):j/n)));
      const height=amp*(.025+energy**2);
      rect(a+j*step,b-height/2,step*.63,height,fill,step/3);
    }
  }
  function backdrop(opacity=.5,blur=false){
    const zoom=1.04+.035*Math.sin(.6*time);
    crop(ctx,blur?softCover(image):image,(1-zoom)*x,(1-zoom)*y,w*zoom,h*zoom);
    rect(0,0,w,h,'rgba(8,9,20,'+opacity+')');
  }
  function footer(fill='#fff'){
    text(subtitle||artist,x,h-36,15,fill,550,'center',w*.8);
  }
  function spectrumRing(r,fill){
    ctx.save();ctx.translate(x,y);
    ctx.strokeStyle=fill;ctx.lineWidth=2.1;ctx.lineCap='round';
    ctx.beginPath();
    for(let j=0;j<240;j++){
      const angle=twoPi*j/240+.06*time;
      const k=Math.round((1-Math.cos(angle*3))*23.5);
      const radius=r+(level(k)**2)*57+3;
      const dx=Math.cos(angle),dy=Math.sin(angle);
      ctx.moveTo(dx*r,dy*r);ctx.lineTo(dx*radius,dy*radius);
    }
    ctx.stroke();ctx.restore();
  }
  switch(template.id){
    default:{
      const render=special.some(s=>s[0]===template.id)?drawSpecial:drawPlayer;
      render({ctx,model,w,h,x,y,wide,time,level,bass,progress,current,line,words,age,accent,image,template,title,artist,lines,color,subtitle,duration,rect,circle,text,bars,backdrop,footer,spectrumRing,crop,stamp,linesOf,twoPi,font,clamp,softCover});
      break;
    }
    case 'pulse':
    case 'echo':{
      const echo=template.id==='echo';
      const reverse=!echo&&(Math.floor(time/2.8)%3===1||bass>.96);
      const ink=reverse?accent:'#0a0b0c';
      rect(0,0,w,h,reverse?'#0a0b0c':accent);
      rect(0,0,w,25,ink);rect(0,h-25,w,25,ink);
      text(title||'OSMANTHUS     /     SOUND IN MOTION',x,12.5,11,reverse?'#0a0b0c':accent,800);
      text(stamp(time)+'     ━━━━━    '+stamp(duration),x,h-12,11,reverse?'#0a0b0c':accent,800);
      const parts=model.poster?(echo?['ECHO','ECHO']:['DROP THE','BEAT']):linesOf(words);
      const size=Math.min(w/Math.max(2.3,Math.max(...parts.map(v=>v.length))*.92),h*.32);
      ctx.save();ctx.translate(x,y);ctx.rotate(echo?-.13:0);
      const impact=1+.035*bass+.06*Math.exp(-age*9);
      ctx.scale(impact,impact);
      for(let k=0;k<parts.length;k++){
        const yy=(k-(parts.length-1)/2)*size*.95;
        if(echo){
          for(let j=4;j>0;j--)text(parts[k],j*(6+bass*4),yy+j*8,size,'#ffcb8959',950,'center',w*.82,'Arial Black,'+font);
        }
        text(parts[k],0,yy,size,ink,1000,'center',w*.89,'Arial Black,'+font);
      }
      ctx.restore();
      for(let j=0;j<h;j+=4)rect(0,j,w,.86,'#00000013');
      text(subtitle||artist,x,h-54,15,ink,700);
      break;
    }
    case 'wave':{
      const grad=ctx.createLinearGradient(0,0,w,h);grad.addColorStop(0,accent);grad.addColorStop(1,inks[0]||'#4310cb');
      rect(0,0,w,h,grad);
      for(let j=0;j<260;j++){
        const z=j/260;
        const amp=(.28+.5*level(Math.round(z*47)))*h*(.52+.42*Math.sin(z*7+time));
        rect(w*z,y-amp/2,w/280,amp,(inks[1+Math.floor(z*3)]||'#b794fa')+'88');
      }
      for(let j=0;j<h;j+=5)rect(0,j,w,1,(inks[4]||'#250659')+'44');
      const parts=model.poster?['VOLUME','UP']:linesOf(words);
      const size=Math.min(h*.34,w*.29);
      parts.forEach((v,i)=>{
        const left=i===0;
        const yy=y+(i-(parts.length-1)/2)*size*.92;
        const xx=left?w*.042:w*.958;
        ctx.shadowBlur=12*scale;ctx.shadowColor='#ffe8a8';
        text(v,xx,yy+5,size,'#edaa6b',950,left?'left':'right',w*.92,'Arial Black,'+font);
        text(v,xx,yy-bass*5,size,inks[5]||'white',950,left?'left':'right',w*.92,'Arial Black,'+font);
        ctx.shadowBlur=0;
      });
      footer();break;
    }
    case 'chat':{
      rect(0,0,w,h,'#08090b');
      const pw=Math.min(w,h*.72),left=(w-pw)/2;
      const unit=pw/390;
      ctx.save();ctx.translate(left,0);ctx.scale(unit,unit);
      const ph=h/unit;
      rect(0,0,390,ph,'#101114');rect(0,0,390,95,'#1d1e22');
      text('21:30',19,18,12,'white',650,'left');text('▮▮▮  ◒  ▰',370,18,11,'white',650,'right');
      crop(ctx,image,174,25,42,42,22);text(title,195,81,12,'white',550,'center',300);
      bars(287,53,42,23,accent,10);text('‹',23,51,34,accent);text('◌',365,51,30,accent);
      const bottom=ph-174;
      const visible=lines.filter(v=>v.start<=time).slice(-Math.max(1,Math.floor((bottom-95)/57)));
      if(!visible.length)text('···',195,145,27,'white');
      visible.forEach((l,i)=>{
        const right=(lines.indexOf(l)%2===0);
        const msg=l.text;
        const mw=Math.min(320,Math.max(64,Array.from(msg).length*15+32));
        const top=112+i*57+Math.max(0,1-(time-l.start)*7)*12;
        const mx=right?374-mw:16;
        rect(mx,top,mw,40,right?accent:'#333438',20);
        text(msg,mx+mw/2,top+20,15,'white',450,'center',mw-26);
      });
      rect(0,bottom,390,174,'#222328');rect(17,bottom+7,356,29,'#37393e',17);
      text(subtitle||'Message',31,bottom+21,14,'#c8c8cc',400,'left',307);
      ['QWERTYUIOP','ASDFGHJKL','ZXCVBNM'].forEach((keys,i)=>{
        [...keys].forEach((k,j)=>{
          const a=195-keys.length*18.7+j*37.4;
          rect(a,bottom+45+i*33,34,28,'#505156',5);text(k,a+17,bottom+59+i*33,15,'white');
        });
      });
      rect(135,ph-10,120,4,'white',2);ctx.restore();break;
    }
    case 'album':{
      backdrop(0,true);rect(0,0,w,h,'#fff4');
      const cw=wide?w*.82:440,ch=wide?cw*.51:Math.min(676,h*.86);
      const a=x-cw/2,b=y-ch/2;
      ctx.save();ctx.shadowColor='#1d0b273d';ctx.shadowBlur=28*scale;ctx.shadowOffsetY=10*scale;
      rect(a,b,cw,ch,'#fff9fbed',27);ctx.restore();
      const sq=wide?ch:ch*.48;
      const cx=wide?a+sq/2:x,cy=wide?y:b+sq/2+17;
      crop(ctx,image,cx-sq/2,cy-sq/2,sq,sq,wide?26:17);
      const tx=wide?a+sq+(cw-sq)/2:x,ty=wide?b:b+sq+22;
      const tw=wide?cw-sq:cw,th=wide?ch:ch-sq-22;
      text(fields[0],tx,ty+th*.052,11,'#615174',450,'center',tw*.8);text(title,tx,ty+th*.17,Math.min(31,th*.112),'#1d1821',800,'center',tw*.86);
      text(artist,tx,ty+th*.28,16,'#6b5d66',500,'center',tw*.8);
      text(line?.text||subtitle||'♫',tx,ty+th*.48,19,'#2e2730',550,'center',tw*.86);
      if(line&&subtitle)text(subtitle,tx,ty+th*.57,14,'#655967',400,'center',tw*.85);
      bars(tx-tw*.4,ty+th*.705,tw*.8,th*.17,accent,48,true);
      text('◀◀      ▌▌     ▶▶',tx,ty+th*.87,15,'#1d1821',700);
      break;
    }
    case 'vinyl':{
      backdrop(.3,true);
      const r=wide?178:151;
      const cx=wide?x+121:x+84,cy=y-38;
      circle(cx,cy,r+6,'#0e0f13');
      for(let i=0;i<35;i++)circle(cx,cy,r-i*3,i%2?'#16171a':'#242529');
      ctx.save();ctx.translate(cx,cy);ctx.rotate(time*.65);
      crop(ctx,image,-r*.42,-r*.42,r*.84,r*.84,r);circle(0,0,9,'#101113');
      ctx.restore();
      const sq=2*r+8;
      const coverX=wide?x-300:x-232;
      crop(ctx,image,coverX,cy-sq/2,sq,sq,12);
      rect(coverX+18,cy+sq/2-45,sq-36,28,'#101012c0',5);
      bars(coverX+28,cy+sq/2-31,sq-56,24,accent,70);
      text(words,x,cy+r+53,26,'white',650);footer();break;
    }
    case 'tracks':{
      rect(0,0,w,h,'#20212c');
      const palettes=[accent,'#d289ff','#f684a7','#79acff','#fecb70','#e584fa'];
      const rh=(h-103)/6;
      for(let i=0;i<6;i++){
        const yy=62+i*rh;
        rect(0,yy,w,rh-4,'#2c2e38');
        const offset=(time*50+i*145)%340;
        for(let j=-1;j<=Math.ceil(w/340)+1;j++){
          const a=j*340-offset;
          rect(a,yy+2,324,rh-9,palettes[i],5);
          for(let k=0;k<92;k++){
            const d=(rh-12)*level((k+i*5)%48)*(.3+.65*Math.abs(Math.sin((j*7+i*13+k)*1.19)));
            rect(a+3.5*k,yy+(rh-5-d)/2,2.4,d,'#17182c80');
          }
        }
      }
      text(title,20,30,21,'#fff',700,'left',w*.65);
      text(stamp(time),w-18,30,18,'#FFF',500,'right');
      rect(x,50,3,h-83,'white');circle(x+1,52,6,'white');
      text(subtitle||artist,x,h-21,15,'white');break;
    }
    case 'orbit':
    case 'ring':{
      const gold=template.id==='ring';
      backdrop(.68,true);
      ctx.save();
      if(h<=600)ctx.translate(0,-23);
      const r=122+23*bass;
      ctx.save();ctx.shadowColor=accent;ctx.shadowBlur=18*scale;
      spectrumRing(r+9,accent);ctx.restore();
      circle(x,y,r+4,accent);crop(ctx,image,x-r,y-r,2*r,2*r,r);
      if(!gold){
        for(let i=0;i<42;i++){
          const angle=3.7*i+time*.18;
          const distance=176+(i*37)%158;
          circle(x+Math.sin(angle)*distance,y+Math.cos(angle)*distance,1+i%3,'#ffffffad');
        }
      }
      ctx.restore();
      text(words,x,h-64,23,'white',650);footer();break;
    }
    case 'night':{
      backdrop(.45);
      text(title,x,y-105,55,'#fff',850);
      text(artist,x,y-52,19,'#f2f2f2',500);
      bars(w*.13,y+36,w*.74,128,accent,95,true);
      text(line?.text||subtitle,x,y+143,25,'white',550);
      rect(w*.16,h-45,w*.68,3,'#ffffff5a');rect(w*.16,h-45,w*.68*progress,3,accent);break;
    }
    case 'poster':{
      rect(0,0,w,h,'#eae6da');ctx.save();ctx.translate(x,y);ctx.rotate(-.034+.018*Math.sin(.7*time)+.014*bass);
      const sq=Math.min(w*.76,h*.65);
      ctx.shadowColor='#30201236';ctx.shadowBlur=18*scale;
      rect(-sq/2-15,-sq/2-45,sq+30,sq+100,'#fffef9',3);ctx.shadowBlur=0;
      crop(ctx,image,-sq/2,-sq/2-30,sq,sq);text(words,0,sq/2+9,23,accent,650,'center',sq*.96);
      text(subtitle||artist,0,sq/2+35,13,'#655c53');ctx.restore();break;
    }
  }
  if(model.watermark){
    ctx.globalAlpha=.8;
    text('Osmanthus',w-18,19,13,'#ffffff',700,'right',140);
  }
  ctx.restore();
}

export function poster(canvas,template,time=1.3){
  const words=['你还醒着吗？','等你回家','我在路上啦','晚安，明天见'];
  const lines=words.map((text,i)=>({text,start:i*.55,end:(i+1)*.55}));
  drawScene(canvas,{template,poster:true,lines,start:0,duration:10,title:template.id==='album'?'Pink Moon Radio':'晚霞信笺',artist:'Osmanthus',subtitle:'',image:template.art},time%10);
}
