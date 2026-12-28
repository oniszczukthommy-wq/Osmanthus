"""Offline MP3/WAV -> staff score worker. Run in a separate process per song."""
import argparse
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

# The worker uses its own interpreter. Only the standard-library JSON helper is shared.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'music'))
from json_compat import replace_json_file


def write(path, data):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, encoding='utf-8', delete=False) as tmp:
            temporary = Path(tmp.name)
            json.dump(data, tmp, ensure_ascii=False, allow_nan=False)
        replace_json_file(temporary, path)
    finally:
        if temporary is not None:
            try:
                temporary.unlink(missing_ok=True)
            except OSError:
                pass


def _voices(events):
    """Consolidate brief glides into the adjacent sustained sung note."""
    notes = []
    for event in events:
        n = event.copy()
        if notes:
            p = notes[-1]
            a, b = p['end']-p['start'], n['end']-n['start']
            distance = abs(p['pitch']-n['pitch'])
            if (n['start']-p['end'] < .03 and distance in (1,2)
                    and min(a,b) < (.152 if distance==1 else .108)
                    and max(a,b) > min(a,b)*1.28):
                if a < b:
                    p.update(pitch=n['pitch'], velocity=n['velocity'])
                p['end']=n['end']
                continue
        notes.append(n)
    return notes


def _infer(folder, samples, options):
    import staff_transcribe as detector
    mode = options['mode']
    cache = folder / 'transcription.json'
    if cache.is_file():
        result = json.loads(cache.read_text(encoding='utf-8'))
        if result.get('mode') == mode:
            return result
    if mode == 'vocal' and not options.get('isolated'):
        write(folder/'progress.json',dict(stage='separating'))
        mono = detector.isolate(samples)
        method = '人声分离 · 旋律识别'
    else:
        mono = samples.mean(1)
        method = {'piano':'钢琴复音识别','melody':'主旋律识别','vocal':'人声旋律识别'}[mode]
    write(folder/'progress.json',dict(stage='transcribing'))
    events = detector.transcribe(mono, mode)
    result = dict(notes=events, mode=mode, method=method)
    write(cache,result)
    return result


def _clock(pages, pad, duration):
    for page in pages:
        for block in [page,*page['measures']]:
            for name in ('start','end'):
                block[name]=round(max(0.,min(duration,block[name]-pad)),5)
    return pages


def _piano(folder, pad, duration):
    """Play the same tempo and notes as the exported MIDI on the original audio clock."""
    import mido
    import numpy as np
    import soundfile as sf
    rate=24000
    wave=np.zeros(round(rate*duration),dtype='float32')
    position=-pad
    held={}
    count=0
    for event in mido.MidiFile(folder/'score.mid'):
        position += event.time
        if event.type=='note_on' and event.velocity:
            held[event.note] = (position, event.velocity)
        elif event.type in ('note_on','note_off') and event.note in held:
            count+=1
            start,velocity=held.pop(event.note)
            length=position-start
            offset=round(start*rate)
            size=min(round((length+.36)*rate),len(wave)-offset)
            if size<=max(0,-offset):continue
            freq=440*2**((event.note-69)/12)
            t=np.arange(size,dtype='float32')/rate
            # An additive piano guide with harmonic-dependent decay and a damped release.
            tone=np.zeros_like(t)
            for k,weight in enumerate((1.,.51,.27,.12,.092,.038,.035,.016),1):
                overtone=freq*k*math.sqrt(1+.00014*k*k)
                if overtone>rate*.47: break
                tone+=weight*np.sin(2*np.pi*overtone*t)*np.exp(-t*(.62+freq/1150+.48*(k-1)))
            tone*=np.minimum(1,t/.005)*np.exp(-np.maximum(0,t-length)*17)*(velocity/95)**1.45
            wave[max(0,offset):offset+size]+=tone[max(0,-offset):]
    if not count or not np.max(abs(wave)): raise ValueError('未能生成试听旋律。')
    peak=max(.8,float(np.percentile(abs(wave[::4]),99.98)))
    wave=np.tanh(wave*1.46/peak)*.89
    temp=folder/'preview.wav'
    try:
        sf.write(temp,wave,rate)
        encoder=os.environ.get('FFMPEG_BIN') or shutil.which('ffmpeg')
        if not encoder: raise ValueError('本机未安装 FFmpeg。')
        subprocess.run([encoder,'-v','error','-nostdin','-y','-i',str(temp),'-c:a','libmp3lame',
                        '-b:a','128k',str(folder/'piano.mp3')],check=True, timeout=160,stdin=subprocess.DEVNULL)
    finally:
        temp.unlink(missing_ok=True)
    return count


def run(folder):
    import soundfile as sf
    import staff_rhythm as rhythm
    import staff_engrave as renderer
    options=json.loads((folder/'options.json').read_text(encoding='utf-8'))
    samples,rate=sf.read(folder/'analysis.wav',dtype='float32',always_2d=True)
    duration=len(samples)/rate
    if rate!=44100 or samples.shape[1]!=2 or not 1<=duration<=600:
        raise ValueError('转谱需要 1 秒至 10 分钟的音频。')
    mode=options['mode']
    result=_infer(folder,samples,options)
    notes=result['notes']
    basis=min(duration, options.get('music_duration') or duration)
    if 1<=basis<duration:
        notes=[dict(n,end=min(n['end'],basis)) for n in notes if n['start']<basis]
    if mode=='vocal':notes=_voices(notes)
    if not notes:raise ValueError('没有识别到旋律，请换用其他模式。')
    write(folder/'progress.json',dict(stage='engraving'))
    bpm,pad=rhythm.beat_grid(samples.mean(1),notes,options['bpm'],options['meter'])
    notes=rhythm.prepare(notes,bpm,pad,basis,mode,options['transpose'])
    if not notes:raise ValueError('没有检测到可记谱的音符。')
    fifths,minor=rhythm.signature(notes)
    key=renderer.KEYS[int(minor)][7+fifths]
    key=key.removesuffix('m').replace('#','♯').replace('b','♭')+(' 小调' if minor else ' 大调')
    pages=renderer.engrave(folder,notes,title=options['title'],bpm=bpm,mode=mode,meter=options['meter'],
                           duration=basis+pad,fifths=fifths,minor=minor)
    count=_piano(folder,pad,duration)
    return dict(pages=_clock(pages,pad,duration),duration=duration,tempo=bpm,key=key,note_count=count,method=result['method'])


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--folder',type=Path,required=True)
    folder=parser.parse_args().folder.resolve()
    try:
        write(folder/'result.json',run(folder))
    except (ImportError, ModuleNotFoundError):
        write(folder/'result.json',{'error':'缺少本地转谱组件，请运行 music-workbench/tools/setup_staff.py 安装。'})
        raise
    except Exception as error:
        message=str(error) if isinstance(error,ValueError) and any('\u4e00'<=c<='\u9fff' for c in str(error)) else '未能完成转谱，请检查本机转谱工具或更换清晰的录音。'
        write(folder/'result.json',{'error':message[:180]})
        raise
