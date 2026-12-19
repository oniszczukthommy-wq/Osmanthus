"""Offline signal-level regression. No external calls, account keys or paid jobs."""
from pathlib import Path
import tempfile
from unittest.mock import patch
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import server, mixing, studio_score, ark_score, scene_vision
from server import ffmpeg
import numpy as np

def verify(temp):
    base = temp/'fixture.mp4'
    ffmpeg('-f','lavfi','-i','color=black:s=320x180:r=24:d=4.5',
           '-f','lavfi','-i','color=white:s=320x180:r=24:d=7.5',
           '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0','-c:v','libx264',base)
    with_vad = (scene_vision.MODEL/'silero_vad.onnx').is_file()
    photo = temp/'test.jpg'
    ffmpeg('-i',base,'-frames:v','1',photo)
    photo = photo.rename(temp/'upload.tmp')  # Same as an extensionless HTTP upload.
    clip = server.analyze(photo, '1'*32, 5)
    assert clip['image'] and clip['duration']==5 and not clip['hasOriginal'],clip
    print('Photo',clip['duration'],clip['shots'][0]['scene'])

    source = temp/'dialogue.mp4'
    ffmpeg('-i',base,'-f','lavfi','-i','flite=text=We are taking the last train home this evening:voice=slt' if with_vad else 'sine=d=3',
           '-filter_complex','[1:a]adelay=1500:all=1,apad[vo]','-map','0:v','-map','[vo]','-t',12,'-c:v','copy','-c:a','aac',source)
    video = server.analyze(source,'2'*32)
    print('VAD',video['speech'],'cuts',video['cues'])
    folder = temp/video['id']
    if with_vad:
        assert video['speech'] and 1<video['speech'][0][0]<2
    else:
        assert video['speech'] is None
        print('No VAD installed, skipping speech level assertions')
    with patch.object(server.scene_brief, 'analyze', side_effect=AssertionError('unexpected re-analysis')):
        assert server.enrich(folder, video) == video
    music = temp/'pulse.wav'
    ffmpeg('-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=12',
           '-f','lavfi','-i','sine=frequency=120:sample_rate=48000:duration=0.15',
           '-filter_complex','[1:a]adelay=4300:all=1,volume=5[h];[0:a][h]amix=normalize=0','-c:a','pcm_s16le',music)
    score = server.save_version(server.import_track(video['id'],music))
    track = mixing.track_path(folder,score['audio'])
    def wav(path):
        return mixing.read(ffmpeg,path,12)
    def rms(data,t):
        return np.sqrt(np.mean(data[int(t*48000):int((t+.1)*48000)]**2))
    signal = wav(track)
    if with_vad:
        reduced = wav(folder/Path(score['ducked']).name)
        ratio = rms(reduced,2)/rms(signal,2)
        assert .2<ratio<.3 and .91<rms(reduced,8)/rms(signal,8)<1.09
        print('Dialogue duck',round(float(20*np.log10(ratio)),1),'dB')

    aligned = server.save_version(mixing.edit(ffmpeg,folder,video,track,mark=4.5))
    moved = wav(mixing.track_path(folder,aligned['audio']))
    assert rms(moved,4.5)>3*rms(moved,4.31),aligned
    print(aligned['note'])
    silence=temp/'silent.wav'
    ffmpeg('-f','lavfi','-i','anullsrc','-t',5,silence)
    revised = server.save_version(mixing.edit(ffmpeg,folder,video,track,patch=silence,span=(5,8)))
    output = wav(mixing.track_path(folder,revised['audio']))
    assert rms(output,6)<.001 and rms(output,9)>.04 and rms(output,3)>.04
    assert len(server.versions(video)['versions'])==3
    mix = server.export(dict(id=video['id'],audio=score['audio'],volume=.6,original=True,duck=True))
    export = folder/Path(mix['video']).name
    assert [s['codec_name'] for s in server.info(export)['streams']]==['h264','aac']
    assert abs(float(server.info(export)['format']['duration'])-12)<.06
    print('3 versions, local replacement, H.264/AAC export passed')

    calls = []
    def reference(_,path):
        calls.append(float(server.info(path)['format']['duration']))
        return ('dummy','mock://no-network')
    def infer(_,text,**kwargs):
        if 'image' in kwargs:
            assert kwargs['image'][:2]==b'\xff\xd8'
        return dict(audio_url='mock://no-network',request_id='stub',duration_ms=5000)
    with patch.object(studio_score,'get_key',return_value='dummy'), patch.object(studio_score,'transform',side_effect=lambda x,_:x), \
         patch.object(ark_score,'upload_reference',side_effect=reference),patch.object(ark_score,'delete_reference'), \
         patch.object(ark_score,'infer',side_effect=infer),patch.object(ark_score,'download',side_effect=lambda p,u:p.write_bytes(silence.read_bytes())):
        def render(params):
            return studio_score.generate(params,current=server.current,import_track=server.import_track,ffmpeg=ffmpeg)
        photo_score=render(dict(id=clip['id'],prompt='Test image'))
        assert photo_score['referenceMode']=='image'
        movie=server.export(dict(id=clip['id'],audio=photo_score['audio'],volume=1,original=False))
        assert float(server.info(temp/clip['id']/Path(movie['video']).name)['format']['duration'])==5
        params=dict(id=video['id'],prompt='Segment',start=5,end=10,audio=score['audio'])
        candidate=render(params)
        assert candidate['partial'] and candidate['audio']==render(params)['audio']
        assert len(calls)==1 and abs(calls[0]-5)<.05,calls
        print('Image reference, 5-second generated patch and retry cache passed (mock)')

if __name__=='__main__':
    with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent) as tmp, patch.object(server,'MEDIA',Path(tmp)):
        if '--portable' in sys.argv:
            scene_vision.MODEL = Path(tmp)/'no-models'
        with patch.dict('os.environ', {'OSMANTHUS_ARK_REFERENCE':'video'}), \
             patch.object(ark_score._http,'open',side_effect=AssertionError('external calls disabled')):
            verify(Path(tmp))
