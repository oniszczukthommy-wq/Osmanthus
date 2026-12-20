"""Local regression for non-destructive video scoring. No accounts, uploads or network."""
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server, smart_cut, mixing, scene_vision
import numpy as np


def fixture(n):
    t = np.arange(round(n * mixing.RATE)) / mixing.RATE
    wave = .07 * np.sin(220 * 2 * np.pi * t)
    beats = (t - .1) % .5
    wave += .72 * np.sin(beats * 2 * np.pi * 120) * (beats < .09)
    return np.stack((wave, -wave), axis=1).astype(np.float32)


def verify(tmp):
    ffmpeg = server.ffmpeg
    base = tmp/'fixture.mp4'
    ffmpeg('-f','lavfi','-i','color=black:s=160x90:r=24:d=18',
           '-f','lavfi','-i','sine=frequency=395:duration=18',
           '-c:a','aac','-c:v','libx264',base)
    video = server.analyze(base, 'a'*32)
    music = tmp/'loop.m4a'
    mixing.save(ffmpeg,music,fixture(8))
    source = server.import_track(video['id'],music)
    source.update(title='合成测试',credit='节拍测试')
    server.save_version(source)
    original = mixing.track_path(tmp/video['id'],source['audio'])
    before = original.read_bytes()
    params = dict(id=video['id'],audio=source['audio'],duration=15,marks=[3.26,7.44,11.73])
    result = server.smart_version(params)
    short, score = result['clip'], result['score']
    assert short['duration']==15 and short['parent']==video['id'] and video['duration']==18
    assert short['hasOriginal'] and score['title']==source['title'] and score['credit']==source['credit']
    assert score['smart']['aligned']==params['marks'], score
    assert 119<=score['smart']['bpm']<=121, score
    target = tmp/short['id']
    signal = mixing.read(ffmpeg,mixing.track_path(target,score['audio']),15)
    assert len(signal)==15*mixing.RATE
    levels = smart_cut._levels(signal)
    for mark in params['marks']:
        i = int(mark*100)
        assert levels[i+2]>.22 and levels[i-4]<.12, (mark,levels[i-5:i+5])
    assert levels[-90]>.03 and levels[-1]<.01
    out = server.export(dict(id=short['id'],audio=score['audio'],original=True,volume=.6))
    movie = server.info(target/Path(out['video']).name)
    assert abs(float(movie['format']['duration'])-15)<.04 and server.stream(movie,'audio')
    print('3 attacks matched, 8s music extended, 15s preview and MP4, original video retained')

    # A new long import retains its actual closing phrase in a second, local-only file.
    long = fixture(24)
    end = np.arange(mixing.RATE) / mixing.RATE
    long[-mixing.RATE:,:]=(.32*np.sin(2*np.pi*802*end))[:,None]
    mixing.save(ffmpeg,music,long)
    saved = server.save_version(server.import_track(video['id'],music))
    new = server.smart_version(dict(id=video['id'],audio=saved['audio'],marks=[3.29]))
    assert new['clip'] is None and new['score']['smart']['aligned']==[3.29]
    track = mixing.track_path(tmp/video['id'],new['score']['audio'])
    pcm = mixing.read(ffmpeg,track,18)
    last = pcm[-mixing.RATE:-mixing.RATE//2,0]
    assert abs(np.argmax(abs(np.fft.rfft(last)))*2-802)<3
    assert before==original.read_bytes() and len(server.versions(video)['versions'])==3
    print('Outro retained on 24s to 18s cut, original and versions intact')

    for duration,marks in ((30,[]),(12,[]),(15,[1,1.3]),(15,[False]),(15,[float("nan")]),
                           (15,[.02]),(15,[14.7]),(15,list(range(1,10)))):
        try:
            smart_cut.options(video,dict(duration=duration,marks=marks))
        except ValueError:
            continue
        raise AssertionError((duration,marks))
    pad = np.full((4*mixing.RATE,2), .05, np.float32)
    for length in [15,30,60]:
        fitted=smart_cut._fit(pad,length*mixing.RATE,0)
        _,aligned,missed=smart_cut._align(fitted,[2.0,3.5])
        assert not aligned and missed==[2.0,3.5] and len(fitted)==length*mixing.RATE
    print('Invalid marks, duration limits and rhythm-free fallback passed')


if __name__=='__main__':
    with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent) as tmp, \
            patch.object(server,'MEDIA',Path(tmp)), patch.object(scene_vision,'MODEL',Path(tmp)/'no-onnx'):
        verify(Path(tmp))
