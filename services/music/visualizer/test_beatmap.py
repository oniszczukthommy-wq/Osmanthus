"""Beat-synchronized MV cues. Only local synthetic recordings are required."""
import json
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch, Mock
import tempfile
import wave

import numpy as np

if __package__:
    from . import server, beatmap
else:
    import server
    import beatmap


def clicks(bpm=120, duration=25, offset=.17):
    rate = beatmap.RATE
    samples = np.zeros(rate*duration, dtype=np.float32)
    t = np.arange(round(rate*.06))/rate
    click = np.sin(2*np.pi*550*t)*np.exp(-t*90)
    for onset in np.arange(offset, duration-.06, 60/bpm):
        start = round(onset*rate)
        samples[start:start+len(t)] = click
    return samples


class CueTests(TestCase):
    def test_estimate_phase_and_tempo_on_click_tracks(self):
        for bpm in (60,84,101,120,137.5,180):
            with self.subTest(bpm=bpm):
                result = beatmap.analyze(clicks(bpm),25,[])
                self.assertAlmostEqual(result['bpm'],bpm,delta=.2)
                self.assertGreater(result['confidence'],.5)
                self.assertLessEqual(result['confidence'],1)
                beats = np.array(result['beats'])
                expected = .17 + np.arange(len(beats))*60/bpm
                self.assertTrue(np.all(np.abs(expected-beats)<.03))
                self.assertLess(beats[-1],25)

    def test_abstain_on_silence_noise_short_and_sustained_tones(self):
        samples = np.arange(20*beatmap.RATE)/beatmap.RATE
        for audio in (np.zeros_like(samples), clicks(duration=3),
                      np.random.default_rng(3).normal(scale=.1,size=len(samples)),
                      np.sin(2*np.pi*440*samples)):
            result = beatmap.analyze(audio,len(audio)/beatmap.RATE,[])
            self.assertIsNone(result['bpm'])
            self.assertEqual(result['beats'],[])
            self.assertEqual(result['confidence'],0.)
            if not audio.any():
                self.assertEqual(result['highlights'],[])

    def test_real_timing_and_tagged_chorus_outrank_power(self):
        lyrics = [dict(start=1,end=7,text='走在路上',section='预副歌'),
                  dict(start=7.52,end=10,text='再转一圈',section='副歌'),
                  dict(start=10.32,end=16.18,text='再唱一句',section='副歌'),
                  dict(start=19,end=24,text='假的段落',section='副歌',estimated=True)]
        cues = beatmap.analyze(clicks(),25,lyrics)['highlights']
        self.assertEqual(cues,[dict(start=7.52,end=16.18,kind='chorus',label='副歌 1')])

    def test_repetition_requires_multiple_verified_lines(self):
        lines = [dict(start=s,end=s+3,text=t) for s,t in (
            (2,'主歌'),(6,'好久不见！'),(10,'在下雨的夜'),(14,'我坐车回家'),(18,'好久不见'),(22,'在下雨的夜。'))]
        self.assertEqual(beatmap._choruses(lines[:-1],25),[])
        cues = beatmap._choruses(lines,25)
        self.assertEqual([(c['start'],c['end'],c['label']) for c in cues],
                         [(6,13,'重复段 1'), (18,25,'重复段 2')])
        self.assertEqual(beatmap._choruses([dict(text='无时间轴'),dict(start=2,end=8,text='无效')],5),[])

    def test_energy_and_spoken_tail(self):
        samples = clicks(duration=50)
        samples[21*beatmap.RATE:40*beatmap.RATE] *= 4
        samples[48*beatmap.RATE:] = .9
        for limit in (None,48):
            result = beatmap.analyze(samples,50,[],limit)
            item = result['highlights'][0]
            self.assertEqual(item['kind'],'energy')
            self.assertGreater(item['start'],20)
            self.assertLessEqual(item['end'],40.5)
            self.assertAlmostEqual(min(abs(b-item['start']) for b in result['beats']),0,delta=.002)

    def test_http_handler_local_file_and_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp)/'click.wav'
            with wave.open(str(file),'wb') as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(beatmap.RATE)
                wav.writeframes((clicks()*20000).astype('<i2').tobytes())
            calls = []
            h = SimpleNamespace(send_data=calls.append)
            song = dict(audio=str(file),duration=25,lyrics=[],instrumental=False)
            with patch.object(server,'find_song',return_value=song), patch.object(
                    server,'media_tool',wraps=server.media_tool) as run:
                server.Handler.get(h,'/api/beatmap',dict(id='first'))
                server.Handler.get(h,'/api/beatmap',dict(id='first'))
                self.assertEqual(run.call_count,1)
                self.assertEqual(calls[0]['bpm'],120)
                self.assertEqual(calls[0],calls[1])
                self.assertNotIn(tmp,json.dumps(calls[0]))
                song['lyrics']=[dict(start=7.25,end=13,text='新歌词',section='chorus')]
                server.Handler.get(h,'/api/beatmap',dict(id='first'))
                self.assertEqual(calls[-1]['highlights'][0]['start'],7.25)
                song['instrumental']=True
                server.Handler.get(h,'/api/beatmap',dict(id='first'))
                self.assertEqual(calls[-1]['highlights'][0]['kind'],'energy')

    def test_handoff_preserves_matching_section_without_replacing_edited_text(self):
        bridge = Mock()
        clip = dict(start=3,end=9,text='原词')
        identifier = '12345678-1234-1234-1234-123456789012'
        song = dict(project_id=identifier, duration=25, source_kind='generated_original',
                    title='测试',timed_lyrics=[clip])
        bridge.MVHandoffs.return_value.public.return_value = song
        base = [dict(id='123456781234',lyrics=[dict(**clip,section='副歌')],music_duration=23)]
        with patch.dict('sys.modules',mv_bridge=bridge),patch.object(server,'all_songs',return_value=base):
            result = server.find_song('mix-'+identifier)
            self.assertEqual(result['lyrics'][0]['section'],'副歌')
            self.assertEqual(result['music_duration'],23)
            self.assertNotIn('music_duration',server.public_song(result))
            song['timed_lyrics']=[dict(clip,text='新词')]
            result = server.find_song('mix-'+identifier)
            self.assertEqual(result['lyrics'],song['timed_lyrics'])

    def test_original_metadata_preserves_existing_alignment(self):
        identifier = '12345678-1234-1234-1234-123456789012'
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / 'workflow' / 'runs' / identifier
            folder.mkdir(parents=True)
            (folder/'complete.mp3').write_bytes(b'test audio')
            state = dict(id=identifier, title='练习', download_ready=True, duration_seconds=25,
                         provider='bailian',music_usage={'output_audio_duration':22},timed_lyrics=[
                             dict(text='[Chorus]'),dict(text='副歌歌词',start_ms=7500,end_ms=13000),
                             dict(text='此歌曲由AI生成',start_ms=22500,end_ms=24800)])
            (folder/'state.json').write_text(json.dumps(state),encoding='utf-8')
            self.addCleanup(server.library_snapshot.cache_clear)
            server.library_snapshot.cache_clear()
            with patch.object(server.library,'ROOT',root):
                song = server.library_snapshot(1)[0]
                self.assertEqual(song['music_duration'],22)
                self.assertEqual([(l['text'],l['start'],l['end'],l['section']) for l in song['lyrics']],
                                 [('副歌歌词',7.5,13.,'副歌')])
                aligned = [dict(text='校准歌词',start=7.21,end=12.64)]
                with patch.object(server.library,'_aligned_lines',return_value=aligned):
                    self.assertEqual(server.library_snapshot(2)[0]['lyrics'],aligned)
