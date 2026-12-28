"""Exercise the score API on a disposable song without launching a model."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / 'services/music'))
import scores
from project import save_json
from test_project_storage import fixture


class ScoreJobTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.enterContext(patch.object(scores, 'ROOT', root))
        self.enterContext(patch.object(scores, 'JOBS', root / 'score-jobs'))
        self.launch = self.enterContext(patch.object(scores.subprocess, 'Popen'))
        self.launch.return_value.poll.return_value = None
        self.project = fixture(root / 'data')
        self.before = self.project.file.read_bytes()
        source = self.project.directory / 'preparation.json'
        generation = str(uuid.uuid4())
        run = root / 'workflow/runs' / generation
        run.mkdir(parents=True)
        save_json(run / 'state.json', {'lyrics': '[Verse]\n晨光'})
        save_json(source, {**json.loads(source.read_bytes()), 'generation_job_id': generation})
        self.manager = scores.Scores()
        self.body = {'project_id': self.project.state['id'], 'request_id': str(uuid.uuid4())}
        self.job = self.manager.start(self.project, self.body)['id']

    def tearDown(self):
        self.assertEqual(self.project.file.read_bytes(), self.before)

    def test_reuse_pending_job_only_for_the_same_song(self):
        self.manager.start(self.project, self.body)
        another = self.manager.start(self.project, {**self.body, 'request_id': str(uuid.uuid4())})
        self.assertEqual(another['id'], self.job)
        with self.assertRaises(ValueError):
            self.manager.start(self.project, {**self.body, 'project_id': str(uuid.uuid4())})
        with self.assertRaises(ValueError):
            self.manager.start(self.project, {**self.body, 'request_id': '../other'})
        self.launch.assert_called_once()

    def test_recover_job_and_serve_only_verified_files(self):
        folder = scores.JOBS / self.job
        state = self.manager.read(self.job)
        state.update(stage='ready', summary={'note_count': 2}, files={'score.json': 'invalid'})
        save_json(folder / 'state.json', state)
        recovered = scores.Scores()
        for name in ('state.json', 'score.json'):
            with self.subTest(name=name), self.assertRaises(ValueError):
                recovered.asset(self.job, name)
        asset = folder / 'score.json'
        asset.write_bytes(b'{}')
        with self.assertRaises(ValueError):
            recovered.asset(self.job, asset.name)
        context, _ = scores.source_context(self.project.directory)
        notes = [{'id': f'n{i}', 'midi': 60 + 2 * i, 'lyric_index': i, 'start_seconds': i,
                  'end_seconds': i + 1, 'start_beats': i * 2, 'end_beats': (i + 1) * 2}
                 for i in range(2)]
        save_json(asset, {**context, 'duration_seconds': 2, 'notes': notes,
                          'lyrics_characters': [{'char': char, 'index': i} for i, char in enumerate('晨光')]})
        state['files'][asset.name] = hashlib.sha256(asset.read_bytes()).hexdigest()
        save_json(folder / 'state.json', state)
        self.assertEqual(recovered.asset(self.job, asset.name), asset)
        self.assertEqual(scores.Scores().latest(self.project.directory)['stage'], 'ready')

    def test_source_ignores_mixer_controls_and_reports_lost_worker(self):
        context, _ = scores.source_context(self.project.directory)
        self.assertTrue({'revision', 'gain_db', 'muted', 'tracks', 'fingerprint'}.isdisjoint(context))
        self.assertEqual(context['basis'], 'original_complete_lead_vocal')
        state = self.manager.read(self.job)
        state.update(stage='transcribing', pid=1234)
        with patch.object(scores, 'check_process', side_effect=ProcessLookupError):
            self.assertEqual(self.manager.public(state)['stage'], 'interrupted')


if __name__ == '__main__':
    unittest.main()
