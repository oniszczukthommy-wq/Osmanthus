export const players = [
 ['widget','封面小部件播放器','在模糊光影上浮起一张封面，频谱跟着音乐跃动。','节拍律动 封面动效','bright-acoustic','#fff3cc'],
 ['glass','毛玻璃封面流播放器','层叠唱片在柔光里随节拍前后移动。','节拍律动 封面动效','urban-folk','#ffc479'],
 ['equal','正在播放频谱卡','封面拾色的镜像频谱，逐句显示歌词。','节拍律动 封面动效','indie-pop','#fbdec1'],
 ['code','代码雨','穿过紫色字符隧道，歌词从乱码里浮现。','赛博朋克 歌词视频','synth-pop','#fd77ee'],
 ['crush','粉色心跳字幕','剪纸爱心与网点底纹，歌词随鼓点弹起。','歌词视频','dream-pop','#ff67b2'],
 ['cd','CD 弹出播放器','从封套滑出的光盘在彩色光斑中旋转。','节拍律动 封面动效','bright-acoustic','#cafbff'],
 ['glow','粉光歌词','黑色舞台上，下一句从粉色辉光里出现。','梦幻 歌词视频','dream-pop','#ff427b'],
 ['crystal','毛玻璃声波盘','柔和渐变里的玻璃圆盘和实时音波。','梦幻 节拍律动','gentle-piano','#464079'],
 ['lock','锁屏播放器','全幅壁纸、时间与半透明播放器。','节拍律动 封面动效','cinematic','#ffe9c1'],
 ['ribbon','缎带圣诞灯','金星点亮绿丝带，灯珠跟着低音闪烁。','节日热点','bright-acoustic','#258153'],
 ['runner','CRT 像素 VJ','夜色中奔跑的像素人，在节拍上跳跃。','节拍律动 梦幻','synth-pop','#ff5221'],
 ['ruby','暗红频谱环','旋转的暗红声环在重拍时向外扩张。','赛博朋克 节拍律动','indie-pop','#fd246f'],
 ['collage','蓝色石膏拼贴','钴蓝印刷网点、石膏剪影和手工拼贴的纸张。','歌词视频','gentle-piano','#132eff'],
 ['island','灵动岛滚动歌词','顶部胶囊播放条与跟唱歌词。','节拍律动 歌词视频','city-pop','#fd6894'],
 ['heart','玫红界面部件歌词','歌词在发光的霓虹胶囊里逐句切换。','梦幻 歌词视频','synth-pop','#ff2473']
];
export const extra = [
 ['slab','色块文字 PV','撞色背景紧跟重拍，立体字从画面两侧切入。','歌词视频','urban-folk','#ffd036'],
 ['pier','像素海边夏夜','穿过灯火中的小镇，歌词在复古对话框中打出。','梦幻 歌词视频','lofi','#ffc362'],
 ['data','节拍数据海报','把歌词排进蓝色表格，随节拍点亮每一格。','歌词视频 节拍律动','chinese-pop','#1636eb'],
 ['aura','瞬间 · 流光渐变','蓝绿色光团随旋律流动，配上轻盈短句。','歌词视频 节拍律动','dream-pop','#56cede']
];

