"""Music edits are new tracks. Preview and MP4 export use the same rendered audio."""
from functools import lru_cache
from pathlib import Path
import re
import sys
import tempfile
from uuid import uuid4
import wave

import scene_vision  # Select the bundled, offline ONNX and NumPy installation.


RATE = 48000
TRACK = r'track-[0-9a-f]{32}\.m4a'


def track_path(folder, audio):
    match = re.fullmatch('/media/' + folder.name + '/(' + TRACK + ')', str(audio))
    if not match or not (folder/match[1]).is_file():
        raise ValueError('请先选择这段画面的配乐版本。')
    return folder / match[1]


def interval(meta, params, minimum=.3):
    start, end = params.get('start'), params.get('end')
    if (any(type(x) not in (int, float) for x in (start, end))
            or not 0 <= start < end <= meta['duration'] or end-start < minimum-1e-5):
        raise ValueError(f'请选择画面范围内至少 {minimum:g} 秒的片段。')
    return round(start, 3), round(end, 3)


@lru_cache(maxsize=1)
def vad():
    # Silero VAD 6.2.0, MIT. See vision-model/LICENSE-silero-vad.txt.
    return scene_vision.session('silero_vad.onnx')


def speech(ffmpeg, video, duration):
    """Detect speech, not just loudness. Each clip has its own recurrent state."""
    try:
        import numpy as np
        model = vad()
        raw = ffmpeg('-i',video,'-vn','-ac','1','-ar','16000','-t',duration,'-f','f32le','pipe:1')
        samples = np.frombuffer(raw, '<f4')
        padded = np.pad(samples, (64, -len(samples) % 512))
        state = np.zeros((2,1,128), np.float32)
        sr = np.array(16000, dtype=np.int64)
        regions = []
        for i in range(0, len(samples), 512):
            prob, state = model.run(None, dict(input=padded[None,i:i+576], state=state, sr=sr))
            if prob.item() < .52:
                continue
            start, end = i/16000, (i+512)/16000
            if regions and start - regions[-1][1] < .42:
                regions[-1][1] = end
            else:
                regions.append([start, end])
        return [[round(max(0,a-.10),3),round(min(duration,b+.12),3)] for a,b in regions if b-a>=.12]
    except Exception as exc:
        print('Speech detection unavailable:', type(exc).__name__, file=sys.stderr)
        return None


def read(ffmpeg, path, duration, extra=()):
    import numpy as np
    raw = ffmpeg(*extra,'-i',path,'-vn','-ac','2','-ar',RATE,'-t',duration,'-f','f32le','pipe:1')
    return np.frombuffer(raw,'<f4').reshape(-1,2)


def save(ffmpeg, target, samples):
    import numpy as np
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        source = Path(temp)/'edit.wav'
        with wave.open(str(source),'wb') as out:
            out.setparams((2,2,RATE,0,'NONE',''))
            out.writeframes((np.clip(samples,-1,1)*32767).astype('<i2').tobytes())
        rendered = Path(temp)/'music.m4a'
        ffmpeg('-i',source,'-c:a','aac','-b:a','192k','-movflags','+faststart',rendered)
        rendered.replace(target)


def duck(ffmpeg, folder, meta, track):
    """Ramp to -12 dB before a line and ease back over 300 ms after it."""
    import numpy as np
    regions = meta.get('speech')
    if not regions:
        raise ValueError('当前画面没有检测到可避让的对白。')
    target = folder / ('duck-' + track.name)
    if not target.exists():
        audio = read(ffmpeg,track,meta['duration'])
        gain = np.ones(len(audio),np.float32)
        for start,end in regions:
            a,b = round(start*RATE),round(end*RATE)
            i,j = max(0,a-3840),min(len(gain),b+14400)
            level = np.interp(np.arange(i,j), [a-3840,a,b,b+14400], [1,.25,.25,1])
            gain[i:j] = np.minimum(gain[i:j],level)
        save(ffmpeg,target,audio*gain[:,None])
    return '/media/'+folder.name+'/'+target.name


def nearest_accent(signal, marks):
    """Positive spectral flux, biased toward bass and sharp attacks near a cut."""
    import numpy as np
    data = signal[::4].mean(axis=1)
    hz = RATE//4
    frames = np.lib.stride_tricks.sliding_window_view(data,512)[::60]
    spec = np.abs(np.fft.rfft(frames*np.hanning(512)))[:,:180]
    spec[:,:10] *= 2
    flux = np.maximum(0, np.diff(spec, axis=0)).sum(axis=1)
    floor = max(1.0, float(np.percentile(flux,90)), float(flux.max()*.13))
    candidates = []
    for cut in marks:
        for i in range(max(1,int((cut-.37)*200)),min(len(flux)-1,int((cut+.35)*200))):
            if flux[i] < floor or flux[i] < max(flux[i-1],flux[i+1]):
                continue
            t = (i*60 + 340)/hz
            if abs(cut-t) <= .35:
                candidates.append((flux[i]/(1+5*abs(cut-t)),t,cut))
    if not candidates:
        raise ValueError('转场附近未识别到明显重音，请换一版节奏清晰的配乐。')
    _, t, cut = max(candidates)
    return t,cut


def edit(ffmpeg, folder, meta, base, *, patch=None, span=None, extra=(), mark=None):
    """Return a non-destructive alternative by replacing a region or offsetting one track."""
    import numpy as np
    dur = meta['duration']
    audio = read(ffmpeg,base,dur).copy()
    if patch is not None:
        start,end = span
        a,b = round(start*RATE),min(len(audio),round(end*RATE))
        part = read(ffmpeg,patch,end-start,extra)
        if len(part) < b-a-RATE//10:
            raise ValueError('新音轨短于选区，请换一段更长的配乐或缩短选区。')
        n = min(b-a,len(part))
        fade = min(n//2, RATE//12)
        blend = np.ones((n,1),np.float32)
        if a:
            blend[:fade,0] = np.linspace(0,1,fade)
        if b < len(audio):
            blend[-fade:,0] = np.linspace(1,0,fade)
        audio[a:a+n] += (part[:n]-audio[a:a+n])*blend
        label = f'局部替换 · {start:g}–{end:g} 秒'
        note = '已在选区接缝交叉淡化，保留原版供对比。'
    else:
        marks = [c['time'] for c in meta['cues']]
        if not marks or mark is not None and mark not in marks:
            raise ValueError('请选择当前视频中的转场。')
        t,cut = nearest_accent(audio, marks if mark is None else [mark])
        shift = round((cut-t)*RATE)
        if abs(shift) < RATE*.015:
            raise ValueError(f'重音已在 {cut:g} 秒转场附近，无需再移动。')
        audio = np.roll(audio,shift,axis=0)
        if shift>0:
            audio[:shift] = 0
            audio[shift:shift+960] *= np.linspace(0,1,960)[:,None]
            audio[-4800:] *= np.linspace(1,0,4800)[:,None]
        else:
            audio[shift:] = 0
            audio[:960] *= np.linspace(0,1,960)[:,None]
            audio[shift-4800:shift] *= np.linspace(1,0,4800)[:,None]
        label = f'重音卡点 · {cut:g} 秒'
        note = f'整轨{"延后" if shift>0 else "提前"} {abs(shift)*1000/RATE:.0f} 毫秒，重音对齐 {cut:g} 秒转场。首尾已淡化。'
    name = 'track-'+uuid4().hex+'.m4a'
    save(ffmpeg,folder/name,audio)
    return dict(id=folder.name, audio=f'/media/{folder.name}/{name}',providerLabel=label,note=note)
