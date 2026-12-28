"""Offline integration with real job records, approval, media decoding and task recovery."""

from contextlib import ExitStack, nullcontext
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import uuid

import numpy as np
import soundfile as sf

# A direct invocation of this suite must not load the installation's credentials.
with patch('provider_http.read_env'):
    import workflow as w
from create_flow import CreationFlow
from generation_drafts import GenerationDrafts
from generation_pairs import GenerationPairs
import happyshrimp as hs
import music_edits
import native_lyrics
import reference_audio
from video_score_music import start_video_score_music


class Response(io.BytesIO):
    status = 200

    def __init__(self, data):
        raw = data if isinstance(data, bytes) else json.dumps(data).encode()
        super().__init__(raw)
        self.headers = {'Content-Length': str(len(raw))}


class BailianWorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data = np.random.default_rng(23).normal(0, .06, size=(44100 * 11, 2))
        wav, mp3 = io.BytesIO(), io.BytesIO()
        sf.write(wav, data, 44100, format='WAV')
        sf.write(mp3, data, 44100, format='MP3', compression_level=0, bitrate_mode='CONSTANT')
        cls.wav = wav.getvalue()
        cls.mp3 = mp3.getvalue()

    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        root = self.root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        (root / 'runs').mkdir()
        (root / 'projects').mkdir()
        for obj, attr, value in (
            (w, 'RUNS', root / 'runs'), (w, 'PROJECTS', root / 'projects'),
            (w.STREAM, 'ROOT', root), (w.STREAM, 'JOBS', {}),
            (hs, 'os', SimpleNamespace(environ={'BAILIAN_MUSIC_WORKSPACE_ID': 'ws-mock',
                                                'BAILIAN_MUSIC_API_KEY': 'dummy-offline-secret'})),
        ):
            stack.enter_context(patch.object(obj, attr, value))
        self.workflow = w.Workflow()
        self.workflow.artwork = Mock()
        self.pairs = GenerationPairs(self.workflow, root / 'batches')
        self.drafts = GenerationDrafts(self.pairs, root / 'drafts')
        self.flow = CreationFlow(self.pairs, self.drafts, root / 'creation')
        # Drive each background task explicitly while retaining production scheduling decisions.
        self.launch = stack.enter_context(patch.object(self.workflow, 'launch'))
        self.batch_launch = stack.enter_context(patch.object(self.pairs, 'launch_draft'))
        stack.enter_context(patch.object(self.pairs, 'launch_sequence'))
        stack.enter_context(patch.object(self.drafts, 'launch'))
        self.yinchao = stack.enter_context(patch.object(w.STREAM, 'worker'))
        self.writer = stack.enter_context(patch.object(self.workflow, 'lyrics'))
        self.process = stack.enter_context(patch.object(w.subprocess, 'run'))
        self.paid = stack.enter_context(patch.object(hs, 'paid_call', side_effect=lambda _: nullcontext()))
        self.http = stack.enter_context(patch.object(hs, '_open', side_effect=self.respond))
        self.body = dict(request_id=str(uuid.uuid4()), provider='bailian', brief='写一首夏夜的歌',
                         style='氛围流行', voice='自然女声', duration_seconds=60)
        self.requests = []

    def tearDown(self):
        self.yinchao.assert_not_called()
        self.writer.assert_not_called()
        self.process.assert_not_called()
        self.workflow.artwork.ensure.assert_not_called()

    def respond(self, request, timeout):
        if request.data is not None:
            self.requests.append(json.loads(request.data))
            return Response({'output': {'task_id': 'take-' + str(len(self.requests))}})
        if '/api/v1/tasks/' in request.full_url:
            return Response({'output': {
                'task_id': request.full_url.rsplit('/', 1)[1], 'task_status': 'SUCCEEDED',
                'raw_audio_url': 'https://test.oss-cn-beijing.aliyuncs.com/raw.wav',
                'audio_url': 'https://test.oss-cn-beijing.aliyuncs.com/song.mp3',
                'lyrics': '[Verse]\n晚风吹过站台',
                'timed_lyrics': [{'text': '[Verse]', 'start_ms': 0, 'end_ms': 80},
                                 {'text': '晚风吹过站台', 'start_ms': 90, 'end_ms': 3100}]},
                'usage': {'song_count': 1, 'output_audio_duration': 9}})
        return Response(self.wav if request.full_url.endswith('.wav') else self.mp3)

    def candidates(self, batch_id):
        batch = self.pairs.read(batch_id)
        self.pairs.draft(batch)
        self.assertEqual(batch['stage'], 'generating', batch.get('error'))
        a, b = (self.workflow.jobs[batch['candidate_ids'][k]] for k in 'AB')
        self.assertEqual(b['stage'], 'queued')
        self.launch.assert_called_once_with(a)
        self.assertFalse(self.pairs.release_second(batch))
        return batch, a, b

    def references(self):
        refs = []
        for mode, data, ext in (('melody', self.wav, 'wav'), ('arrange', self.mp3, 'mp3'),
                                ('vocal', self.wav, 'wav')):
            ref = reference_audio.stage(self.root, io.BytesIO(data), len(data), mode + '.' + ext, 'bailian')
            refs.append(dict(ref, provider='bailian', mode=mode, authorized=True))
        return {'reference': refs[0], 'extra_references': refs[1:]}

    def test_prompt_only_first_take_supplies_second_take_lyrics_and_preserves_timing(self):
        self.flow.start(self.body)
        batch, a, b = self.candidates(self.body['request_id'])
        self.assertFalse(a['lyrics'] or b['lyrics'])
        self.workflow.run(a)
        self.assertEqual(a['stage'], 'awaiting_selection', a.get('error'))
        self.assertEqual(native_lyrics.result(a)['job']['lines'][0]['start'], .09)
        self.assertEqual(self.paid.call_count, 1)
        self.assertTrue(self.pairs.release_second(batch))
        self.assertEqual(self.launch.call_count, 2)
        self.assertEqual(b['lyrics'], a['lyrics'])
        self.assertIn('晚风吹过站台', b['lyrics'])
        self.assertNotEqual(a['prompt'], b['prompt'])
        self.workflow.run(b)
        self.assertEqual(self.paid.call_count, 2)
        self.assertNotIn('lyrics', self.requests[0]['input'])
        self.assertEqual(self.requests[1]['input']['lyrics'], a['lyrics'])
        self.assertEqual(self.requests[1]['model'], 'happyshrimp-2.0')
        value = self.pairs.public(batch)
        self.assertEqual(value['stage'], 'awaiting_selection')
        for candidate in value['candidates']:
            self.assertIsNone(candidate['media']['stream'])
            self.assertTrue(candidate['media']['complete'].endswith('/complete'))
            self.assertTrue(candidate['wav_url'].endswith('/wav'))
            self.assertIsNone(candidate['duration_check'])
            self.assertEqual(candidate['requested_duration_seconds'], 60)
            self.assertAlmostEqual(candidate['duration_seconds'], 11, places=2)
            self.assertEqual(candidate['music_usage']['song_count'], 1)
        self.flow.start(self.body)
        self.batch_launch.assert_called_once()
        self.assertEqual(self.paid.call_count, 2)

    def test_approved_draft_binds_provider_references_and_updated_lyrics(self):
        fields = dict(self.body, lyrics='原词', **self.references())
        draft_id = self.drafts.start(fields)['id']
        draft = self.drafts.read(draft_id)
        self.drafts.run(draft)
        old = self.drafts.public(draft)
        self.assertEqual(old['stage'], 'ready')
        updated = self.drafts.update(draft_id, {'version': old['version'], 'lyrics': '新词'})
        with self.assertRaises(RuntimeError):
            self.drafts.confirm(draft_id, old)
        self.assertFalse(self.pairs.batches or self.requests)
        approved = self.drafts.confirm(draft_id, updated)
        batch_id = approved['batch']['id']
        self.assertEqual(self.drafts.confirm(draft_id, updated)['batch']['id'], batch_id)
        self.batch_launch.assert_called_once()
        batch, a, b = self.candidates(batch_id)
        self.assertEqual(batch['provider'], 'bailian')
        self.assertEqual([ref['mode'] for ref in a['extra_references']], ['arrange', 'vocal'])
        self.workflow.run(a)
        self.assertTrue(self.pairs.release_second(batch))
        self.workflow.run(b)
        self.assertEqual(len(self.requests), 2)
        for request in self.requests:
            self.assertEqual(request['input']['lyrics'], '新词')
            self.assertEqual(len(request['input']['ref_audios']), 3)
            for hint in ('音频1用于参考旋律', '音频2用于参考编曲', '音频3用于参考演唱音色'):
                self.assertIn(hint, request['input']['prompt'])
        self.assertEqual(a['lyrics'], b['lyrics'])
        self.assertEqual(a['lyrics'], '新词')

    def test_wrong_consent_missing_or_changed_references_block_both_candidates(self):
        refs = self.references()
        for changes in ({'instrumental': True}, {'provider': 'yinchao'},
                        {'extra_references': [refs['reference']] * 3}):
            with self.assertRaises(ValueError):
                self.pairs.start({**self.body, **refs, **changes})
        (self.root / 'references' / refs['extra_references'][0]['id']).write_bytes(b'modified')
        with self.assertRaises(ValueError):
            self.pairs.start({**self.body, **refs})
        self.batch_launch.assert_not_called()
        self.paid.assert_not_called()

    def test_unknown_submission_blocks_b_and_no_fallback_or_automatic_repost(self):
        self.pairs.start(self.body)
        batch, a, b = self.candidates(self.body['request_id'])
        self.http.side_effect = TimeoutError('dummy-offline-secret')
        self.workflow.run(a)
        self.assertEqual(a['stage'], 'error')
        self.assertTrue(a['submission_started'])
        self.assertFalse(self.pairs.release_second(batch))
        self.workflow.run(a)
        self.assertNotIn('dummy-offline-secret', json.dumps(self.pairs.public(batch)))
        self.assertEqual(b['stage'], 'queued')
        self.http.assert_called_once()
        self.paid.assert_called_once_with('song')

    def test_video_music_is_single_instrumental_without_stems_or_extra_calls(self):
        body = dict(request_id=str(uuid.uuid4()), prompt='弦乐推进', provider='bailian')
        start_video_score_music(self.workflow, body)
        job = self.workflow.jobs[body['request_id']]
        self.workflow.run(job)
        self.assertEqual(job['stage'], 'ready', job.get('error'))
        self.assertEqual(job['provider'], 'bailian')
        self.assertTrue(job['instrumental'])
        self.assertNotIn('lyrics', self.requests[0]['input'])
        self.assertIsNone(native_lyrics.result(job))
        start_video_score_music(self.workflow, body)
        self.launch.assert_called_once()
        self.paid.assert_called_once_with('song')

    def test_no_music_credentials_never_switches_vendor(self):
        hs.os.environ.clear()
        with self.assertRaises(ValueError):
            self.flow.start(self.body)
        self.batch_launch.assert_not_called()
        self.paid.assert_not_called()
        self.http.assert_not_called()

    def test_interrupted_download_resumes_only_original_task_after_restart(self):
        body = dict(request_id=str(uuid.uuid4()), prompt='渐弱的弦乐声', provider='bailian')
        start_video_score_music(self.workflow, body)
        job = self.workflow.jobs[body['request_id']]

        def interrupted(request, timeout):
            if request.full_url.endswith('.mp3'):
                raise TimeoutError('temporary media failure')
            return self.respond(request, timeout)

        self.http.side_effect = interrupted
        self.workflow.run(job)
        self.assertEqual(job['stage'], 'error')
        self.assertFalse(job['download_ready'])
        self.assertEqual(job['task_id'], 'take-1')
        self.http.side_effect = self.respond
        self.http.reset_mock()
        with patch.object(w.STREAM, 'JOBS', {}):
            restored = w.Workflow()
            restored.recover()
            self.http.assert_not_called()
            saved = restored.jobs[job['id']]
            self.assertTrue(restored.public(saved)['can_resume'])
            with patch.object(restored, 'launch', side_effect=restored.run):
                resumed = restored.resume(saved['id'])
            self.assertEqual(resumed['stage'], 'ready')
            self.assertTrue(resumed['download_ready'])
            self.assertTrue(saved['task_id'] == 'take-1')
        self.assertEqual([call.args[0].get_method() for call in self.http.call_args_list], ['GET'] * 3)
        self.paid.assert_called_once_with('song')

    def original(self):
        source = str(uuid.uuid4())
        path = w.RUNS / source / 'complete.mp3'
        path.parent.mkdir()
        path.write_bytes(self.mp3)
        self.workflow.jobs[source] = dict(id=source, title='透明夏夜', download_ready=True, origin='dual_generation')
        return dict(request_id=str(uuid.uuid4()), source_id=source, consent=True, kind='lyrics',
                    original_line='月光', replacement_line='星光', start=1.23, end=7.45)

    def test_edit_preserves_source_idempotency_and_time_range(self):
        body = self.original()
        result = music_edits.start(self.workflow, body)
        self.assertEqual(result['origin'], 'music_edit')
        self.assertEqual(music_edits.start(self.workflow, body)['id'], result['id'])
        with self.assertRaises(RuntimeError):
            music_edits.start(self.workflow, {**body, 'replacement_line': '水光'})
        self.launch.assert_called_once()
        job = self.workflow.jobs[result['id']]
        self.workflow.run(job)
        self.assertEqual(job['stage'], 'awaiting_selection', job.get('error'))
        sent = self.requests[0]['input']
        self.assertIn('00:01.23', sent['prompt'])
        self.assertIn('00:07.45', sent['prompt'])
        self.assertIn('星光', sent['prompt'])
        self.assertEqual(len(sent['ref_audios']), 1)
        self.assertNotIn('lyrics', sent)
        self.assertNotEqual(body['source_id'], result['id'])
        self.assertEqual((w.RUNS / body['source_id'] / 'complete.mp3').read_bytes(), self.mp3)
        self.assertTrue(music_edits.start(self.workflow, body)['download_ready'])
        self.paid.assert_called_once_with('song')

    def test_edit_consent_and_bounds_and_instrumental_options(self):
        body = self.original()
        for changes in ({'start': -1}, {'end': 12}, {'start': True}, {'start': float('nan')},
                        {'end': 1.23}, {'end': 1.231}, {'consent': False}, {'replacement_line': '月光'}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                music_edits.start(self.workflow, {**body, **changes})
        self.workflow.jobs[body['source_id']]['instrumental'] = True
        with self.assertRaises(ValueError):
            music_edits.start(self.workflow, body)
        self.launch.assert_not_called()
        self.paid.assert_not_called()
        music_edits.start(self.workflow, {**body, 'kind': 'arrangement', 'instruction': '加一层弦乐'})
        self.assertTrue(self.workflow.jobs[body['request_id']]['instrumental'])


if __name__ == '__main__':
    unittest.main()
