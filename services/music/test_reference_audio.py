"""Offline end-to-end proof from signed-off lyrics to two reference submissions."""

from contextlib import closing
import io
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
import uuid
from unittest.mock import patch

import numpy as np
import soundfile as sf

import create_flow
import generation_drafts
import generation_pairs
import reference_audio as ref
import workflow as w


def sample(codec='WAV'):
    data = io.BytesIO()
    sf.write(data, np.sin(np.arange(4410) * 0.1) * 0.3, 44100, format=codec)
    return data.getvalue()


class ReferenceTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(w.STREAM, 'ROOT', self.root))
        self.enterContext(patch.object(w.STREAM, 'JOBS', {}))
        self.enterContext(patch.object(w, 'RUNS', self.root / 'runs'))
        self.enterContext(
            patch.dict(
                os.environ,
                {
                    'YINCHAO_API_KEY': 'TEST-SECRET',
                    'MUSIC_PAID_USAGE_DB': str(self.root / 'usage.db'),
                    'MUSIC_SONG_DAILY_LIMIT': '6',
                },
            )
        )
        w.RUNS.mkdir()
        self.work = w.Workflow()
        self.pairs = generation_pairs.GenerationPairs(self.work, self.root / 'batches')
        self.drafts = generation_drafts.GenerationDrafts(self.pairs, self.root / 'drafts')
        self.enterContext(patch.object(self.drafts, 'launch'))
        self.launch = self.enterContext(patch.object(self.pairs, 'launch_draft'))
        self.enterContext(patch.object(self.pairs, 'schedule_candidates'))
        self.network = self.enterContext(patch('urllib.request.build_opener')).return_value.open
        self.wav = sample()
        staged = ref.stage(self.root, io.BytesIO(self.wav), len(self.wav), '未公开的样曲.wav')
        self.reference = {**staged, 'similarity': 0.8, 'authorized': True}
        self.body = {
            'mode': 'advanced',
            'request_id': str(uuid.uuid4()),
            'lyrics': '我的新歌词',
            'style': '蓝调吉他',
            'reference': self.reference,
        }

    def test_real_audio_validation_and_consent(self):
        mp3 = sample('MP3')
        self.assertTrue(ref.stage(self.root, io.BytesIO(mp3), len(mp3), 'a.MP3')['id'].endswith('.mp3'))
        for data, size, name in [
            (b'', 0, 'a.mp3'),
            (self.wav, len(self.wav), 'a.mp3'),
            (mp3, len(mp3), 'a.wav'),
            (b'fake', 4, 'a.wav'),
            (mp3, ref.MAX_BYTES + 1, 'a.mp3'),
            (mp3, len(mp3) + 1, 'a.mp3'),
        ]:
            with self.assertRaises(ValueError):
                ref.stage(self.root, io.BytesIO(data), size, name)
        for change in (
            {'authorized': False},
            {'authorized': 1},
            {'similarity': 0.5},
            {'id': '../private.wav'},
        ):
            with self.assertRaises(ValueError):
                create_flow.fields({**self.body, 'reference': {**self.reference, **change}})
        for change in ({'instrumental': True, 'lyrics': ''}, {'lyrics': '词' * 3001}, {'style': '曲' * 960}):
            with self.assertRaises(ValueError):
                create_flow.fields({**self.body, **change})
        self.network.assert_not_called()

    def ready(self):
        fields = create_flow.fields(self.body)[1]
        initial = self.drafts.start(fields)
        self.assertEqual(self.drafts.start(fields)['id'], initial['id'])
        with self.assertRaises(RuntimeError):
            self.drafts.start({**fields, 'reference': {**self.reference, 'similarity': 1.5}})
        draft = self.drafts.read(initial['id'])
        self.drafts.run(draft)
        updated = self.drafts.update(initial['id'], {'version': 1, 'lyrics': '修改后的原创歌词'})
        self.assertEqual(updated['reference']['name'], self.reference['name'])
        self.network.assert_not_called()
        self.launch.assert_not_called()
        return updated['id'], {k: updated[k] for k in ('version', 'fingerprint')}

    def candidates(self):
        identifier, approval = self.ready()
        first = self.drafts.confirm(identifier, approval)
        second = self.drafts.confirm(identifier, approval)
        self.assertEqual(first['batch']['id'], second['batch']['id'])
        self.launch.assert_called_once()
        batch = self.pairs.read(first['batch']['id'])
        self.pairs.draft(batch)
        return [self.work.jobs[i] for i in batch['candidate_ids'].values()]

    def test_replaced_file_blocks_approval(self):
        identifier, approval = self.ready()
        (self.root / 'references' / self.reference['id']).write_bytes(b'invalid')
        with self.assertRaisesRegex(ValueError, '已变化'):
            self.drafts.confirm(identifier, approval)
        self.assertEqual(self.drafts.read(identifier)['stage'], 'ready')
        self.network.assert_not_called()

    def test_approval_pair_transport_and_idempotent_polling(self):
        upload_id = str(uuid.uuid4())
        urls, bodies = [], []

        def provider(req, **kwargs):
            self.assertEqual(req.get_header('Authorization'), 'Bearer TEST-SECRET')
            urls.append(req.full_url)
            if req.full_url == ref.UPLOAD:
                self.assertIn(b'name="upload_type"\r\n\r\nreference', req.data)
                self.assertIn(self.wav, req.data)
                self.assertNotIn(self.reference['name'].encode(), req.data)
                response = {'id': upload_id}
            elif req.get_method() == 'POST':
                bodies.append(json.loads(req.data))
                response = {'id': str(uuid.uuid4())}
            else:
                response = {
                    'choices': [
                        {'status': 'done', 'duration': 12, 'audio_url': 'https://example.invalid/test.mp3'}
                    ]
                }
            return io.BytesIO(json.dumps(response).encode())

        self.network.side_effect = provider
        jobs = self.candidates()
        self.assertEqual(len(jobs), 2)
        with patch.object(w.STREAM, 'finish_download'):
            for job in jobs:
                w.STREAM.worker(job)
                self.assertEqual(job['status'], 'done', job.get('error'))
                job['status'] = 'pending'
                w.STREAM.worker(job)
        self.assertEqual(urls.count(ref.UPLOAD), 1)
        self.assertEqual(len(bodies), 2)
        for body in bodies:
            self.assertEqual(body['model'], 'v3.5')
            self.assertEqual(body['task_type'], 'reference')
            self.assertEqual(body['lyric'], '修改后的原创歌词')
            self.assertEqual(body['similarity'], 0.8)
            self.assertEqual(body['reference_audio'], {'audio_type': 'upload_id', 'audio_content': upload_id})
            self.assertEqual(body['n'], 1)
        self.assertNotEqual(bodies[0]['prompt'], bodies[1]['prompt'])
        with closing(sqlite3.connect(self.root / 'usage.db')) as db:
            self.assertEqual(
                db.execute("SELECT COUNT(*) FROM attempts WHERE category='song'").fetchone()[0], 2
            )
        for path in self.root.rglob('*.json'):
            self.assertNotIn('TEST-SECRET', path.read_text(encoding='utf-8'))

    def test_spent_quota_never_uploads(self):
        first, _ = self.candidates()
        with patch.dict(os.environ, {'MUSIC_SONG_DAILY_LIMIT': '0'}):
            w.STREAM.worker(first)
        self.network.assert_not_called()
        self.assertFalse(first['submission_started'])

    def test_uncertain_upload_cannot_trigger_paid_fallback(self):
        first, second = self.candidates()
        self.network.side_effect = TimeoutError('TEST-SECRET')
        self.work.run(first)
        self.assertEqual(first['stage'], 'error')
        self.assertNotIn('TEST-SECRET', first['error'])
        self.assertTrue(generation_pairs.second_waits_for_first_result(first, second))
        self.work.run(first)
        self.network.assert_called_once()


if __name__ == '__main__':
    unittest.main()
