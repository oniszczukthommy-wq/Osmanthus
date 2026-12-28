// The poster, live preview and offline renderer share the same time-addressable drawing functions.
export const special = [
  ['lily','代码百合','发光字符汇聚成百合，花瓣随低音舒展。','节拍律动 梦幻','gentle-piano','#fff7b9'],
  ['popdisc','波普黑胶海报','旋转唱片、爆炸贴纸与跳动大字。','歌词视频 封面动效 节拍律动','indie-pop','#ed4426'],
  ['greenmeter','荧光屏均衡器','绿色电平灯随各段频率跳动。','节拍律动 赛博朋克','synth-pop','#57ff87'],
  ['silk','丝绸流光字幕','暖色与蓝色交织，斜体歌词在柔光中浮现。','歌词视频 梦幻','bright-acoustic','#8cbce2'],
  ['terminal','终端界面歌词','频谱、歌词和播放数据在终端上滚动。','歌词视频 节拍律动 赛博朋克','city-pop','#ff8869'],
  ['arcade','像素节奏关卡','音符精灵跳跃过关，每次重拍都会溅出星星。','节拍律动 歌词视频 赛博朋克','synth-pop','#ff566e'],
  ['riso','孔版字','双色印刷的粗体大字随重拍交替移位。','歌词视频 节拍律动','indie-pop','#ff4a18'],
  ['quartet','反拍小分队','四位纸片舞者跟着各自的频段摆动。','节拍律动 歌词视频','bright-acoustic','#fee33a'],
  ['noel','圣诞暖光线稿','雪花、礼物和铃铛在节拍中一笔笔点亮。','节日热点 梦幻','gentle-piano','#ffd996'],
  ['violet','紫罗兰水彩粉笔歌词','粉笔字划过水彩夜空，流星随歌声闪烁。','歌词视频 梦幻','dream-pop','#eed3ff'],
  ['starlight','星光圣诞树','层层星点盘旋上升，重拍点亮树顶。','节日热点 梦幻 节拍律动','gentle-piano','#fadd5b'],
  ['crayon','蜡笔涂鸦歌词','蜡笔划过黑色画纸，彩色涂鸦随旋律跳动。','歌词视频 节拍律动','indie-pop','#ffcf35'],
  ['story','故事 · 封面频谱','封面与朦胧背景相融，细频谱陪伴两行歌词。','歌词视频 封面动效','bright-acoustic','#fff6d3'],
  ['iris','频谱之眼','多层音频光束编织成虹膜，低频推动瞳孔收缩。','节拍律动 梦幻 赛博朋克','dream-pop','#fe7edd'],
  ['dance','日综字幕 Q 版跳舞','跟着副歌摇摆的小小乐团，漫画字幕同步弹出。','歌词视频 节拍律动','indie-pop','#16b9ae'],
  ['triptych','三声部肖像','低、中、高频分别点亮三扇倾斜的封面画幅。','封面动效 节拍律动 赛博朋克','cinematic','#e298fc'],
  ['panel','EVA 终端面板','多屏示波器、电平灯和倒计时同步变化。','歌词视频 节拍律动 赛博朋克','city-pop','#ff4321'],
  ['flutter','低音盘','镭射光盘舒展开粉色蝶翼，跟随低音扇动。','梦幻 封面动效 节拍律动','dream-pop','#f3769c']
];

const {sin,cos,PI,abs,floor,min,max}=Math;
const mono='Consolas, "Courier New", "Microsoft YaHei", monospace';
const serif='Georgia, "STKaiti", KaiTi, "Microsoft YaHei", serif';
const heavy='"Arial Black", "Microsoft YaHei", sans-serif';
const paths=new Map();
let grain;
function noise(i){
  let n=Math.imul(i^0x45df1ac3,0x85ebca6b);
  n=Math.imul(n^(n>>>15),0xc2b2ae35);
  return ((n^(n>>>16))>>>0)/4294967296;
}
// Static fine grain on printed, chalk and pastel designs. The tile never flashes on a seek.
function paper(ctx,w,h,opacity){
  if(!grain){
    grain=document.createElement('canvas');
    grain.width=grain.height=180;
    const paint=grain.getContext('2d');
    const bits=paint.createImageData(180,180);
    for(let i=0;i<bits.data.length;i+=4){
      bits.data[i]=bits.data[i+1]=bits.data[i+2]=noise(i)*255;
      bits.data[i+3]=255;
    }
    paint.putImageData(bits,0,0);
  }
  ctx.save();ctx.globalAlpha=opacity;
  ctx.fillStyle=ctx.createPattern(grain,'repeat');ctx.fillRect(0,0,w,h);
  ctx.restore();
}