export function drawPlayer(o){
 const {ctx,model,w,h,x,y,time:t,level,bass:k,progress:p,current:i,words,age,accent:c,image:img,template,title,artist,lines,duration,rect,circle,text,bars,backdrop,footer,spectrumRing,crop,stamp,linesOf,twoPi,font,clamp,wide}=o;
 const {fields:F=[],photos:P=[],colors:C=[]}=model.options||{};
 const id=template.id,W='#ffffff',B='#100d20',pi=Math.PI, sin=Math.sin,cos=Math.cos;
 const lyric=model.poster?({crush:'Crush',slab:'VIBE',glow:'NEON',code:'Lost in the code',collage:'in motion sound',heart:'On Repeat',data:'DROP ON EVERY BEAT'}[id]||'与你相约在夏日海边'):words;
 const z=model.lyricScale||1;
 const box=(a,b,d,e,ink,r=0)=>rect(a-d/2,b-e/2,d,e,ink,r);
 const line=(a,b,d,e,col,l=1)=>{ctx.beginPath();ctx.moveTo(a,b);ctx.lineTo(d,e);ctx.lineWidth=l;ctx.strokeStyle=col;ctx.stroke()};
 const path=(points,fill)=>{ctx.beginPath();for(const [a,b] of points)ctx.lineTo(a,b);ctx.closePath();ctx.fillStyle=fill;ctx.fill()};
 const shadow=(a,r)=>{ctx.shadowColor=a;ctx.shadowBlur=r*ctx.getTransform().a};
 const cover=(a,b,d,r=8,im=img)=>crop(ctx,im,a-d/2,b-d/2,d,d,r);
 const label=(v,a,b,d,m,col=W,align='center')=>text(v,a,b,d*z,col,760,align,m);
 const gradient=(a,b,d,e,...cols)=>{const g=ctx.createLinearGradient(a,b,d,e);cols.forEach((v,j)=>g.addColorStop(j/(cols.length-1),v));return g};
 function halo(a,b,r,ink){const g=ctx.createRadialGradient(a,b,0,a,b,r);g.addColorStop(0,ink);g.addColorStop(1,ink.slice(0,7)+'00');circle(a,b,r,g)}
 function progress(a,b,d,col=W){box(a,b,d,3,col+'44');rect(a-d/2,b-1.5,d*p,3,col);circle(a-d/2+d*p,b,3.5,col)}
 function controls(a,b,d,col=W){text('♡',a-d*.41,b,21,col);text('◀◀      ▌▌      ▶▶',a,b,15,col,600,'center',d*.61);text('☰',a+d*.41,b,16,col)}
 function stack(a,b,d,ink=W,gap=39){
  if(!lines.length){label(lyric,a,b,26,d,ink);return}
  const index=i>=0?i:lines.findLastIndex(l=>l.start<=t);
  for(let j=-2;j<=2;j++){
   const l=lines[index+j];if(!l)continue;
   const k1=1-Math.min(1,Math.max(0,t-(lines[index]?.start||0))*3.5);
   ctx.globalAlpha=j===0?1:.62-.16*Math.abs(j);text(l.text,a,b+(j+k1*k1)*gap,(j===0?24:18)*z,ink,j===0?750:480,'center',d)
  }ctx.globalAlpha=1
 }
 function star(a,b,r,col,n=5){path(Array.from({length:2*n},(_,j)=>[a+sin(j*pi/n)*r*(j%2?.5:1),b-cos(j*pi/n)*r*(j%2?.5:1)]),col)}
 function disc(a,b,d){
  ctx.save();ctx.translate(a,b);ctx.rotate(t*.83);const g=ctx.createConicGradient(0,0,0);
  ['#eeeef1','#a7ecff','#f9b0e6','#ffc888','#b6ffe1','#d9d7ff','#fcffff','#848592','#eeeef1'].forEach((v,j)=>g.addColorStop(j/8,v));
  circle(0,0,d,g);for(let j=0;j<22;j++){ctx.strokeStyle='#ffffff49';ctx.beginPath();ctx.arc(0,0,d*.37+j*d*.027,0,twoPi);ctx.stroke()}
  cover(0,0,d*.9,d);circle(0,0,d*.12,'#e5e5eb');circle(0,0,d*.06,B);ctx.restore()
 }
 function dots(step,ink){ctx.beginPath();for(let a=0;a<w;a+=step)for(let b=0;b<h;b+=step)ctx.rect(a,b,1.6,1.6);ctx.fillStyle=ink;ctx.fill()}
 function heart(a,b,d,ink){ctx.save();ctx.translate(a,b);ctx.scale(d,d);ctx.beginPath();ctx.moveTo(0,.9);ctx.bezierCurveTo(-2,-.6,-.54,-1.41,0,-.53);ctx.bezierCurveTo(.54,-1.41,2,-.6,0,.9);ctx.fillStyle=ink;ctx.fill();ctx.restore()}
 switch(id){
  case 'widget':{
   backdrop(.08,true);const d=390+14*k;shadow('#10122166',22);cover(x,y,d,32);shadow(B,0);
   box(x,y,d,d,gradient(x,y-180,x,y+180,'#00000010','#000000a9'),32);
   text(artist,x,y-137,16,W);label(lyric,x,y-20,30,d*.85);bars(x-130,y+39,260,41,c,64,true);
   text(title,x,y+83,19,W,750,'center',d*.85);progress(x,y+119,d*.8);controls(x,y+151,d*.8);break
  }
  case 'glass':{
   backdrop(.20,true);halo(x,y,310,c+'73');const v=y-43;
   for(const j of [-2,2,-1,1,0]){
    const sc=1-.12*Math.abs(j),d=246*sc,u=x+j*(wide?142:101)+sin(t*1.7+j)*13;
    const ix=j<0?j+2:j+1;
    ctx.save();ctx.translate(u,v);ctx.rotate(j*.035);ctx.globalAlpha=sc;
    box(0,0,d+19,d+32,'#ffffff6b',18);cover(0,-5,d,8,j===0?img:(P[ix]||img));box(0,0,d,d+12,'#ffffff24',9);
    if(j!==0){box(j<0?-d*.29:d*.29,56,d*.42,31,'#100b2088',8);text(F[ix]||artist,j<0?-d*.29:d*.29,56,12,W,620,'center',d*.4)}
    else text(title,0,83,17,W,740,'center',d*.9);
    ctx.restore()
   }
   box(x,y+161,w*.8,70,'#ffffff38',35);cover(x-w*.4+40,y+161,47);label(lyric,x-w*.4+80,y+152,17,w*.39,W,'left');
   text(artist,x-w*.4+80,y+176,12,W,400,'left',w*.3);bars(x+w*.18,y+160,w*.16,35,c,28);break
  }
  case 'equal': case 'film':case 'cd':{
   const film=id==='film',cd=id==='cd';if(cd&&P[0]){crop(ctx,P[0],0,0,w,h);rect(0,0,w,h,'#05070a68')}else backdrop(film?.74:.46,id!=='cd');
   const a=wide?w*.255:x,b=wide?y-5:y-h*.196,d=wide?Math.min(w*.32,296):Math.min(260,h*.35);
   if(cd||film)disc(a+d*(.32+.09*sin(t)),b,d*.45);
   if(film){rect(0,0,w,42,'#02010e');rect(0,h-40,w,40,'#02010e');text('●   NOW PLAYING',35,22,12,c,700,'left')}
   shadow('#00000066',21);cover(a-(film||cd?d*.16:0),b,d,12);shadow(B,0);
   if(cd)for(let j=0;j<30;j++){ctx.strokeStyle='hsla('+((j*53+t*25)%360)+',100%,89%,.65)';ctx.lineWidth=2+k;ctx.beginPath();ctx.arc((j*77+t*12)%w,h-((j*153+t*32)%h),4+level(j)*18,0,twoPi);ctx.stroke()}
   const tx=wide?w*.727:x,ty=wide?y:y+h*.206,tw=wide?w*.43:w*.74;
   if(cd||film){stack(tx,ty,tw,cd?c:W);bars(tx-tw*.32,ty+120,tw*.64,30,c,42,true);progress(a,b+d/2+19,d);if(wide)controls(a,b+d/2+52,d)}
   else{const off=wide?126:88;label(title,tx-tw/2,ty-off,33,tw,W,'left');text(artist,tx-tw/2,ty-off+33,16,W,440,'left',tw);
    bars(tx-tw/2,ty+4,tw,wide?84:49,c,78,true);progress(tx,ty+off*.44,tw);
    label(lyric,tx,ty+off*.81,21,tw);text(lines[i+1]?.text,tx,ty+off*.81+31,15,'#ffffff99',500,'center',tw)}
   break
  }
  case 'code':{
   rect(0,0,w,h,C[1]||'#140622');halo(x,y,w*.44,c+'66');
   ctx.font='bold 14px monospace';ctx.fillStyle=C[0]||c;
   const symbols='09F3+∗ABC7682/001';
   for(let j=0;j<64;j++){
    const dx=(j-32)*w/62, sc=.26+Math.abs(dx)*1.9/w;
    for(let q=0;q<23;q++){const r=(q/23+j*.16+t*(.32+.035*(j%4)))%1;
     const d=(r-.5)*h*1.62*sc;ctx.globalAlpha=(1-r*.74)*(.26+level(j)*.7);ctx.fillText(symbols[(j*24+q+Math.floor(t*6))%symbols.length],x+dx*(.83+.38*Math.abs(d)/y),y+d)}
   }
   ctx.globalAlpha=1;shadow(c,12);label(lyric.slice(0,Math.ceil(age*34)),x,y,46+8*k,w*.83);shadow(B,0);footer(c);break
  }
  case 'crush':{
   rect(0,0,w,h,c);dots(6,'#4d0c8844');halo(x,y,300,'#ffc3dfbb');
   for(let j=0;j<11;j++){let a=(j*89+45)%w,b=h-(t*34+j*127)%h;heart(a,b,9+level(j)*18,j%2?'#fff1b7':'#ed2876')}
   ctx.save();ctx.translate(x,y);ctx.rotate(-.081);ctx.transform(1,0,-.17,1,0,0);
   label(lyric,5,6,106+22*k,w*.87,'#fff3df');label(lyric,0,0,106+22*k,w*.87,'#713bb5');ctx.restore();footer('#381449');break
  }
  case 'glow':{
   rect(0,0,w,h,'#050306');halo(x,y,245,c+'30');const size=68+16*k;
   ctx.save();ctx.transform(1,0,-.11,1,.11*y,0);
   ctx.globalAlpha=.24;label(lyric,x,y-27,size*1.4,w*.93,c);ctx.globalAlpha=1;
   shadow(c,8+14*k);label(lyric,x-4,y,size,w*.8,'#3c43fa');label(lyric,x+4,y,size,w*.8,c);label(lyric,x,y,size,w*.8,C[0]||W);ctx.restore();
   text(title+'   /   '+artist,x,y+89,16,W,560,'center',w*.78);break
  }
  case 'crystal':{
   rect(0,0,w,h,'#fbf6ed');halo(x-120,y,250+85*k,(C[0]||'#ffd071')+'ac');halo(x+155,y+18,249+92*level(35),(C[2]||'#fa9b9b')+'99');halo(x,y-90,210+59*level(19),(C[1]||'#70b7fb')+'77');text(F[0],27,26,14,C[3]||B,660,'left',w*.64)
   for(let j=0;j<48;j++){const a=j*w/48;rect(a,h*(1-level(j)),w/51,h*level(j),'#ffffff2a')}
   const b=wide?y:y-70;shadow('#453f6277',16);circle(x,b,144,'#ffffff99');shadow(B,0);circle(x,b,141,'#ffffff44');
   bars(x-154,b,308,210,c,85,true);
   label(title,wide?w*.155:x,wide?b-14:b-175,28,wide?w*.27:w*.84,C[3]||B);label(lyric,wide?w*.834:x,wide?b+15:b+184,20,wide?w*.28:w*.86,C[3]||c);footer(B);break
  }
  case 'lock':{
   backdrop(.24);const b=y+h*.239, d=Math.min(w*.81,450);
   text(artist,x,h*.086,17,W);text(F[0]||stamp(t),x,h*.233,112,W,250,'center',w*.86);label(lyric,x,y-3,25,w*.85);
   box(x,b,d,145,'#0c102558',24);box(x,b,d-2,143,'#ffffff29',23);cover(x-d/2+47,b-26,54);
   text(title,x-d/2+86,b-36,18,W,700,'left',d-190);text(artist,x-d/2+86,b-12,15,W,450,'left',d-190);
   bars(x+d/2-84,b-27,60,36,c,15);progress(x,b+12,d-50);controls(x,b+44,d-58);break
  }
  case 'ribbon':{
   rect(0,0,w,h,gradient(0,0,w,h,'#f6fff5','#fffbe0','#cff7d1'));const a=wide?w*.71:x,b=wide?y:y-42;
   for(let j=0;j<65;j++)circle((j*77+t*6)%w,(j*83+t*18)%h,1+j%4,'#ffffffbb');
   box(a,b+161,28,86,'#744334');for(let j=4;j>=0;j--){const rr=57+j*27,v=b-126+j*57;
    path([[a,v-40],[a-rr,v+66],[a+rr,v+66]],j%2?'#62ad77':c);
    ctx.beginPath();ctx.moveTo(a-rr,v+61);ctx.quadraticCurveTo(a,v+85,a+rr*.65,v+9);ctx.lineWidth=12;ctx.strokeStyle='#f5d969';ctx.stroke();
    for(let n=0;n<6;n++){let u=a-rr*.6+rr*n*.24,m=v+40+10*sin(n*8+j);circle(u,m,3+7*level(j+n),n%2?'#ec4665':'#fcf4be')}
   }
   shadow('#ffd779',12);star(a,b-171,37+7*k,'#ffba15');shadow(B,0);
   text(F[1],30,32,14,c,600,'left',w*.45);text(F[2],a,b-220,14,c,600,'center',w*.34);
   text(F[0],wide?w*.255:x,wide?y-53:h-95,25,c,660,'center',w*.42);
   label(lyric,wide?w*.255:x,wide?y:h-58,30,wide?w*.43:w*.84,'#245e44');text(artist,wide?w*.255:x,wide?y+42:h-23,15,c);break
  }
  case 'runner':{
   rect(0,0,w,h,'#050216');const floor=y+128;circle(w*.26,y-122,62,gradient(0,y-184,0,y-60,'#ffcd32','#ff186a'));
   for(let a=0;a<24;a++){line(x,floor-35,(a-12)*w*.17+x,h,'#264fc4',3);const b=floor+((a+t*6)%24/24)**2*(h-floor);line(0,b,w,b,'#4580ef',2)}
   for(let j=0;j<40;j++)rect(w-(t*190+j*73)%w,y-110+j*6,level(j)*70,3,j%2?'#de1368':'#174fbc');
   const v=floor-125-k*13,r=sin(t*10);
   function limb(a,b,d,e,l){const n=Math.max(1,Math.ceil(Math.hypot(d-a,e-b)/6));for(let j=0;j<=n;j++)box(Math.round((a+(d-a)*j/n)/6)*6,Math.round((b+(e-b)*j/n)/6)*6,l,l,c)}
   for(const side of [-1,1]){
    const step=side*r;
    limb(x,v,x+step*54+10,v+44,28);limb(x+step*54+10,v+44,x+step*86-21,v+95-Math.max(0,-step)*42,21);
    limb(x+27,v-65,x+34-step*68,v-37,20);limb(x+34-step*68,v-37,x+74-step*75,v-50-24*side*cos(t*10),16)
   }
   limb(x,v,x+39,v-80,45);circle(x+63,v-108,31,c);rect(x+57,v-116,37,9,'#fff69b');
   for(let j=0;j<h;j+=5)rect(0,j,w,2,'#00000060');label(lyric,x,h-55,26,w*.86);break
  }
  case 'ruby':{
   rect(0,0,w,h,'#0f000b');halo(x,y,254,c+'65');spectrumRing(154,c);
   for(let j=0;j<14;j++)circle(x,y,145-j*8,j%2?'#31051d':'#190516');
   if(P[0])cover(x,y,171+20*k,120,P[0]);else{halo(x,y,64+k*31,c);circle(x-7,y-6,6,'#fff0d5')}label(F[0]||lyric,x,h-35,22,w*.76);break
  }
  case 'collage':{
   rect(0,0,w,h,'#f0eee9');dots(7,'#52566a3d');const a=wide?w*.705:x,b=wide?y:y-h*.105;
   box(a,b,332,384,c);ctx.save();ctx.filter='grayscale(1) contrast(1.6)';cover(a,b,294,0);ctx.restore();
   box(a,b,294,294,c+'4a');ctx.save();ctx.beginPath();ctx.rect(a-149,b-149,298,298);ctx.clip();dots(5,c+'97');ctx.restore();
   ctx.save();ctx.translate(a,b);ctx.rotate(.09*sin(t));ctx.strokeStyle=W;ctx.lineWidth=1.6;
   for(let j=0;j<6;j++){ctx.beginPath();ctx.ellipse(0,0,116,10+j*21,j*.41,0,twoPi);ctx.stroke()}ctx.restore();
   const m=wide?w*.256:x,n=wide?y:y+h*.293;
   box(m,n,wide?w*.45:w*.86,153,'#f8f7f2');label(lyric,m,n-22,41,wide?w*.39:w*.75,c);box(m,n+34,wide?w*.35:w*.72,13+13*k,c);
   text(artist,30,25,16,c,760,'left');text(stamp(t),w-30,h-25,15,c,590,'right');break
  }
  case 'island':{
   backdrop(.56,true);const d=385,b=Math.min(y-202,102);box(x,b,d,115,'#050508',35);cover(x-145,b-15,46);
   text(title,x-103,b-21,17,W,700,'left',201);text(artist,x-103,b-1,12,'#cccbd1',460,'left',202);
   bars(x+111,b-13,57,43,c,14);progress(x,b+18,d-65);text('◀◀      ▌▌     ▶▶',x,b+37,11,W);
   stack(x,y+58,w*.77,W,48);break
  }
  case 'heart':{
   rect(0,0,w,h,'#170210');halo(x,y,w*.6,c+'44');
   for(let j=0;j<24;j++)star(j*103%w,(h*2-j*163%h-t*6%h)%h,1+5*level(j),c,4);
   const d=w*.82;shadow(c,10+k*18);box(x,y-43,d,107,c,55);box(x,y-43,d-4,103,'#2d041a',54);shadow(B,0);
   heart(x-d/2+54,y-41,19+6*k,c);label(lyric,x+30,y-43,34,d-134,c);
   for(const dir of [-1,1]){const a=x+dir*d*.245;box(a,y+81,d*.45,72,c,40);box(a,y+81,d*.45-2,70,'#30051e',39);
    text(dir<0?'☆  '+artist:'♫  '+stamp(t),a,y+81,22,W,650,'center',d*.39)}break
  }
  case 'slab':{
   rect(0,0,w,h,k>.87?'#1947c6':'#130f20');ctx.save();ctx.translate(x,y);ctx.rotate(.085*sin(t*2));ctx.transform(1,0,-.15,1,0,0);
   for(let j=9;j>=0;j--)label((i<0&&F[0])||lyric,j*2-10,j*2,128+26*k,w*.78,j===0?c:j%2?'#ff493c':'#ffa438');ctx.restore();
   rect(0,h-18,w*p,18,'#fc3759');text(artist,18,h-38,16,c,600,'left');break
  }
  case 'pier':{
   rect(0,0,w,h,gradient(0,0,0,h,'#181640','#47638d','#f08765'));circle(w*.78,y*.4,43,'#ffdfa6');
   for(let j=0;j<58;j++)rect(j*83%w,j*71%(h*.45),3,3,j%3?W:c);
   const v=y+51;
   for(let j=0;j<10;j++){const a=j*160-(t*24)%160,b=v-83-j%3*23;
    rect(a,b,146,v-b,j%2?'#554675':'#4b4264');path([[a-6,b],[a+75,b-58],[a+150,b]],'#293856');
    for(let l=0;l<3;l++){box(a+24+l*48,b+35,34,41,'#1a1645');box(a+24+l*48,b+35,25,30,level(j+l)>.46?c:'#837cc3');line(a+10+l*48,b+35,a+37+l*48,b+35,B,2)}
   }
   rect(0,v,w,27,'#bf8456');rect(0,v+27,w,h,'#293559');
   for(let j=0;j<68;j++)rect((j*29+12*t)%w,v+38+j*77%(h-v-45),40*level(j)+7,3,'#ffb56e77');
   const b=v-10*Math.abs(sin(t*6));box(x,b-24,30,38,'#e36236');box(x,b-56,38,36,'#ffc288');box(x,b-73,49,15,'#4a2031');box(x+9,b-56,5,8,B);
   for(let j of [-1,1])box(x+j*10,b+2+sin(t*12)*j*6,13,13,B);
   box(x,h-72,w*.87,109,'#321c26',5);box(x,h-72,w*.87-12,97,'#fddeb5',5);
   label(lyric.slice(0,Math.max(1,Math.ceil(age*19))),x,h-69,27,w*.76,'#352238');break
  }
  case 'data':{
   rect(0,0,w,h,c);const items=lyric.includes(' ')?lyric.split(/\s+/):Array.from(lyric);
   const cells=Array.from({length:6},(_,j)=>items.slice(Math.floor(j*items.length/6),Math.floor((j+1)*items.length/6)).join(lyric.includes(' ')?' ':''));
   for(let j=0;j<6;j++){const a=(.25+j%2*.5)*w,b=h*(.28+Math.floor(j/2)*.22),on=j===Math.floor(t*3)%6;
    box(a,b,w*.486,h*.21,W);box(a,b,w*.486-5,h*.21-5,on?'#ffd929':c);label(cells[j]||'·',a,b,33+level(j)*10,w*.41,on?B:W)}
   if(P[0]){box(w-46,46,68,78,W);cover(w-46,40,60,0,P[0])}text(title,24,36,20,W,700,'left',w*.61);text(stamp(t)+' / '+stamp(duration),P[0]?w-93:w-24,36,16,W,500,'right');bars(w*.39,h-59,w*.22,26,W,29);progress(x,h-36,w*.92);break
  }
  case 'aura':{
   rect(0,0,w,h,C[0]||c);for(let j=0;j<6;j++)halo(x+w*.5*sin(j*7+t*.48),y+h*.48*cos(j*4+t*.59),h*(.55+level(j)*.26),[(C[2]||'#7464ed')+'bb',(C[1]||'#0fc9b7')+'be',c+'ef'][j%3]);
   text(F[0]||artist,43,46,23,W,700,'left');linesOf(lyric).forEach((v,j)=>label(v,43,h-133+j*48,39,w*.81,W,'left'));break
  }
 }
}
