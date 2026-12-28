// Scene coordinates follow the absolute audio clock. No wall-clock state or random frames.
const fragment = `#version 300 es
precision highp float;
out vec4 pixel;
uniform vec2 res;
uniform float tm, u, kick, energy, lens, scene;
uniform float steady;
const float pi = 3.14159265;
float sat(float v){return clamp(v,0.,1.);}
float hash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 b=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(b),hash(b+vec2(1,0)),f.x),mix(hash(b+vec2(0,1)),hash(b+1.),f.x),f.y);
}
mat2 rot(float a){return mat2(cos(a),-sin(a),sin(a),cos(a));}
float fbm(vec2 p){
  float n=0.,a=.53;
  for(int i=0;i<5;i++){
    n+=noise(p)*a;
    p=mat2(1.68,-1.24,1.24,1.68)*p+17.3;
    a*=.49;
  }
  return n;
}
float ridge(vec2 p){
  float n=0.,a=.42;
  for(int i=0;i<7;i++){
    n+=abs(2.*noise(p)-1.)*a;
    p=mat2(1.72,-1.07,1.07,1.72)*p+7.1;
    a*=.53;
  }
  return n;
}
float stars(vec2 p){
  vec2 v=p*105.,cell=floor(v);
  float n=hash(cell);
  vec2 o=fract(v)-.18-.64*vec2(hash(cell+28.),hash(cell+77.));
  return (1.-smoothstep(.012,.19,length(o)))*step(.945,n)*(.55+.4*sin(n*500.+tm));
}
vec3 horizon(vec3 d,float move,float yaw){
  bool cool=scene>.5;
  float edge=d.y;
  vec2 p=d.xy/max(d.z,.25);
  vec3 hi=cool?vec3(.014,.029,.088):vec3(.073,.071,.139);
  vec3 mid=cool?vec3(.149,.273,.54):vec3(.67,.33,.37);
  vec3 lo=cool?vec3(.71,.85,1.):vec3(1.22,.72,.38);
  vec3 light=cool?vec3(.52,.83,1.25):vec3(1.22,.56,.23);
  vec3 c=mix(hi,mid,exp(-max(edge-.16,0.)*6.));
  c=mix(c,lo,exp(-edge*7.5));
  float warp=fbm(p*vec2(2.,4.)+tm*.012);
  float cloud=fbm(p*vec2(4.,13.)+warp+vec2(tm*.021,2.));
  c+=smoothstep(.39,.81,cloud)*mix(vec3(.28,.12,.16),light,.5)*.56;
  c+=stars(p)*smoothstep(.08,.46,edge);
  vec2 orbp=vec2(p.x,p.y-.212);
  if(cool){
    // Lit sphere with loose belts and a translucent inclined ring plane.
    vec2 q=(orbp+vec2(.014,-.024))/.178;
    float radius=length(q);
    vec2 r=rot(.31)*q;
    float rings=length(r*vec2(.5,3.6));
    float dust=(smoothstep(.65,.7,rings)-smoothstep(1.06,1.1,rings))
             *(.08+.28*noise(vec2(rings*90.,1.7))+.2*sin(49.*rings));
    c+=light*(.24*exp(-4.*abs(radius-1.))+.22*exp(-radius));
    float z=sqrt(max(0.,1.-dot(q,q)));
    vec3 normal=vec3(q,z);
    float lighting=smoothstep(-.08,.31,dot(normal,normalize(vec3(-.84,.64,-.48))));
    float belts=fbm(vec2(q.x+tm*.018,r.y*13.)+warp*.7);
    vec3 planet=vec3(.056,.096,.21)*(1.+belts*.3)
      +lighting*mix(vec3(.46,.49,.88),vec3(.94,.89,1.),belts)
      +light*pow(1.-z,3.)*(.18+lighting*.8);
    c=mix(c,planet,1.-smoothstep(.993,1.,radius));
    if(radius>1.||r.y<0.) c+=vec3(.81,.85,1.)*dust;
  }else{
    // Perspective projection of a rotating luminous circular sculpture over the water.
    vec2 q=rot(.15*sin(.26*tm)+.1)*orbp;
    float spin=.75*sin(.42*tm+yaw);
    q.x/=cos(spin);
    float radius=length(q);
    float angle=atan(q.y,q.x);
    float dist=abs(radius-.152);
    float fire=.65+.28*cos(angle*3.+tm)+.23*noise(vec2(angle*46.+tm,tm*.4));
    c+=light*(exp(-radius*5.)*.48+.21*exp(-dist*18.)+fire*exp(-dist*102.)*.72);
    c+=vec3(1.,.96,.73)*(1.-smoothstep(.001,.0038,dist))*1.6;
    c+=light*(1.-smoothstep(0.,.0013,abs(radius-.159)))*fire;
    c+=vec3(1.1,.65,.4)*exp(-length(p-vec2(.0,.038))*8.);
  }
  // Layered ridgelines have different motion parallax, erosion and snow light.
  for(int i=0;i<5;i++){
    float k=float(i);
    float x=p.x+move*(.019+.013*k*k);
    float slope=pow(sat(abs(x)*1.48),.94);
    float ht=.101-.021*k+(.07+.094*k)*slope;
    vec2 coord=vec2(x*4.1+k*7.1,43.+k*11.);
    float rock=ridge(coord);
    float top=ht+(.11+.085*slope)*(rock-.42);
    float depth=top-p.y;
    if(depth>0.){
      float snow=ridge(coord*2.4+vec2(depth*3.1,depth*4.1));
      float fac=smoothstep(.15,.63,snow+.6*depth);
      vec3 base=mix(lo*vec3(.67,.72,.84),hi*.37,.29+.177*k);
      vec3 col=base*(.77+.33*fac)+light*(.38+.15*k)*max(rock-snow-.07,0.)*exp(-20.*depth);
      col+=light*.13*exp(-edge*32.)*(1.-k/5.);
      c=mix(c,col,smoothstep(0.,.0016,depth));
    }
  }
  return c;
}
float waves(vec2 p){
  float swell=noise(p*vec2(1.6,5.)+vec2(.33,-.47)*tm);
  return swell*.12+fbm(p*vec2(7.,38.)+swell*2.+vec2(-.38,.55)*tm);
}
vec3 lake(vec2 uv){
  float push=smoothstep(-.1,1.1,u);
  float id=mod(lens,6.);
  float side=id==1.?1.:id==2.?-1.:id==4.?-1.:0.;
  float travel=(push-.5);
  float zoom=id==3.?1.57-.24*push:id==5.?1.03-.24*push:id==4.?1.38:.85+.2*push;
  float aspect=res.x/res.y;
  float fov=1.03/zoom*(1.-kick*.008);
  if(aspect<1.)fov*=mix(1.,1.46,sat((1.-aspect)*2.2));
  vec2 frame=uv*fov;
  float yaw=side*(.14-.115*push)*min(1.,aspect);
  vec3 d=normalize(vec3(frame.x,frame.y+(id==3.?.19:id==4.?.065:.098)+.014*travel,1.));
  d.xz=rot(yaw)*d.xz;
  float slide=sin(tm*.29)*.15+side*.57*travel;
  if(d.y>0.) return horizon(d,slide,yaw);
  float dist=.065/max(.004,-d.y);
  vec2 pos=d.xz*dist+vec2(slide*.28,tm*.044);
  float h=waves(pos);
  float a=waves(pos+vec2(.004,0.))-h, b=waves(pos+vec2(0.,.002))-h;
  vec3 n=normalize(vec3(-a,1.,-b*.63));
  vec3 refl=reflect(d,n);
  refl.y=max(.001,abs(refl.y));
  vec3 c=horizon(refl,slide,yaw);
  float fres=.31+.58*pow(1.+d.y,3.);
  c=mix(vec3(.023,.049,.092),c,fres);
  c+=vec3(.46,.56,.67)*max(0.,h-.56)*.4;
  return c;
}
vec3 transit(vec2 uv){
  // Luminous gates in a 3-D passage. Each camera ray intersects a sequence of planes.
  float t=tm*1.46;
  float id=mod(lens,6.);
  float sway=steady > .5 ? .25 : 1.;
  vec3 d=normalize(vec3(rot(.28*sway*sin(tm*.53)+id*.64)*uv,.68+u*.18));
  d.xz=rot(.18*sway*sin(tm*.46+id))*d.xz;
  vec3 c=vec3(.009,.012,.026);
  for(int i=0;i<30;i++){
    float z=float(i)+1.-fract(t);
    float ring=floor(t)+float(i);
    vec2 xy=d.xy/d.z*z;
    xy-=vec2(1.08*sin(ring*.18)-sin(t*.18),1.21*cos(ring*.132)-cos(t*.132));
    xy=rot(.127*ring+tm*(steady > .5 ? .12 : .4))*xy;
    float angle=atan(xy.y,xy.x);
    float len=length(xy);
    float radius=1.5+.23*cos(ring*.42+tm)+.075*energy;
    float dis=abs(len-radius);
    vec3 col=mix(vec3(.17,.36,1.),vec3(1.,.08,.24),smoothstep(-.4,.49,sin(angle*2.+ring*.39)));
    float occ=exp(-z*.08)*smoothstep(0.,1.,z);
    float segment=smoothstep(-.85,-.68,cos(5.*angle+.18*ring));
    c+=col*occ*(.13*exp(-dis*4.)+(1.6+kick*.29)*exp(-dis*57.)*segment);
    c+=vec3(.78,.94,1.)*occ*exp(-dis*154.)*segment;
    c+=col*occ*.45*exp(-abs(len-radius*1.3)*22.)*pow(max(0.,cos(angle*12.)),12.);
  }
  return c+.43*vec3(.19,.4,.97)*exp(-length(uv)*6.);
}
// Four moving depth planes seen from a train through rain on the glass.
vec3 towers(vec2 p,float layer,vec3 sky){
  float width=.051+.034*layer;
  vec2 q=p/width;
  q.x+=tm*(.21+.33*layer)+13.*layer+lens*11.;
  float cell=floor(q.x),x=fract(q.x);
  float seed=hash(vec2(cell,layer*24.+20.));
  float peak=.056+(.45-.07*layer)*pow(seed,1.7);
  if(p.y>peak||x<.025||x>.966)return sky;
  vec3 bg=mix(vec3(.14,.21,.32),vec3(.012,.02,.049),layer*.31+.14);
  float side=step(.76,x);
  vec2 win=q*vec2(8.,11.);
  vec2 level=floor(win);
  float lamp=hash(level+seed*3.);
  float band=hash(vec2(level.y,seed));
  vec2 a=abs(fract(win)-.5);
  float pane=(1.-smoothstep(.21,.39,a.x))*(1.-smoothstep(.22,.39,a.y));
  vec3 bulb=mix(vec3(1.,.55,.25),vec3(.53,.81,1.),step(.41,hash(vec2(cell,band))));
  float on=smoothstep(.42,.72,lamp)*smoothstep(.2,.55,band);
  vec3 building=(bg+bulb*on*(.065+pane*.73))*(1.-side*.5);
  float roof=abs(p.y-peak+.006);
  if(seed>.55)building+=vec3(.94,.25,.2)*exp(-roof*400.)*sat(1.1-2.*abs(x-.42));
  return building+vec3(.23,.09,.12)*exp(-p.y*17.);
}
vec3 lights(vec2 p,float row){
  float speed=row>.5?-.41:.29;
  vec2 q=vec2((p.x+tm*speed)*6.,p.y);
  float cell=floor(q.x),offset=hash(vec2(cell,row));
  vec2 d=vec2((fract(q.x)-.5)/6.,q.y-.034-.04*row-.015*offset);
  vec3 col=offset<.4?vec3(.34,.72,1.):offset<.65?vec3(1.,.12,.21):vec3(1.,.68,.31);
  float size=.007+.009*offset;
  float r=length(d)/size;
  return col*(exp(-r*.64)*.89+.56*(1.-smoothstep(.86,1.13,r))+.32*exp(-abs(r-.97)*7.));
}
vec2 droplet(vec2 uv,float scale,out float highlight){
  vec2 q=uv*vec2(scale,scale*.32);
  float lane=floor(q.x);
  q.y+=tm*(.48+hash(vec2(lane,scale))*.94)+lane*21.;
  vec2 cell=floor(q);
  float seed=hash(cell);
  vec2 p=fract(q)-.5;
  p.x-=(seed-.5)*.75+.063*sin(9.*q.y+seed*36.);
  p.y=(p.y+.17*sin(6.28*q.y+seed*36.))*2.75;
  float r=length(p);
  float s=.04+.12*seed,drop=1.-smoothstep(.72*s,s,r);
  float tail=(1.-smoothstep(.007,.054,abs(p.x)))*smoothstep(0.,.12,p.y)*(1.-smoothstep(.12,1.25,p.y));
  highlight=drop*(.057+.31*pow(sat(-p.y/s),2.))+.07*tail;
  return p*(drop*.34+tail*.15);
}
vec3 rain(vec2 uv){
  float a,b;
  vec2 offset=droplet(uv,10.,a)+droplet(uv,22.,b);
  vec2 p=uv*(1.18-.08*u-.115*mod(lens,4.))+vec2(.0,.122+.075*sin(lens));
  p+=offset;
  float level=p.y;
  if(level<0.){
    float ripple=fbm(p*vec2(11.,139.)+vec2(tm*1.41,tm*.81));
    p.y=-level*(.53+.74*ripple);p.x+=(ripple-.5)*.092;
  }
  vec3 sky=mix(vec3(.4,.39,.6),vec3(.032,.036,.115),smoothstep(.02,.64,p.y));
  sky+=vec3(.17,.07,.09)*fbm(p*vec2(4.,13.)+tm*.1);
  for(int i=0;i<4;i++)sky=towers(p,float(i),sky);
  sky+=lights(p,0.)+lights(p,1.);
  if(level<0.)sky*=.64*exp(3.*level);
  vec2 drizzle=vec2(uv.x+.084*uv.y,uv.y)*vec2(123.,6.);
  drizzle.y+=tm*4.3;
  float streak=pow(sat(1.-abs(fract(drizzle.x)-.5)*3.),3.)*pow(hash(floor(drizzle)),12.);
  return sky+(a+b)*vec3(.71,.82,.96)+streak*.18*sin(pi*fract(drizzle.y));
}
void main(){
  vec2 uv=(gl_FragCoord.xy-.5*res)/res.y;
  vec3 c=scene>2.5?rain(uv):scene>1.5?transit(uv):lake(uv);
  vec2 vignette=(gl_FragCoord.xy/res-.5)*vec2(.88,1.);
  c*=1.04-.58*dot(vignette,vignette);
  c*=.96+.074*energy+.038*kick;
  c=pow(max(c,vec3(0.)),vec3(.94));
  c+=(hash(gl_FragCoord.xy+floor(tm*24.))-.5)*.042;
  pixel=vec4(c,1.);
}`;