export function drawSpecial(opts){
  const {ctx:c,model,w,h,x,y,wide,time:t,level,bass,progress,current,words,age,accent,image,
    template,title,artist,lines,subtitle,duration,rect,circle,text,bars,backdrop,crop,stamp,linesOf,
    twoPi:tau,font,clamp}=opts;
  const {fields:F=[],colors:C=[],photos:P=[],cues=[]}=model.options||{};
  const poster=model.poster, tall=h>w*1.2;
  const size=min(1.7,max(.6,Number(model.lyricScale)||1));
  const pulse=bass*bass,mid=(level(13)+level(18)+level(21))/3,high=(level(32)+level(40)+level(44))/3;
  const pop=Math.exp(-age*8);
  const secondary=subtitle||artist||'';
  const lyric=words||title||'♪';
  function transform(a,b,scale=1,r=0,sy=scale){
    c.save();c.translate(a,b);c.rotate(r);c.scale(scale,sy);
  }
  function gradient(g,colors){
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color));return g;
  }
  function linear(a,b,d,e,...colors){
    return gradient(c.createLinearGradient(a,b,d,e),colors);
  }
  function halo(a,b,r,color,opacity=1){
    c.save();c.globalAlpha*=opacity;
    const g=c.createRadialGradient(a,b,0,a,b,r);
    g.addColorStop(0,color);g.addColorStop(1,/^#[\da-f]{6}$/i.test(color)?color+'00':'transparent');
    rect(a-r,b-r,r*2,r*2,g);
    c.restore();
  }
  function outline(color,weight=1,p){
    c.strokeStyle=color;c.lineWidth=weight;p?c.stroke(p):c.stroke();
  }
  function shape(fill,stroke,weight=1,p){
    if(fill){c.fillStyle=fill;p?c.fill(p):c.fill();}
    if(stroke)outline(stroke,weight,p);
  }
  // Only static path literals go into this cache.
  function icon(d,fill,stroke,weight){
    if(!paths.has(d))paths.set(d,new Path2D(d));
    shape(fill,stroke,weight,paths.get(d));
  }
  function ellipse(a,b,rx,ry,fill,stroke,weight,r=0){
    c.beginPath();c.ellipse(a,b,rx,ry,r,0,tau);shape(fill,stroke,weight);
  }
  function star(a,b,r,n,inner,fill,r0=-PI/2,stroke,thick=1){
    c.beginPath();
    for(let i=0;i<n*2;i++){
      const k=i%2?inner*r:r,angle=i*PI/n+r0;
      c.lineTo(a+k*cos(angle),b+k*sin(angle));
    }
    c.closePath();shape(fill,stroke,thick);
  }
  function burst(a,b,color,n=18){
    c.beginPath();
    for(let i=0;i<n;i++){
      const angle=tau*i/n+.05*sin(t);
      c.moveTo(a,b);c.lineTo(a+1500*cos(angle),b+1500*sin(angle));
      c.lineTo(a+1500*cos(angle+PI/n),b+1500*sin(angle+PI/n));
    }
    shape(color);
  }
  function label(s,a,b,px,fill,border,thick,maxw=w*.86){
    c.font='900 '+px+'px '+heavy;c.textAlign='center';c.textBaseline='middle';
    c.lineJoin='round';c.strokeStyle=border;c.lineWidth=thick;
    c.strokeText(s,a,b,maxw);c.fillStyle=fill;c.fillText(s,a,b,maxw);
  }
  function dust(n,color,speed=12){
    for(let j=0;j<n;j++){
      const d=noise(j+1);
      const a=noise(j)*w+sin(.42*t+j)*10,b=(noise(2*j+7)*h+(d+.18)*speed*t)%h;
      circle(a,b,.4+d*(1.8+high),color);
    }
  }
  function caption(ink='#fff',offset=61){
    text(lyric,x,h-offset,24*size,ink,700,'center',w*.89);
    text(secondary,x,h-offset+34,14,ink,400,'center',w*.78);
  }
  c.lineCap='round';c.lineJoin='round';
  switch(template.id){
    case 'lily':{
      rect(0,0,w,h,linear(0,0,w,h,'#252a1b','#4d5033','#191b10'));
      halo(x,y,380,accent,.21+mid*.12);
      dust(138,'#fffbd4a0');
      const cx=x+9*sin(.62*t),cy=y-18;
      const s=min(1.48,h/524,w/487);
      transform(cx,cy,s);
      // Perspective grid and the fine arch of the stem.
      c.beginPath();
      for(let i=-9;i<=9;i++){
        c.moveTo(i*40,48);c.lineTo(i*200,560);
        if(i>0){const z=46+i*i*5.4;c.moveTo(-600,z);c.lineTo(600,z);}
      }
      outline('#fffab32b',1.25);
      c.beginPath();c.moveTo(-27,380);c.bezierCurveTo(-91,142,33,122,0,0);outline(accent,2.2);
      const leaves=2;
      c.font='bold 7px '+mono;c.textAlign='center';
      for(let k=0;k<6+leaves;k++){
        const leaf=k>=6;
        const angle=leaf?(k===6?-1.12:.92):(k-2.5)*.57+.08*sin(t*.7+k);
        const sway=level(2+k*5);
        transform(leaf?-10:0,leaf?166:0,1,angle);
        const len=(leaf?176:190+31*cos(k*1.9))*(.97+.105*bass);
        const spread=leaf?21:40+sway*10;
        c.fillStyle=leaf?'#e9ec9d':accent;
        c.beginPath();
        for(let j=0;j<390;j++){
          const u=noise(j+111),v=noise(j+801)*2-1;
          const arc=sin(PI*u);
          const a=v*spread*arc+cos(k*7)*u*u*49;
          const b=-u*len+arc*v*v*24+sin(k*3)*u**5*47;
          if(j%19===0)c.fillText('01+*{•}'[j%7],a,b);
          else c.rect(a,b,1.4+2.27*noise(j),2.32);
        }
        c.fill();c.restore();
      }
      for(let k=0;k<8;k++){
        const dx=sin(k*6.9)*55,dy=-67-noise(k)*40;
        c.beginPath();c.moveTo(0,0);c.quadraticCurveTo(dx*.3,dy*.8,dx,dy);outline('#fff',1.4);
        ellipse(dx,dy,3,7,'#ffdc6f',null,0,k);
      }
      halo(0,-17,94+55*pulse,'#fff8ca',.75);c.restore();
      text(F[1],w-25,28,14,'#fffbd2',450,'right',w*.42);text(F[0]||'L I L I U M    /    '+stamp(t),25,28,12,'#fffbd2',400,'left',w*.5,mono);
      rect(0,h-115,w,115,linear(0,h-115,0,h,'#0c0d0000','#101205d9'));
      caption('#fffddd');break;
    }
    case 'popdisc':{
      rect(0,0,w,h,'#f5d24f');
      c.beginPath();
      for(let j=-1;j<23;j++)for(let k=0;k<38;k++){
        const a=w*(.5+.026*j),b=h*(.29+.02*k);
        const r=3.6*(.3+.7*sin((j+k)*.08)**2);
        c.moveTo(a+r,b);c.arc(a,b,r,0,tau);
      }
      shape('#15194f');
      star(w*.699,tall?h*.29:h*.34,w*.415,14,.68,'#3287d4',.08*sin(t*1.3));
      const r=min(339,w*.49,h*.57),cx=tall?x:w*.136,cy=tall?h*.68:h*.585;
      circle(cx,cy,r+8,'#14141b');
      for(let j=0;j<46;j++)circle(cx,cy,r-j*r*.013,j%2?'#282729':'#3e3b3d');
      transform(cx,cy,1,t*.69);
      for(let j=0;j<2;j++){
        c.rotate(PI);c.beginPath();c.moveTo(0,0);c.arc(0,0,r,-.16,.29);shape('#ffedca22');
      }
      circle(0,0,r*.432,'#160f0a');circle(0,0,r*.41,accent);
      ellipse(0,0,r*.31,r*.31,null,'#23150e',2);
      text(title,0,-r*.205,18,'#281817',900,'center',r*.46);
      text(artist,0,r*.195,11,'#231712',600,'center',r*.42);
      circle(0,0,r*.052,'#fff3c5');circle(0,0,r*.046,'#221c1d');c.restore();
      const a=tall?x:w*.666,b=h*(tall?.247:.335);
      const rows=poster?['SPIN THAT','RECORD']:linesOf(lyric);
      const px=min(h*.17,w*(tall?.165:.124))*min(size,1.22);
      transform(a,b,1+.035*bass+.045*pop,-.045);
      rows.forEach((v,j)=>label(v,0,(j-(rows.length-1)/2)*px,px,accent,'#141438',5,tall?w*.92:w*.61));
      c.restore();
      transform(tall?w*.225:w*.445,h*.81,1+.14*pulse,.12*sin(t));
      star(0,0,86,8,.61,'#fffaf1',0,'#121218',4);
      text(F[0]||'ON AIR',0,0,22,'#222',900,'center',104,heavy);c.restore();
      rect(w-188,h-44,168,25,'#121218');
      text(F[1]||secondary,w-104,h-31,14,'#fff7d7',700,'center',152);
      paper(c,w,h,.097);break;
    }
    case 'greenmeter':{
      rect(0,0,w,h,'#021009');halo(x,y,w*.65,'#086134',.35);
      const cols=wide?9:7,n=tall?23:15;
      const left=w*.15,base=h*.824,cw=w*.817/cols,rh=h*.706/n;
      const mint=linear(0,h*.12,0,base,accent,'#aaff9d','#4be786');
      rect(0,0,w,h*.081,'#051d13');
      text('E Q    /    '+title,26,h*.044,17,'#99ffb1',700,'left',w*.64,mono);
      text(stamp(t)+'  ▶',w-24,h*.044,16,accent,600,'right',132,mono);
      for(let j=0;j<cols;j++){
        const a=left+(j+.1)*cw,bin=floor(j*44/cols);
        const count=Math.round(n*(level(bin)*.85+level(bin+1)*.15));
        for(let k=0;k<n;k++){
          const lit=k<count;
          const b=base-rh*(k+1);
          rect(a,b,cw*.7,rh*.665,lit?mint:'#07281a');
          if(lit)rect(a+3,b+2,cw*.7-6,rh*.19,'#ffffff75');
        }
        if(count<n-1)rect(a,base-rh*(count+1.5),cw*.7,rh*.13,accent);
        halo(a+cw*.35,base-rh*count,cw*.9,accent,.26);
      }
      ['+','0','–'].forEach((v,j)=>text(v,w*.075,h*(.202+.26*j),36,accent,700,'center',38,mono));
      text(lyric,x,h*.91,27*size,'#baffbc',700,'center',w*.9,mono);
      for(let j=0;j<h;j+=4)rect(0,j,w,1,'#00000040');
      break;
    }
    case 'silk':{
      rect(0,0,w,h,'#fffee7');
      for(let i=0;i<9;i++){
        const a=w*(.5+.53*sin(t*.35+i*4)),b=h*(.5+.55*cos(t*.45+i*9));
        halo(a,b,h*(.52+high*.085),[accent,'#fbc28c','#fff'][i%3],.72);
      }
      for(let i=0;i<34;i++){
        const f=i*.8+t*.24,d=i*h/32;
        c.beginPath();c.moveTo(-20,d+18*sin(f));c.bezierCurveTo(.26*w,d-110*sin(f),.62*w,d+85*cos(f),w+35,d+16*cos(f));
        outline('#fffffe29',.8);
      }
      rect(0,0,w,h,'#fff8ee57');
      const message=poster?'Soft light, slow song, stay a while':lyric;
      const parts=wide?[message]:linesOf(message);
      transform(x,y,1+.02*mid);
      c.transform(1,0,-.14,1,0,0);
      parts.forEach((v,j)=>{
        const b=(j-(parts.length-1)/2)*64;
        text(v,0,b+14*pop,46*size,'#262120',500,'center',w*.84,serif);
      });
      c.restore();
      text(secondary,x,h*.86,17,'#52483c',400,'center',w*.78,serif);
      text(F[0],x,34,14,'#262120',500,'center',w*.84);
      text(F[1],24,h-24,14,'#52483c',500,'left',w*.65);
      paper(c,w,h,.112);break;
    }
    case 'terminal':{
      const right=w*.7;
      rect(0,0,w,h,C[0]||'#121011');
      rect(13,14,right-25,h-28,'#1a1516',7);
      text('AUDIO.LOG   /   '+title,31,36,14,accent,600,'left',right-66,mono);
      const base=h*.38;
      const coral=linear(0,64,0,base,accent,'#271715');
      c.beginPath();
      for(let i=0;i<96;i++){
        const a=28+(right-56)*i/95;
        const k=floor(47*i/96);
        const b=base-h*.235*(.15+.58*level(k)+.22*noise(i)+.05*sin(i+t*3));
        c.lineTo(a,b);
      }
      outline(accent,2);
      c.lineTo(right-28,base);c.lineTo(28,base);c.closePath();
      c.save();c.globalAlpha=.33;shape(coral);c.restore();
      for(let j=0;j<=4;j++)rect(28,base-j*h*.062,right-56,.7,'#ffa38140');
      const typed=Array.from(lyric);
      const rowCount=tall?5:3;
      const first=current<0?0:current;
      for(let i=0;i<rowCount;i++){
        const b=h*.46+i*h*.23/rowCount;
        const previous=lines[first+i-rowCount+1];
        const active=i===rowCount-1;
        const value=active?typed.slice(0,1+floor(age*28)).join('')+' ▌':previous?.text;
        if(!value)continue;
        text('> '+value,30,b,(active?24*size:15),active?(C[1]||'#fff1da'):accent,active?700:400,'left',right-60,mono);
      }
      text(secondary,31,h*.725,14,accent,500,'left',right-57,mono);
      const equalizer=linear(0,h*.782,0,h*.952,accent,'#5f312c');
      for(let i=0;i<48;i++){
        const height=level(i)*h*.16;
        rect(26+i*(right-48)/48,h*.941-height,(right-48)/52,height,equalizer);
      }
      rect(right,15,1,h-30,'#ff967157');
      if(P[0])crop(c,P[0],w-55,14,36,36,5);text('OUTPUT //',right+13,37,15,accent,600,'left',w*.23,mono);
      const rows=floor((h-74)/22);
      for(let i=0;i<rows;i++){
        const j=(i+floor(t*5))%48;
        text((j+1).toString().padStart(2,'0')+'  '+level(j).toFixed(2),right+14,i*22+67,13,'#ffb19f',400,'left',w*.115,mono);
        rect(w*.844,62+i*22,w*.125*level(j),8,accent);
      }
      for(let j=0;j<h;j+=4)rect(0,j,w,1,'#0f00003a');
      break;
    }
    case 'arcade':{
      const dark='#090d31',floorY=h*.685;
      rect(0,0,w,h,linear(0,0,0,h,'#222b65','#354399','#181a52'));
      for(let j=0;j<42;j++){
        const a=(noise(j)*w+w-(t*23)%w)%w,b=h*.6*noise(j*13);
        star(a,b,2+noise(j)*7*(.55+high),4,.26,'#fff3c6');
      }
      circle(w*.85,h*.225,41,'#ffefac');circle(w*.85+11,h*.225-10,36,'#242f69');
      for(let j=0;j<=13;j++){
        const a=(j-(t*1.4)%1)*w/12;
        rect(a,floorY,w/12+2,h*.21,dark);
        rect(a+2,floorY+4,w/12-3,h*.21-7,j%2?'#877faa':'#9e9aba');
        rect(a+2,floorY+4,w/12-3,7,'#d1cde9');
        rect(a+2,floorY+h*.21-14,w/12-3,9,'#514e74');
      }
      for(let j=0;j<4;j++){
        const k=level(j*10+3),a=w*(j===0?.19:.55+(j-1)*.137);
        const sc=min(1,w/760)*(j===0?1.06:.76);
        transform(a,floorY-46*sc-abs(sin(t*4.25-j*.68))*(18+69*k),sc,(j%2?1:-1)*.085*k);
        icon('M-49 0 Q-67 -21 -38 -30 Q-25 -60 0 -44 Q32 -59 44 -25 Q72 -20 52 7 Q69 40 29 39 Q9 53 -11 39 Q-28 52 -49 31 Q-71 20 -49 0Z',['#fff4d2','#ffffff','#ffcbd3','#bddeff'][j],dark,5);
        for(const side of [-1,1]){
          rect(17*side-3,-11,7,15,dark);ellipse(side*30,9,8,5,'#ff97a3');
        }
        ellipse(0,9,7,3+10*k,accent,dark,3);
        c.restore();
      }
      const a=(t*.34%1)*w;
      star(a,floorY-103-49*sin(t*5),19+13*pulse,5,.52,'#ffdb33',t,dark,3);
      label(poster?'Groovy!':lyric,x,h*.331-13*pulse,56*size,accent,dark,9);
      text('STAGE  0'+(1+floor(progress*5)),22,31,15,'#fff',800,'left',135,mono);
      text(title,x,h*.946,16,'#fff',700,'center',w*.73);
      for(let j=0;j<h;j+=4)rect(0,j,w,.65,'#03002123');
      break;
    }
    case 'riso':{
      const parts=poster?['LOUD','STEREO']:linesOf(lyric);
      const upper=(floor(t*.68)+max(0,current))%2===0;
      for(let j=0;j<2;j++){
        const flip=upper===(j===0),b=j*y;
        rect(0,b,w,y,flip?'#ffb727':'#006032');
        const v=parts[j]||parts[0];
        const px=min(y*.88,w*.44)*min(size,1.1);
        c.save();c.beginPath();c.rect(0,b,w,y);c.clip();
        const a=x+(j?1:-1)*(.021*w*sin(2*t)+w*.23*pop);
        const ink=flip?accent:'#ff74c7';
        c.font='900 '+px+'px '+heavy;
        const stretch=w*.93/max(1,c.measureText(v).width);
        transform(a,b+y*.53,stretch,0,1+.063*bass);
        text(v,3,4,px,'#11111638',900,'center',1e5,heavy);
        text(v,0,0,px,ink,900,'center',1e5,heavy);
        c.restore();c.restore();
      }
      rect(x-110,y-13,220,26,'#f7eace');
      text(secondary||title,x,y,14,'#181717',700,'center',202,mono);
      paper(c,w,h,.127);break;
    }
    case 'quartet':
    case 'dance':{
      const show=template.id==='dance';
      const floorY=h*(show?.78:.825);
      const ink=show?'#162644':'#22131a';
      rect(0,0,w,h,show?'#ffcd38':'#eb863c');
      burst(x,show?y:floorY,show?'#fff4bd':'#ffb870',show?20:13);
      rect(0,floorY,w,h-floorY,show?'#ffdd4e':'#ec8740');
      rect(0,floorY,w,3,ink);
      function dancer(a,b,sc,i,k){
        const bob=sin(t*5.9+i*1.37);
        const hop=max(0,bob)*(18+31*k);
        ellipse(a,b+6,44*sc,7*sc,'#34141442');
        transform(a,b-hop*sc,sc,.059*bob);
        const hair=show?accent:ink,shirt=show?'#f9fafc':accent;
        for(const side of [-1,1]){
          c.beginPath();c.moveTo(9*side,-42);c.lineTo(15*side-12*bob,-21);c.lineTo(23*side,-6);outline(ink,6);
          ellipse(24*side,-5,14,5,shirt,ink,3);
          const hand=-(77+side*bob*(29+26*k));
          c.beginPath();c.moveTo(19*side,-88);c.quadraticCurveTo(side*48,-74,side*54,hand);
          outline(ink,13);outline(shirt,7);
          circle(side*54,hand,9,ink);circle(side*54,hand,6,'#ffe3c0');
        }
        icon('M-16 -98 L16 -98 L40 -35 Q0 -29 -40 -35Z',shirt,ink,3.6);
        icon('M-13 -97 L0 -73 L13 -97','#f94e4a',ink,2);
        if(show)rect(-37,-44,74,6,accent);
        transform(0,-129+4*bob,1,-bob*.17);
        for(const side of [-1,1]){
          ellipse(36*side,-28,20,21,hair,ink,3);
          ellipse(36*side,-29,11,13,'#ffbd2c',ink,3);
        }
        ellipse(0,-4,47,46,hair,ink,4);
        icon('M-39 -9 Q-11 -17 2 -34 Q11 -18 39 -11 Q43 32 0 36 Q-43 33 -39 -9Z','#ffe5c4',ink,3);
        for(const side of [-1,1]){
          if(show)star(16*side,1,8.5,5,.5,ink);else ellipse(16*side,1,3.9,5,ink);
          ellipse(26*side,11,7,4,'#ff9995');
        }
        ellipse(0,16,6,3+8*k,'#ff6358',ink,2.8);
        c.restore();c.restore();
      }
      if(show){
        for(let i=0;i<4;i++){
          const a=w*[.085,.23,.77,.915][i];
          dancer(a,floorY,min(.69,w/1050),i,level(i*10+4));
          star(a,h*(.25+.08*(i%2)),20+12*high,4,.34,'#f9ffff',t*.32,ink,3);
          if(!i||i===3){
            transform(a,h*(tall?.44:.385)+7*sin(3*t+i),min(1,w/815),.09*(i?1:-1));
            rect(-54,-56,108,112,'#fffdf9',6);rect(-43,-46,86,81,'#fd7f26',5);
            if(P[0])crop(c,P[0],-43,-46,86,81,5);else{ellipse(0,-12,17,26,'#fff');rect(-3,11,6,19,'#fff')}
            for(let j=0;j<6;j++)rect(14+j*4,39,2,5,ink);
            c.restore();
          }
        }
        dancer(x,floorY,min(1.83,w/356),1,bass);
        rect(w*.65,26,w*.31,43,'#fff');text(F[1]||'ON STAGE!',w*.805,48,19,ink,900,'center',w*.28,heavy);
        const cue=cues.findLast(v=>v.at<=t);
        const note=t<3?F[2]:progress>.55?F[3]:F[0];
        if(note)label(note,x,88,26,'#fff8cb',ink,5,w*.6);
        label(poster?'歌声再响一点！':(cue?.text||(!lines.length&&F[4])||lyric),x,h*.888,40*size,'#fff8cb',ink,8);
      }else{
        for(let j=0;j<4;j++){
          const k=[bass,mid,level(27),high][j],a=w*(.125+.25*j);
          dancer(a,floorY,min(1.16,w/594),j,k);
          rect(a-33,floorY+19,66,22,'#fffaf3',11);
          text(['LOW','MID','HIGH','AIR'][j],a,floorY+30,14,ink,800,'center',56,mono);
        }
        label(poster?'BOUNCE!':lyric,x,h*.251-14*pulse,69*size,accent,ink,10);
      }
      text(show&&F[0]||secondary,x,h*.966,14,ink,700,'center',w*.77);
      paper(c,w,h,.048);break;
    }
    case 'noel':{
      rect(0,0,w,h,linear(0,h,w,0,'#0b1c1e','#113b2c','#0b2624'));
      dust(111,'#faffd785',20);
      const s=min(w/770,h/608);
      transform(x,y+8,s);
      const drawings=[
        'M-345 8 H-114 V161 H-345 Z M-358 -16 H-105 V9 H-358Z M-246 -17 V160 M-218 160 V-17 M-231 -16 C-342 -37 -267 -126 -231 -16 C-162 -111 -118 -35 -231 -16',
        'M-90 -90 A90 90 0 1 1 90 -90 A90 90 0 1 1 -90 -90 M0 -160 L-36 -112 H-18 L-50 -71 H-24 L-62 -27 H62 L24 -71 H50 L18 -112 H36Z M-66 -12 L-89 18 H89 L66 -12Z M-66 18 V158 H66 V18 M-67 43 H65 M-67 133 H65 M-26 110 L0 68 L26 110Z',
        'M302 -29 L247 -142 C217 -198 126 -152 162 -94 L195 -111 C181 -138 207 -150 218 -126 L272 -14Z M241 -87 L275 -85 M224 -117 L258 -114 M197 -149 L223 -165 M175 -134 L154 -144',
        'M132 99 Q172 65 164 20 C154 -49 261 -49 255 20 Q247 62 295 99 Z M120 98 H307 V121 H120Z M186 121 Q210 181 239 121 M187 -26 Q209 -76 230 -26'
      ];
      for(let j=0;j<drawings.length;j++){
        const k=level(j*10+3);
        const a=[-234,0,225,211][j],b=[25,-80,-119,47][j];
        halo(a,b,109+k*46,['#f85837','#ffd480','#ff801c','#ffce78'][j],.24+k*.4);
        icon(drawings[j],null,'#ffffff5a',1.7);
        c.setLineDash([170+127*k,95]);c.lineDashOffset=-t*52-j*63;
        icon(drawings[j],null,accent,2.4);c.setLineDash([]);
      }
      star(0,-165,13+9*bass,5,.48,'#fff7cb');
      c.restore();
      text('W I N T E R     /     C A R O L',x,33,12,accent,700);
      caption('#fff4d6');break;
    }
    case 'violet':{
      rect(0,0,w,h,linear(0,h,w,0,'#5e2074','#8b49aa','#551d76'));
      for(let i=0;i<86;i++){
        const a=noise(i+1)*w,b=noise(3*i)*h;
        ellipse(a,b,w*(.1+noise(i+3)*.18),13+noise(i)*40,i%2?'#ffcfff0a':'#2003430d',null,0,-.71+.077*sin(t+i));
      }
      for(let i=0;i<6;i++){
        const u=(t*(.09+i*.005)+noise(i))%1,a=u*(w+220)-95,b=noise(i+20)*h+97-u*330;
        halo(a,b,24+21*mid,'#fffefa',.68);
        star(a,b,10+mid*11,4,.21,'#fff5ff',t*.55);
        c.beginPath();c.moveTo(a-100,b+36);c.lineTo(a,b);outline(linear(a-100,b+35,a,b,'#fff0','#ffff'),3);
      }
      const parts=poster?['Write your song','across the sky']:linesOf(lyric);
      transform(x,y,1+.025*mid,-.059);
      c.transform(1,0,-.17,1,0,0);
      const px=min(88*size,w*.155);
      parts.forEach((value,j)=>{
        const b=(j-(parts.length-1)/2)*px*1.12+pop*12;
        for(let k=0;k<3;k++)text(value,2-k,b+(k===1?1:0),px,k===2?accent:'#eed9ff99',800,'center',w*.82,'"Segoe Print", KaiTi, "Microsoft YaHei", cursive');
      });
      c.restore();text(secondary,x,h*.887,19,accent,500,'center',w*.72,serif);
      paper(c,w,h,.162);break;
    }
    case 'starlight':{
      rect(0,0,w,h,'#0b110e');
      halo(x,y,h*.64,'#354b14',.66);dust(95,'#fffadf90',17);
      const top=h*.182,height=min(h*.62,w*.858),r=height*.41;
      const treeY=y-height*.5-5;
      halo(x,treeY+height,r*1.33,'#b2b14c',.19);
      ellipse(x,treeY+height+6,r*1.14,16,'#b3d94614');
      for(let i=0;i<3;i++){
        c.beginPath();
        for(let j=0;j<=240;j++){
          const v=j/240,a=v*13*PI+t*.71+i*.9;
          const radius=v*r*(.98+level(floor(v*41))*.05);
          c.lineTo(x+sin(a)*radius,treeY+v*height+cos(a)*v*14);
        }
        outline(i?'#c8f74951':accent,i?1.2:1.8);
      }
      for(let j=0;j<1140;j++){
        const u=noise(j),a=u*13*PI+t*.71+noise(j+291)*2.7;
        const amount=level(floor(u*46));
        const rad=r*u*(.73+noise(j*5)*.31+amount*.064);
        const px=x+sin(a)*rad,py=treeY+height*u+cos(a)*u*14+noise(j*7)*6;
        const dim=.8+noise(j+11)*amount*2.2;
        rect(px,py,dim,dim,j%3?'#c3fc6eaa':accent);
        if(j%29===0)star(px,py,3+amount*5,4,.19,'#fff7aa',t*.21);
      }
      const sy=max(top*.64,treeY-10);
      halo(x,sy,83+46*bass,accent,.55);
      ellipse(x,sy,46+10*bass,46+10*bass,null,'#fff7bf69',1);
      star(x,sy,30+12*pulse,5,.41,accent,-PI/2,'#fff4aa',2);
      caption('#fff6b2');break;
    }
    case 'crayon':{
      rect(0,0,w,h,'#090a0d');
      const colors=[accent,'#64bdec','#ff6a41','#ab7bff','#aada53'];
      // Short, broken wax strokes surround the central handwritten couplet.
      for(let i=0;i<12;i++){
        const right=i%2,a=w*(right?.97:.03),b=(floor(i/2)+.46)*h/6;
        const e=level(3*i);
        transform(a,b,.74+e*.39,i*3.19+.14*sin(2*t+i));
        const ink=colors[i%5];
        if(i%3){
          c.beginPath();
          for(let k=0;k<39;k++){
            const u=k/39;
            c.lineTo((u-.5)*145,(-1)**k*(18+noise(i+k)*21)*sin(u*PI)+15*sin(u*6));
          }
          outline(ink,4);
        }else star(0,0,56,5,.53,null,PI/2,ink,7);
        c.restore();
      }
      const rows=poster?['Color outside','the melody','tonight']:linesOf(lyric);
      const fs=min(69*size,w*.117);
      rows.forEach((v,j)=>{
        const b=y+(j-(rows.length-1)/2)*fs*1.26;
        transform(x,b+3*sin(1.23*t+j),1+.048*mid,.023*sin(t+j));
        const ink=colors[j%colors.length],face='"Segoe Print",KaiTi, "Microsoft YaHei", cursive';
        text(v,-2,2,fs,ink,900,'center',w*.67,face);
        text(v,1,-1,fs,ink,800,'center',w*.67,face);
        c.restore();
      });
      text(secondary,x,h*.89,15,'#f1efd9',700,'center',w*.61,serif);
      paper(c,w,h,.161);break;
    }
    case 'story':{
      backdrop(.17,true);
      rect(0,0,w,h,linear(0,0,0,h,'#0b101000','#0c0c1652','#030202c5'));
      const sq=wide?h*.585:min(w*.53,h*.48);
      const a=wide?w-sq-48:x-sq/2,b=wide?55:h*.135;
      c.save();c.shadowBlur=26;c.shadowColor='#080d1c7d';crop(c,image,a,b,sq,sq,11);c.restore();
      const tx=wide?46:x,tw=wide?a-67:w*.88,bline=wide?y-67:b+sq+h*.096;
      if(wide){
        text(title,tx,84,28,'#fff',700,'left',tw);
        text(artist,tx,118,17,'#fffa',400,'left',tw);
      }
      bars(wide?tx:x-tw/2,bline,tw,87,accent,88);
      const rowY=wide?h*.774:h*.819;
      const future=lines[current+1]?.text;
      text(lyric,tx,rowY,32*size,'#fff',700,wide?'left':'center',wide?w*.82:tw);
      text(subtitle||future||artist,tx,rowY+49,24,'#fffb',500,wide?'left':'center',wide?w*.73:tw);
      text(F[0],w-36,h-44,13,'#ffffffc4',700,'right',w*.31);rect(35,h-23,w-70,1,'#ffffff52');
      rect(35,h-24,(w-70)*progress,3,accent);break;
    }
    case 'iris':{
      rect(0,0,w,h,'#0d030f');
      const cy=y-17,r=84-17*bass,outer=158+18*mid;
      halo(x,cy,outer*1.69,accent,.49);
      transform(x,cy,1,t*.086);
      for(let j=0;j<103;j++){
        const a=tau*j/103,k=level(j%47),d=outer+36*k;
        const end=d+130+noise(j)*310;
        c.beginPath();
        c.moveTo(cos(a)*d,sin(a)*d);
        c.bezierCurveTo(cos(a-.34)*end*.64,sin(a-.34)*end*.64,cos(a+.45)*end*.87,sin(a+.45)*end*.87,cos(a)*end,sin(a)*end);
        outline(j%6===0?accent:'#ffa7bb6b',.45+noise(j)*1.45);
        circle(cos(a)*end,sin(a)*end,1.8,accent);
      }
      const g=gradient(c.createRadialGradient(0,0,r,0,0,outer+48),['#ffffe7','#ffb574',accent,'#9b38f0','#36022900']);
      circle(0,0,outer+49,g);
      for(let j=0;j<3;j++){
        c.beginPath();
        for(let k=0;k<230;k++){
          const a=tau*(k+j/3)/230,d=outer+level(floor(23*(1+cos(a*2))))*42-54*noise(k+j*512);
          c.moveTo(cos(a)*(r-1),sin(a)*(r-1));c.lineTo(cos(a+.025)*d,sin(a+.025)*d);
        }
        outline(['#fff7d487','#fbffff8c','#e6379d78'][j],1.36);
      }
      circle(0,0,r+3,'#fffbd9');circle(0,0,r,'#1d0c14');
      c.restore();
      text(lyric,x,cy,16*size,'#fff8df',700,'center',r*1.65);
      text(secondary,x,h-31,16,'#fffde7',600);
      break;
    }
    case 'triptych':{
      rect(0,0,w,h,'#090a13');
      const energies=[bass,mid,high];
      const layers=['#92e6f5','#f796c4','#c4f38c'];
      const labels=['01 LOW','02 MID','03 HIGH'];
      const inRows=tall,d=(inRows?h:w)/3,tilt=d*.097;
      for(let j=0;j<3;j++){
        const art=model.portraits?.[j]||image;
        const hue=model.hues?.[j]||layers[j],k=energies[j],pos=d*j;
        const a=inRows?0:pos,b=inRows?pos:0,pw=inRows?w:d,ph=inRows?d:h;
        c.save();
        c.beginPath();
        if(inRows){
          c.moveTo(0,b+(j?tilt:-tilt));c.lineTo(w,b-tilt);c.lineTo(w,b+ph+(j===2?tilt:-tilt)-5);c.lineTo(0,b+ph+tilt-5);
        }else{
          c.moveTo(a+(j?tilt:-tilt),0);c.lineTo(a+pw+tilt-5,0);c.lineTo(a+pw+(j===2?tilt:-tilt)-5,h);c.lineTo(a-tilt,h);
        }
        c.closePath();c.clip();
        const padding=tilt+5+24*k;
        crop(c,art,a-padding,b-padding,pw+padding*2,ph+padding*2);
        c.globalCompositeOperation='multiply';
        rect(0,0,w,h,hue);
        c.globalCompositeOperation='source-over';
        rect(0,0,w,h,'rgba(8,7,22,'+(.64-.61*k)+')');
        rect(0,0,w,h,linear(0,b,0,b+ph,'#0805184d','#08051800','#080518ce'));
        const tx=a+pw*.5,ty=b+(inRows?ph*.175:38);
        text(model.labels?.[j]||labels[j],tx,ty,15,hue,800,'center',pw*.72,mono);
        const sw=pw*.61;
        bars(tx-sw/2,b+ph-(inRows?ph*.171:37),sw,inRows?33:41,hue,38);
        c.restore();
      }
      const rowY=inRows?y-(subtitle?18:0):h*.75;
      label(lyric,x,rowY,33*size,'#fff','#100b1f',7);
      if(subtitle)text(subtitle,x,rowY+47,17,'white',700);break;
    }
    case 'panel':{
      rect(0,0,w,h,'#170807');
      const pad=16;
      const cols=wide?4:3,rows=tall?5:4;
      const cw=(w-2*pad)/cols,ch=(h-2*pad)/rows;
      const palette=[accent,'#ff9d22','#50c9ef','#88cc8c'];
      for(let j=0;j<2;j++)for(let a=-28;a<w;a+=26){
        transform(a,j?h-13:0,1,-.69);
        rect(0,0,11,20,'#ffc138');c.restore();
      }
      for(let i=0;i<cols*rows;i++){
        const col=i%cols,row=floor(i/cols),a=pad+col*cw,b=pad+row*ch;
        const color=palette[(i*7+floor(i/cols))%4];
        const k=level(i*3);
        rect(a,b,cw-3,ch-3,'#390907',5);
        rect(a+2,b+2,cw-7,ch-7,linear(a,b,a+cw,b+ch,'#621307','#250504'),4);
        text('OSC // '+(i+1).toString().padStart(2,'0'),a+10,b+14,10,color,700,'left',cw*.45,mono);
        circle(a+cw-17,b+13,3,k>.5?color:'#54312c');
        const cx=a+cw*.5,cy=b+ch*.554;
        if(i%5===0){
          const value=i===0?stamp(max(0,duration-t)):stamp(t);
          text(value,cx,cy,cw*.245,color,600,'center',cw*.78,mono);
        }else if(i%5===1||i%5===4){
          for(let k=0;k<6;k++)rect(a+cw*.085,b+ch*(.258+k*.113),cw*.83,.8,'#ffb64546');
          c.beginPath();
          for(let j=0;j<=100;j++){
            const theta=j*.18+t*6+i;
            c.lineTo(a+cw*(.08+j*.0083),cy+ch*.26*sin(theta)*(.17+k*.84));
          }
          outline(color,2);
        }else if(i%5===2){
          for(let j=0;j<17;j++){
            const amp=level(i+j)*ch*.56;
            rect(a+cw*(.065+j*.05),b+ch*.85-amp,cw*.037,amp,color);
          }
        }else{
          for(let j=0;j<24;j++){
            const on=level(i+j)>.44;
            circle(a+cw*(.11+(j%8)*.111),cy+(floor(j/8)-1)*ch*.167,min(ch*.059,cw*.042),on?color:'#1b0908');
          }
        }
      }
      halo(w*.51,y,126,accent,.16+mid*.38);
      rect(w*.18,y-26,w*.64,52,'#290405f2',3);
      text(lyric,x,y,23*size,'#fff6cc',800,'center',w*.58,mono);
      for(let j=0;j<h;j+=3)rect(0,j,w,.75,'#09040547');
      break;
    }
    case 'flutter':{
      rect(0,0,w,h,linear(0,0,w,h,'#eed6d1','#fffaf2','#c995a1'));
      const s=min(1.24,w/563,h/516);
      transform(x,y-22,s);
      for(const d of [-1,1]){
        transform(0,0,d*(.82+.22*mid),d*.026*sin(t*3),1);
        const pink=linear(41,24,223,-98,'#872b4f',accent,'#ffcacc');
        const wing='M45 16 Q40 -117 238 -164 Q285 -166 229 -90 Q241 -52 178 -30 Q194 -6 149 14 Q183 43 157 60 Q173 119 113 100 Q106 156 49 85Z';
        icon(wing,pink,'#8c4261',2.4);
        for(let j=0;j<6;j++){
          const a=j*.19-.64,b=132+noise(j)*116;
          c.beginPath();c.moveTo(59,6);
          c.quadraticCurveTo(b*.54,-6-37*sin(a),b*cos(a),b*sin(a));outline('#9f305f',2.3);
          ellipse(b*cos(a)*.85,b*sin(a)*.93,11,3,'#fff0e2',null,0,a);
        }
        for(let j=0;j<8;j++){
          const px=55+13*j,py=72+17*sin(j*.8);
          ellipse(px,py,13,20,'#ffadab','#a34966',1.2,-.5);
          ellipse(px,py,3,8,'#fff4de',null,0,-.5);
        }
        c.restore();
      }
      transform(0,0,1+.085*pulse,t*.58);
      circle(0,0,135,'#745867');
      for(let j=0;j<96;j++){
        c.beginPath();c.moveTo(0,0);c.arc(0,0,133,j*tau/96,(j+1.1)*tau/96);
        shape('hsl('+floor(180+154*sin(j*.138))+',64%,'+(76+15*cos(j*.27))+'%)');
      }
      for(let i=0;i<10;i++)ellipse(0,0,85+4*i,85+4*i,null,'#60485729',.84);
      circle(0,0,82,'#953958');crop(c,image,-76,-76,152,152,76);
      circle(0,0,21,'#fff4e2');circle(0,0,12,'#9a4763');
      c.restore();
      for(let j=0;j<8;j++)star(sin(j*3.18+1.2)*214,cos(j*2.41+t*.4)*172,4+14*level(j*5),4,.2,'#fffef7');
      c.restore();
      text(lyric,26,h-51,36*size,'#6c2d4c',700,'left',w*.66,serif);
      text(secondary,27,h-21,14,'#823f61',500,'left',w*.64);
      bars(w*.79,h-44,w*.158,43,'#6c2d4c',25);paper(c,w,h,.06);break;
    }
  }
}
