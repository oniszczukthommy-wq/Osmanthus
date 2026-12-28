"""Offline HappyShrimp protocol, billing and recovery tests with synthetic media."""

import base64
from contextlib import contextmanager
import io
import json
from pathlib import Path
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import uuid

import numpy as np
import soundfile as sf

import happyshrimp as hs


class _Response(io.BytesIO):
    status = 200

    def __init__(self, value):
        body = value if isinstance(value, bytes) else json.dumps(value).encode()
        super().__init__(body)
        self.headers = {'Content-Length': str(len(body))}


class _Stream:
    def __init__(self, root):
        self.ROOT = root
        self.LOCK = threading.RLock()

    def persist(self, job):
        folder = self.ROOT / 'runs' / job['id']
        folder.mkdir(parents=True, exist_ok=True)
        (folder / 'state.json').write_text(json.dumps(job), encoding='utf8')

    def event(self, job, kind, **fields):
        job['events'].append({'type': kind, **fields})
        self.persist(job)


class HappyShrimpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        samples = np.random.default_rng(123).normal(0, .08, size=(44100 * 11, 2))
        wav, mp3 = io.BytesIO(), io.BytesIO()
        sf.write(wav, samples, 44100, format='WAV')
        sf.write(mp3, samples, 44100, format='MP3', compression_level=0, bitrate_mode='CONSTANT')
        cls.wav, cls.mp3 = wav.getvalue(), mp3.getvalue()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.stream = _Stream(self.root)
        self.job = {'id': str(uuid.uuid4()), 'created_at': time.time(), 'status': 'pending',
                    'submission_started': False, 'download_ready': False, 'events': [],
                    'title': '窗前', 'prompt': '夜晚的城市', 'lyrics': '落雨', 'model': hs.MODEL}
        self.folder = self.root / 'runs' / self.job['id']
        self.stream.persist(self.job)
        self.env = {'BAILIAN_MUSIC_API_KEY': 'dummy-test-key', 'BAILIAN_MUSIC_WORKSPACE_ID': 'ws-123'}
        self.patch('os', SimpleNamespace(environ=self.env))
        self.patch('time', SimpleNamespace(time=time.time, sleep=lambda seconds: None))
        self.calls = []
        self.charges = []
        self.patch('_open', self.fake_open)
        self.patch('paid_call', self.reserve)
        self.id = str(uuid.uuid4())
        self.output = {'task_id': self.id, 'task_status': 'SUCCEEDED',
                       'raw_audio_url': 'https://bucket.oss-cn-beijing.aliyuncs.com/music.wav?signature=demo',
                       'audio_url': 'https://bucket.oss-cn-beijing.aliyuncs.com/music.mp3?signature=demo',
                       'lyrics': '补全歌词', 'timed_lyrics': [
                           {'text': '落雨', 'start_ms': 321, 'end_ms': 1500, 'estimated': False, 'confidence': 1.0}]}
        self.usage = {'song_count': 1, 'output_audio_duration': 9.0, 'ref_audio_count': 0}
        self.replies = [{'output': {'task_id': self.id}},
                        {'output': self.output, 'usage': self.usage}, self.wav, self.mp3]

    def patch(self, name, value):
        p = patch.object(hs, name, value)
        self.addCleanup(p.stop)
        return p.start()

    @contextmanager
    def reserve(self, category):
        self.charges.append(category)
        yield

    def fake_open(self, request, timeout):
        self.calls.append(request)
        response = self.replies.pop(0)
        if isinstance(response, Exception):
            raise response
        return _Response(response)

    def saved(self):
        state = (self.folder / 'state.json').read_text(encoding='utf8')
        for forbidden in ('dummy-test-key', 'signature=demo', 'base64,', 'ws-123'):
            self.assertNotIn(forbidden, state)
        return json.loads(state)

    def test_async_job_uses_one_charge_private_download_and_decoded_duration(self):
        self.replies[1:1] = [TimeoutError('dummy-test-key'),
                             {'output': {'task_id': self.id, 'task_status': 'RUNNING'}}]
        hs.worker(self.job, self.stream)
        self.assertEqual(self.charges, ['song'])
        self.assertEqual([r.get_method() for r in self.calls], ['POST', 'GET', 'GET', 'GET', 'GET', 'GET'])
        create = self.calls[0]
        base = 'https://ws-123.cn-beijing.maas.aliyuncs.com'
        self.assertEqual(create.full_url, base + '/api/v1/services/aigc/music-generation/music-synthesis')
        self.assertEqual(create.get_header('X-dashscope-async'), 'enable')
        self.assertEqual(self.calls[1].full_url, base + '/api/v1/tasks/' + self.id)
        self.assertEqual(json.loads(create.data), {'model': 'happyshrimp-2.0', 'input': {
            'prompt': '夜晚的城市', 'title': '窗前', 'lyrics': '落雨'}})
        for req in self.calls[:-2]:
            self.assertEqual(req.get_header('Authorization'), 'Bearer dummy-test-key')
        for req in self.calls[-2:]:
            self.assertFalse(req.has_header('Authorization'))
        saved = self.saved()
        self.assertTrue(saved['download_ready'])
        self.assertEqual(saved['timed_lyrics'], self.output['timed_lyrics'])
        self.assertEqual(saved['lyrics'], '落雨')
        self.assertEqual(saved['music_usage'], self.usage)
        self.assertAlmostEqual(saved['duration_seconds'], 11, places=2)
        self.assertEqual((self.folder / 'complete.mp3').read_bytes(), self.mp3)
        self.assertEqual((self.folder / 'original.wav').read_bytes(), self.wav)
        hs.worker(saved, self.stream)
        self.assertEqual(len(self.calls), 6)

    def test_instrumental_does_not_submit_or_inject_lyrics(self):
        self.job.update(lyrics='', instrumental=True)
        hs.worker(self.job, self.stream)
        self.assertNotIn('lyrics', json.loads(self.calls[0].data)['input'])
        self.assertNotIn('timed_lyrics', self.saved())
        self.assertEqual(self.job['lyrics'], '')

    def test_edit_only_sends_verified_local_source_and_accepts_output_lyrics(self):
        source = str(uuid.uuid4())
        path = self.folder.parent / source
        path.mkdir()
        (path / 'complete.mp3').write_bytes(self.mp3)
        self.job.update(lyrics='', music_edit={'source_id': source, 'kind': 'lyrics', 'start': 2, 'end': 5})
        hs.worker(self.job, self.stream)
        sent = json.loads(self.calls[0].data)['input']
        self.assertNotIn('lyrics', sent)
        self.assertEqual(sent['ref_audios'][0]['tags'], ['完整歌曲'])
        self.assertEqual(base64.b64decode(sent['ref_audios'][0]['url'].split(',')[1]), self.mp3)
        self.assertEqual(self.saved()['lyrics'], '补全歌词')

    def test_ordered_references_require_explicit_consent(self):
        refs = []
        for mode, file, ext in (('melody', self.wav, 'wav'), ('style', self.mp3, 'mp3'), ('vocal', self.wav, 'wav')):
            ref = hs.reference_audio.stage(self.root, io.BytesIO(file), len(file), '音乐.' + ext, 'bailian')
            refs.append(dict(ref, provider='bailian', mode=mode, authorized=True))
        self.job.update(reference=refs[0], extra_references=refs[1:])
        refs[2]['authorized'] = False
        hs.worker(self.job, self.stream)
        self.assertFalse(self.calls or self.charges)
        refs[2]['authorized'] = True
        hs.worker(self.job, self.stream)
        sent = json.loads(self.calls[0].data)['input']['ref_audios']
        self.assertEqual([ref['tags'] for ref in sent], [['旋律'], ['风格'], ['音色']])
        self.assertTrue(sent[0]['url'].startswith('data:audio/wav;base64,'))
        self.assertEqual(base64.b64decode(sent[1]['url'].split(',')[1]), self.mp3)
        self.saved()

    def test_reject_extra_reference_invalid_source_and_oversize_input_before_billing(self):
        for fields in ({'music_edit': {'source_id': '../other'}}, {'prompt': '长' * 5001},
                       {'extra_references': [{}, {}, {}]}, {'title': '长' * 51},
                       {'reference': {'provider': 'yinchao', 'authorized': True, 'mode': 'style'}},
                       {'lyrics': '词' * 5001}, {'model': 'v4.5'}):
            job = dict(self.job, **fields)
            hs.worker(job, self.stream)
            self.assertEqual(job['status'], 'error')
            self.assertFalse(self.calls or self.charges)

    def test_no_post_after_ambiguous_submission(self):
        persisted = []
        def drop(request, timeout):
            self.calls.append(request)
            persisted.append(self.saved()['submission_started'])
            raise TimeoutError('dummy-test-key')
        self.patch('_open', drop)
        hs.worker(self.job, self.stream)
        pending = self.saved()
        self.assertIn('不确定', pending['error'])
        hs.worker(pending, self.stream)
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(len(self.charges), 1)
        self.assertEqual(persisted, [True])

    def test_submission_evidence_is_not_permission_to_retry(self):
        for fields in ({'task_id': '../old'}, {'events': [{'type': 'submitted'}]},
                       {'submission_started': None}, {'status': 'done'}, {'provider': 'yinchao'}):
            job = dict(self.job, **fields)
            hs.worker(job, self.stream)
            self.assertTrue(job['error'])
        self.assertFalse(self.calls or self.charges)

    def test_timeout_keeps_task_and_can_resume_after_restart(self):
        self.patch('_MAX_POLLS', 1)
        self.replies[1:1] = [{'output': {'task_id': self.id, 'task_status': 'PENDING'}}]
        self.job['status'] = 'lyrics'
        hs.worker(self.job, self.stream)
        saved = self.saved()
        self.assertEqual(saved['task_id'], self.id)
        self.assertIn('超时', saved['error'])
        hs.worker(saved, self.stream)
        self.assertTrue(self.saved()['download_ready'])
        self.assertEqual(self.charges, ['song'])

    def test_limit_rejection_prevents_submission_without_invalidating_approval(self):
        def reject(category):
            raise hs.PaidUsageError('本次未扣费')
        self.patch('paid_call', reject)
        hs.worker(self.job, self.stream)
        self.assertFalse(self.saved()['submission_started'])
        self.assertFalse(self.calls)
        self.assertIn('未扣费', self.job['error'])

    def test_expired_download_recovers_by_task_id_only(self):
        self.replies[-1] = b'not mp3'
        hs.worker(self.job, self.stream)
        saved = self.saved()
        self.assertTrue(saved['download_error'])
        self.assertFalse(saved['download_ready'])
        self.assertFalse((self.folder / 'complete.mp3').exists())
        self.assertEqual(saved['task_id'], self.id)
        self.env['BAILIAN_MUSIC_WORKSPACE_ID'] = 'ws-other'
        hs.worker(saved, self.stream)
        self.assertEqual(len(self.calls), 4)
        self.env['BAILIAN_MUSIC_WORKSPACE_ID'] = 'ws-123'
        self.replies = [{'output': self.output}, self.wav, self.mp3]
        hs.worker(saved, self.stream)
        self.assertTrue(self.saved()['download_ready'])
        self.assertEqual(self.job['music_usage'], self.usage)
        self.assertEqual([r.get_method() for r in self.calls[4:]], ['GET'] * 3)
        self.assertEqual(self.charges, ['song'])

    def test_provider_terminal_failure_and_sensitive_exception(self):
        self.output.update(task_status='FAILED', message='dummy-test-key')
        hs.worker(self.job, self.stream)
        self.assertIn({'type': 'provider_status', 'status': 'fail'}, self.saved()['events'])
        self.assertFalse(self.job['download_ready'])
        self.assertEqual(len(self.calls), 2)

    def test_reply_must_belong_to_original_task(self):
        self.output.update(task_id='wrong-job')
        hs.worker(self.job, self.stream)
        self.assertFalse(self.saved()['download_ready'])
        self.assertEqual(len(self.calls), 2)

    def test_configuration_fallback_and_untrusted_media_urls(self):
        self.assertTrue(hs.configured())
        self.env['BAILIAN_MUSIC_WORKSPACE_ID'] = 'evil.example'
        self.assertFalse(hs.configured())
        self.env.clear()
        self.env.update(DASHSCOPE_API_KEY='test-alias', DASHSCOPE_WORKSPACE_ID='ws-backup')
        self.assertTrue(hs.configured())
        for link in ('https://other.example/file', 'http://a.aliyuncs.com/1', 'https://a.aliyuncs.com:8080/file',
                     'https://u:pw@a.aliyuncs.com/1', 'https://a.aliyuncs.com.evil.test/1',
                     'https://a.aliyuncs.com/bad\nHeader', 'file:///tmp/audio'):
            with self.assertRaises(hs._Problem):
                hs._media_request(link)


if __name__ == '__main__':
    unittest.main()