export function makeCamera(){
  const canvas=document.createElement('canvas');
  const g=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,preserveDrawingBuffer:true});
  if(!g) return null;
  function shader(type,src){
    const shader=g.createShader(type);
    g.shaderSource(shader,src);
    g.compileShader(shader);
    if(!g.getShaderParameter(shader,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(shader));
    return shader;
  }
  const program=g.createProgram();
  g.attachShader(program,shader(g.VERTEX_SHADER,`#version 300 es
  void main(){
    vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
    gl_Position=vec4(p*2.-1.,0.,1.);
  }`));
  g.attachShader(program,shader(g.FRAGMENT_SHADER,fragment));
  g.linkProgram(program);
  if(!g.getProgramParameter(program,g.LINK_STATUS))throw Error(g.getProgramInfoLog(program));
  g.useProgram(program);
  const loc=Object.fromEntries(['res','tm','u','kick','energy','lens','scene','steady'].map(k=>[k,g.getUniformLocation(program,k)]));
  return (width,height,frame)=>{
    if(g.isContextLost()) throw Error('画面渲染中断，请刷新后重试');
    if(canvas.width!==width||canvas.height!==height){
      canvas.width=width;canvas.height=height;g.viewport(0,0,width,height);
      g.uniform2f(loc.res,width,height);
    }
    for(const k of ['tm','u','kick','energy','lens','scene'])g.uniform1f(loc[k],frame[k]);
    g.uniform1f(loc.steady,frame.steady===true&&frame.scene===2&&frame.lens===0?1:0);
    g.drawArrays(g.TRIANGLES,0,3);
    return canvas;
  };
}
