// Assemble existing takes (or still frames) against the selected source audio.
// Everything stays in the browser. No image/video generation request is made.
export function videoSize(ratio,quality=720){
  const [x,y]=ratio.split(':').map(Number);
  if(![x,y].every(n=>Number.isFinite(n)&&n>0))throw Error('画幅无效');
  const edge=quality===1080?1920:1280;
  return x>=y?[edge,Math.round(edge*.5*y/x)*2]:[Math.round(edge*.5*x/y)*2,edge];
}
function waitMedia(el,event,signal){
  return new Promise((resolve,reject)=>{
    const done=err=>{
      clearTimeout(timer);el.removeEventListener(event,ready);el.removeEventListener('error',failed);signal.removeEventListener('abort',failed);
      if(err)reject(err);else resolve();
    };
    const timer=setTimeout(()=>done(Error('读取素材超时，请检查原文件')),20000);
    const ready=()=>done(),failed=()=>done(Error('素材读取中断'));
    el.addEventListener(event,ready);el.addEventListener('error',failed);
    signal.addEventListener('abort',failed,{once:true});
  });
}
async function loadVisual(frame,signal,pool){
  if(!frame.video){
    const image=new Image();image.src=frame.image;await image.decode();return image;
  }
  const el=document.createElement('video');pool.push(el);el.muted=true;el.playsInline=true;
  el.preload='auto';const loaded=waitMedia(el,'loadeddata',signal);el.src=frame.video;await loaded;
  if(frame.offset>.001){const seek=waitMedia(el,'seeked',signal);el.currentTime=frame.offset;await seek;}
  el.playbackRate=frame.rate||1;
  return el;
}
function paintFrame(ctx,media,text){
  const w=ctx.canvas.width,h=ctx.canvas.height;
  const iw=media.videoWidth||media.naturalWidth||media.width,ih=media.videoHeight||media.naturalHeight||media.height;
  const scale=Math.max(w/iw,h/ih);
  ctx.drawImage(media,(w-iw*scale)/2,(h-ih*scale)/2,iw*scale,ih*scale);
  if(!text)return;
  ctx.save();ctx.font='600 '+Math.round(Math.min(w,h)*.046)+'px "PingFang SC", sans-serif';
  ctx.textAlign='center';ctx.fillStyle='#fff';ctx.shadowColor='#000';ctx.shadowBlur=8;ctx.shadowOffsetY=2;
  ctx.fillText(text,w/2,h*.9,w*.9);ctx.restore();
}
async function recordMovie({frames,source,range,lyrics,ratio,quality,progress,signal}){
  if(!window.MediaRecorder||!window.AudioContext||!HTMLCanvasElement.prototype.captureStream)throw Error('此浏览器不支持合成，请使用新版 Chrome');
  const mimeType=['video/mp4;codecs=avc1.42E01F,mp4a.40.2','video/mp4','video/webm;codecs=vp9,opus','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
  if(!mimeType)throw Error('浏览器没有可用的视频编码器');
  const canvas=document.createElement('canvas');
  [canvas.width,canvas.height]=videoSize(ratio,quality);
  const ctx=canvas.getContext('2d',{alpha:false});
  const audio=new AudioContext(),pool=[],chunks=[];
  let recorder,stream,raf,timer;
  try{
    await audio.resume();
    const input=await fetch(source,{signal});
    if(!input.ok)throw Error('音乐文件无法读取');
    const [buf,visuals]=await Promise.all([audio.decodeAudioData(await input.arrayBuffer()),
      Promise.all(frames.map(frame=>loadVisual(frame,signal,pool)))]);
    if(signal.aborted)throw Error('已取消合成');
    const dest=audio.createMediaStreamDestination(),song=audio.createBufferSource();
    song.buffer=buf;song.connect(dest);
    paintFrame(ctx,visuals[0],'');
    stream=canvas.captureStream(25);stream.addTrack(dest.stream.getAudioTracks()[0]);
    recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:5000000,audioBitsPerSecond:192000});
    const complete=new Promise((resolve,reject)=>{
      recorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};
      recorder.onerror=()=>reject(Error('编码失败，请重试'));
      recorder.onstop=resolve;
      signal.addEventListener('abort',()=>reject(Error('合成已取消')),{once:true});
    });
    recorder.start();
    let last=-1,failed=false;
    const begin=audio.currentTime;
    const stopRecorder=()=>{if(recorder.state==='recording')recorder.stop();};
    song.onended=stopRecorder;
    song.start(0,range.start,range.duration);
    const tick=()=>{
      if(signal.aborted||recorder.state!=='recording')return;
      const t=range.start+audio.currentTime-begin;
      const i=frames.findIndex(f=>t<f.end);
      if(i<0){stopRecorder();return;}
      const media=visuals[i];
      if(last!==i){
        visuals[last]?.pause?.();
        if(media.play)media.play().catch(()=>{failed=true;stopRecorder();});
        last=i;
      }
      try{paintFrame(ctx,media,lyrics.find(x=>x.start<=t&&x.end>t)?.text);}
      catch{failed=true;stopRecorder();return;}
      progress(Math.min(99,Math.floor(100*(t-range.start)/range.duration)));
      raf=requestAnimationFrame(tick);
    };
    tick();timer=setTimeout(stopRecorder,(range.duration+2)*1000);
    await complete;
    if(failed||!chunks.length||audio.currentTime-begin<range.duration-.25)throw Error('合成没有完成，请检查素材后重试');
    return new Blob(chunks,{type:mimeType.split(';')[0]});
  }finally{
    if(recorder?.state==='recording')recorder.stop();
    cancelAnimationFrame(raf);clearTimeout(timer);
    stream?.getTracks().forEach(t=>t.stop());
    for(const el of pool){el.pause();el.removeAttribute('src');el.load();}
    await audio.close();
  }
}

