import tempfile,unittest,uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import lyrics as m
class GeneratedLyricsTests(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name);self.audio=self.root/'song.mp3';self.audio.write_bytes(b'identity-only fixture, not musical evidence');self.job={'id':str(uuid.uuid4()),'lyrics':'[Verse]\n走过雨后的清晨'}
 def test_mix_source_fingerprint_does_not_claim_to_be_a_vocal_stem(self):
  context,_=m.generated_context(self.job,self.audio);self.assertIsNone(context['vocal_sha256']);self.assertEqual(context['basis'],'generated_song_mix')
  before=context['source_sha256'];self.audio.write_bytes(b'changed audio');self.assertNotEqual(m.generated_context(self.job,self.audio)[0]['source_sha256'],before)
 def test_pure_music_cannot_start_alignment(self):
  with self.assertRaises(ValueError):m.generated_context({**self.job,'instrumental':True},self.audio)
 def test_mix_worker_publishes_the_aligned_times_and_reuses_ready_job(self):
  self.job['lyrics']='[Verse]\n走，走'
  chars=[{'char':'走','start':.3,'end':.45},{'char':'走','start':.5,'end':1.78}]
  with patch.object(m,'ROOT',self.root),patch.object(m,'JOBS',self.root/'jobs'), \
       patch.object(m.subprocess,'Popen',return_value=SimpleNamespace(poll=lambda:None)) as spawn, \
       patch.object(m.subprocess,'run',return_value=SimpleNamespace(returncode=0)), \
       patch.object(m,'media_binary',return_value='offline'), \
       patch('soundfile.info',return_value=SimpleNamespace(frames=32000,samplerate=16000)), \
       patch.object(m,'characters_from_grid',return_value=chars):
   service=m.Lyrics()
   first=service.start_generated(self.job,self.audio)
   m.work(first['id'])
   job=service.start_generated(self.job,self.audio)
   self.assertEqual(spawn.call_count,1)
   self.assertEqual(job['id'],first['id'])
   self.assertEqual(job['stage'],'ready')
   self.assertEqual(job['method'],'actual_song_mix_forced_alignment')
   self.assertEqual(job['lines'][0]['words'],[{'text':'走','start':.3,'end':.45},{'text':'走','start':.5,'end':1.78}])
 def test_repeated_request_reuses_one_alignment_job(self):
  with patch.object(m,'JOBS',self.root/'jobs'),patch.object(m.subprocess,'Popen',return_value=SimpleNamespace(poll=lambda:None)) as spawn:
   service=m.Lyrics();first=service.start_generated(self.job,self.audio);again=service.start_generated(self.job,self.audio)
   self.assertEqual(first['id'],again['id']);self.assertEqual(spawn.call_count,1)
   self.assertEqual(spawn.call_args.kwargs['env']['PYTHONUTF8'],'1');self.assertIn('-X',spawn.call_args.args[0]);self.assertIn('utf8',spawn.call_args.args[0])
 def test_retry_after_failure_starts_one_new_job(self):
  import json
  with patch.object(m,'JOBS',self.root/'jobs'),patch.object(m.subprocess,'Popen',return_value=SimpleNamespace(poll=lambda:None)) as spawn:
   service=m.Lyrics();first=service.start_generated(self.job,self.audio)
   file=m.JOBS/first['id']/'state.json';state=json.loads(file.read_text());state.update(stage='error',error='对齐未完成',created_at=state['created_at']-1);m.save_json(file,state)
   second=service.start_generated(self.job,self.audio);again=service.start_generated(self.job,self.audio)
   self.assertNotEqual(first['id'],second['id']);self.assertEqual(second['id'],again['id']);self.assertEqual(spawn.call_count,2)

class CharacterTimingTests(unittest.TestCase):
    def test_repeated_lines_keep_their_own_measured_times_and_original_indexes(self):
        chars = [{'char': ch, 'start': start, 'end': end, 'anchor': start + .01}
                 for ch, start, end in [('啦', .12, .19), ('啦', .21, .9),
                                        ('啦', 1., 1.4), ('啦', 2., 2.17)]]
        lines = m.timed_lines('[Chorus]\n啦， 啦！\n…\n啦， 啦！', chars, 3.)
        self.assertEqual([line['index'] for line in lines], [0, 2])
        self.assertEqual([line['text'] for line in lines], ['啦， 啦！'] * 2)
        self.assertEqual(lines[0]['intervals'], [[.12, .9]])
        self.assertEqual(lines[1]['intervals'], [[1., 1.4], [2., 2.17]])
        self.assertEqual(lines[0]['words'], [{'text': '啦', 'start': .12, 'end': .19},
                                             {'text': '啦', 'start': .21, 'end': .9}])
        self.assertEqual(lines[1]['words'], [{'text': '啦', 'start': 1., 'end': 1.4},
                                             {'text': '啦', 'start': 2., 'end': 2.17}])

    def test_line_tolerances_do_not_manufacture_word_timing(self):
        for start, end in ((.49, .8), (.6, 1.04)):
            with self.subTest(start=start, end=end):
                chars = [{'char': '晨', 'start': .2, 'end': .5},
                         {'char': '光', 'start': start, 'end': end}]
                line, = m.timed_lines('晨光', chars, 1.)
                self.assertNotIn('words', line)
                self.assertEqual(line['intervals'], [[.2, end]])

    def test_a_shared_interval_is_not_divided_into_characters(self):
        line, = m.timed_lines('Hi!', [{'char': 'Hi', 'start': .1, 'end': .8}], 1.)
        self.assertNotIn('words', line)
        self.assertEqual(line['intervals'], [[.1, .8]])

    def test_mismatched_text_and_invalid_times_still_stop_sync(self):
        for ch, start, end in (('雨', .6, .8), ('光', .6, .6), ('光', .2, .5),
                               ('光', .6, float('nan')), ('光', .6, 1.2)):
            with self.subTest(ch=ch, start=start, end=end), self.assertRaises(ValueError):
                m.timed_lines('晨光', [{'char': '晨', 'start': .2, 'end': .5},
                                     {'char': ch, 'start': start, 'end': end}], 1.)

if __name__=='__main__':unittest.main()