// Use timestamps, independent of tab refresh rate, for the exported video.
export function movieFrames(frames,range,fps=24){
  const total=Math.ceil(range.duration*fps-1e-6),groups=frames.map(()=>[]);
  let shot=0;
  for(let i=0;i<total;i++){
    const time=i/fps,at=range.start+time;
    while(shot<frames.length-1&&at>=frames[shot].end-1e-7)shot++;
    const frame=frames[shot],start=shot?frames[shot-1].end:range.start;
    const input=(frame.offset||0)+Math.max(0,at-start)*(frame.rate||1);
    groups[shot].push({i,time,at,input,duration:Math.min(1/fps,range.duration-time)});
  }
  return groups;
}
async function audioClip(source,range,signal){
  const sr=48000;
  const context=new OfflineAudioContext(2,Math.round(sr*range.duration),sr);
  const response=await fetch(source,{signal});
  if(!response.ok)throw Error('原曲不可用，请重新选择');
  const node=context.createBufferSource();
  node.buffer=await context.decodeAudioData(await response.arrayBuffer());
  node.connect(context.destination);node.start(0,range.start,range.duration);
  return context.startRendering();
}
export async function assembleMovie(params){
  const {frames,range,source,lyrics,ratio,quality,signal,progress}=params;
  const [width,height]=videoSize(ratio,quality);
  if(!window.VideoEncoder||!window.AudioEncoder||!window.OfflineAudioContext)return recordMovie(params);
  const lib=globalThis.Mediabunny||await import('./assets/vendor/mediabunny/mediabunny.min.js');
  if(!await lib.canEncodeVideo('avc',{width,height})||!await lib.canEncodeAudio('aac',{numberOfChannels:2,sampleRate:48000}))return recordMovie(params);
  const check=()=>{if(signal.aborted)throw Error('已取消合成');};
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{alpha:false}),fps=24;
  const output=new lib.Output({target:new lib.BufferTarget(),format:new lib.Mp4OutputFormat({fastStart:'in-memory'})});
  const video=new lib.CanvasSource(canvas,{codec:'avc',bitrate:quality===1080?8400000:4800000,latencyMode:'quality'});
  const audio=new lib.AudioBufferSource({codec:'aac',bitrate:192000});
  output.addVideoTrack(video,{frameRate:fps});output.addAudioTrack(audio);
  const schedule=movieFrames(frames,range,fps);
  const samples=await audioClip(source,range,signal);check();
  const write=async(image,stamp)=>{
    check();
    paintFrame(ctx,image,lyrics.find(l=>l.start<=stamp.at&&l.end>stamp.at)?.text);
    await video.add(stamp.time,stamp.duration,{keyFrame:stamp.i%(fps*2)===0});
    progress(Math.min(99,Math.floor(100*stamp.time/range.duration)));
  };
  const pictures=async()=>{
    for(const [i,frame] of frames.entries()){
      check();
      if(!frame.video){
        const img=new Image();img.src=frame.image;await img.decode();
        for(const t of schedule[i])await write(img,t);
        continue;
      }
      const response=await fetch(frame.video,{signal});
      if(!response.ok)throw Error('第 '+(i+1)+' 镜视频不可用');
      const input=new lib.Input({source:new lib.BlobSource(await response.blob()),formats:lib.ALL_FORMATS});
      try{
        const stream=await input.getPrimaryVideoTrack();
        if(!stream||!await stream.canDecode())throw Error('请替换第 '+(i+1)+' 镜的视频格式');
        const start=await stream.getFirstTimestamp(),sink=new lib.CanvasSink(stream,{width,height,fit:'cover',poolSize:2});
        let k=0;
        for await(const sample of sink.canvasesAtTimestamps(schedule[i].map(t=>start+t.input))){
          if(!sample)throw Error('第 '+(i+1)+' 镜画面缺失');
          await write(sample.canvas,schedule[i][k++]);
        }
        if(k!==schedule[i].length)throw Error('第 '+(i+1)+' 镜时长不足');
      }finally{input.dispose();}
    }
  };
  try{
    await output.start();
    await Promise.all([audio.add(samples).then(()=>audio.close()),pictures().then(()=>video.close())]);
    check();await output.finalize();
    return new Blob([output.target.buffer],{type:'video/mp4'});
  }catch(e){
    if(output.state==='started')await output.cancel();
    throw e;
  }
}
