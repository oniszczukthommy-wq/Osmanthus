"""Local score queue contracts. Synthetic tones, FFmpeg and an offline fake transcriber."""
import concurrent.futures
import hashlib
import io
import json
import math
from pathlib import Path
import shutil
import struct
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import uuid
import wave

import staff_jobs as staff
from project import save_json


def tone(seconds=2):
    data = io.BytesIO()
    with wave.open(data, 'wb') as audio:
        audio.setparams((1, 2, 8000, 0, 'NONE', ''))
        audio.writeframes(b''.join(struct.pack('<h', int(6900 * math.sin(i * math.tau * 440 / 8000)))
                                   for i in range(int(8000 * seconds))))
    return data.getvalue()


def upload(queue, data, **kwargs):
    return queue.upload(io.BytesIO(data), len(data), r'C:\music\小夜曲.WAV', kwargs)


def settled(queue, identifier):
    until = time.monotonic() + 15
    while time.monotonic() < until:
        job = queue.read(identifier)
        if job['stage'] in ('ready', 'error'):
            return job
        time.sleep(.02)
    raise AssertionError('score worker took too long')


def finish(folder):
    for name in ('score.pdf', 'score.mid', 'score.musicxml', 'piano.mp3', 'page-1.png'):
        (folder / name).write_bytes(b'rendered')
    return dict(duration=2, key='C大调', tempo=92, note_count=4, method='测试',
                pages=[{'file': 'page-1.png', 'start': 0., 'end': 2., 'measures': []}],
                debug='internal-only', id='untrusted')


class StaffJobTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = tone()

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.queue = staff.StaffJobs(self.root)
        self.addCleanup(self.wait)
        self.workflow = SimpleNamespace(jobs={})

    def wait(self):
        thread = self.queue.worker
        if thread:
            thread.join(timeout=10)

    def test_limits_and_untrusted_paths(self):
        for length, name in [(0, 'empty.wav'), (staff.MAX_BYTES + 1, 'huge.wav'),
                             (2, 'track.txt'), (10, 'partial.mp3')]:
            with self.assertRaises(ValueError):
                self.queue.upload(io.BytesIO(b'x'), length, name, {})
        for change in ({'bpm': 39}, {'bpm': 230}, {'transpose': -13}, {'meter': '1/0'},
                       {'bpm': True}, {'bpm': 44.5}, {'mode': 'other'}, {'title': 'x\ny'},
                       {'title': 'x' * 101}):
            with self.assertRaises(ValueError):
                upload(self.queue, self.data, **change)
        for body in ({}, {'source_job_id': '../bad'}, {'source_job_id': 'a', 'song_id': 'b'},
                     {'song_id': str(uuid.uuid4())}, {'song_id': '../bad'}):
            with self.assertRaises(ValueError):
                self.queue.start(body, self.workflow, None)
        self.assertEqual([], self.queue.list())
        self.assertFalse(any(path.is_dir() for path in self.queue.directory.iterdir()))

    def test_interrupted_work_is_visible_and_queued_work_recovers(self):
        interrupted, pending = [str(uuid.uuid4()) for _ in range(2)]
        for uid, stage in ((interrupted, 'decoding'), (pending, 'queued')):
            folder = self.queue.directory / uid
            folder.mkdir()
            save_json(folder / 'state.json', dict(id=uid, title='音乐', extension='.wav',
                                                  created_at=time.time(), stage=stage))
        with patch.object(staff, '_decode', return_value=2), patch.object(staff, '_pipeline', side_effect=finish):
            (self.queue.directory / pending / 'source.mp3').write_bytes(b'source')
            self.queue = staff.StaffJobs(self.root)
            self.assertEqual(settled(self.queue, pending)['stage'], 'ready')
            failed = settled(self.queue, interrupted)
            self.assertEqual(failed['stage'], 'error')
            self.assertIn('中断', failed['error'])

    def test_same_source_one_pending_job_updates_and_fifo(self):
        started, resume = threading.Event(), threading.Event()
        order = []

        def process(folder):
            order.append(json.loads((folder / 'options.json').read_text())['bpm'])
            notes = folder / 'transcription.json'
            if len(order) == 1:
                save_json(notes, dict(notes=[{'start': .05}], method='测试'))
            else:
                self.assertTrue(notes.exists())
            save_json(folder / 'progress.json', {'stage': 'engraving'})
            started.set()
            if not resume.wait(timeout=5):
                raise ValueError('超时')
            (folder / 'source.mp3').write_bytes(b'source')
            return finish(folder)

        with patch.object(staff, '_decode', return_value=2), patch.object(staff, '_pipeline', side_effect=process):
            second = staff.StaffJobs(self.root)
            try:
                with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                    a, b = list(pool.map(lambda q: upload(q, self.data), (self.queue, second)))
                self.assertEqual(a['id'], b['id'])
                self.assertTrue(started.wait(timeout=3))
                self.assertEqual(self.queue.read(a['id'])['stage'], 'engraving')
                c = upload(second, self.data, bpm='95')
                d = upload(self.queue, self.data, bpm=100)
                self.assertEqual((c['stage'], d['stage']), ('queued', 'queued'))
                with self.assertRaises(ValueError):
                    self.queue.asset(a['id'], 'score.pdf')
            finally:
                resume.set()
            self.assertEqual(settled(second, d['id'])['stage'], 'ready')
            self.assertTrue(self.queue.read(c['id'])['reused_transcription'])
            self.assertTrue(self.queue.read(d['id'])['reused_transcription'])
            self.assertEqual(order, [0, 95, 100])
            self.assertEqual(len(second.list()), 3)
            self.wait()
            worker = second.worker
            if worker:
                worker.join(timeout=5)

    def test_unknown_files_and_swapped_links_are_not_served(self):
        uid = str(uuid.uuid4())
        folder = self.queue.directory / uid
        folder.mkdir()
        preview = self.root / 'other.png'
        preview.write_bytes(b'other')
        result = finish(folder)
        save_json(folder / 'state.json', dict(result, id=uid, created_at=time.time(), stage='ready'))
        for filename in ('state.json', 'input.wav', 'analysis.wav', 'page-2.png', '../../other.png',
                         '..\\other.png', 'score.pdf:other'):
            with self.assertRaises(ValueError):
                self.queue.asset(uid, filename)
        self.assertEqual(self.queue.asset(uid, 'score.pdf'), folder / 'score.pdf')
        self.assertNotIn('debug', self.queue.read(uid))
        page = folder / 'page-1.png'
        page.unlink()
        try:
            page.symlink_to(preview)
        except OSError:
            self.skipTest('Cannot create symlinks on this host')
        with self.assertRaises(ValueError):
            self.queue.asset(uid, 'page-1.png')

    def test_public_record_strips_internal_fields_and_absolute_paths(self):
        page = dict(file='page-1.png', start=0, end=2, workdir='/tmp/private',
                    measures=[dict(number=1, x=.2, y=.1, path='/tmp/secret')])
        meta = dict(stage='ready', title='测试曲', pages=[page], music_duration=40,
                    debug='/tmp/output', extension='.wav', analysis_key='x')
        public = self.queue._public(meta)
        self.assertEqual(public, {'stage': 'ready', 'title': '测试曲', 'pages': [
            {'file': 'page-1.png', 'start': 0, 'end': 2,
             'measures': [{'number': 1, 'x': .2, 'y': .1}]}]})
        for path in ('/tmp/private/file', r'C:\Users\private\file'):
            message = self.queue._public(dict(stage='error', error='音频读取失败 ' + path))
            self.assertNotIn(path, message['error'])

    def test_generated_song_prefers_verified_project_vocal_and_reuses_snapshots(self):
        uid = str(uuid.uuid4())
        self.workflow.jobs[uid] = dict(id=uid, title='主唱', download_ready=True, provider='bailian',
                                       duration_seconds=2., music_usage={'output_audio_duration': 1.7})
        runs = self.root / 'workflow' / 'runs' / uid
        runs.mkdir(parents=True)
        (runs / 'complete.mp3').write_bytes(b'generated audio')
        data = self.root / 'projects' / uid / 'data'
        data.mkdir(parents=True)
        (data / 'vocals.wav').write_bytes(self.data)
        save_json(data / 'project.json', {'id': uid})
        digest = hashlib.sha256(self.data).hexdigest()
        save_json(data / 'preparation.json', {'project_id': uid, 'tracks': [
            {'id': 'vocals', 'file': 'vocals.wav', 'sha256': digest}]})
        seen = []

        def decode(folder, source, preview=True):
            seen.append((source.name, preview))
            if preview:
                (folder / 'source.mp3').write_bytes(b'source')
            return 2

        with patch.object(staff, '_decode', side_effect=decode), patch.object(staff, '_pipeline', side_effect=finish):
            first = self.queue.start({'song_id': uid}, self.workflow, None)
            job = settled(self.queue, first['id'])
            self.assertEqual(job['stage'], 'ready')
            self.assertEqual(seen, [('input.mp3', True), ('lead.wav', False)])
            meta = self.queue.directory / job['id'] / 'options.json'
            self.assertTrue(json.loads(meta.read_text())['isolated'])
            self.assertEqual(json.loads(meta.read_text())['music_duration'], 1.7)
            self.assertEqual((data / 'vocals.wav').read_bytes(), self.data)
            (data / 'vocals.wav').write_bytes(b'replaced')
            with self.assertRaises(ValueError):
                self.queue.start({'song_id': uid}, self.workflow, None)
            (runs / 'complete.mp3').unlink()
            other = self.queue.start({'source_job_id': job['id'], 'mode': 'piano'}, self.workflow, None)
            self.assertEqual(settled(self.queue, other['id'])['stage'], 'ready')
            revised = self.queue.directory / other['id'] / 'options.json'
            self.assertEqual(json.loads(revised.read_text())['music_duration'], 1.7)
            self.assertEqual(seen[-1], ('input.mp3', True))
            self.assertEqual(len(seen), 3)

    def test_music_duration_is_provider_bound_and_not_accepted_from_upload(self):
        job = dict(provider='bailian', duration_seconds=92.21)
        for music in (True, -1, '90', 90_000, 93, 40, float('nan')):
            self.assertIsNone(staff._music_duration(dict(job, music_usage={'output_audio_duration': music})))
        job['music_usage'] = {'output_audio_duration': 90.04}
        self.assertEqual(staff._music_duration(job), 90.04)
        self.assertIsNone(staff._music_duration(dict(job, provider='yinchao')))
        self.assertNotIn('music_duration', staff._options({'music_duration': 65.}, '本地文件'))

    def test_requantization_reuses_only_bound_unmodified_notes(self):
        seen = []

        def process(folder):
            analysis = folder / 'transcription.json'
            seen.append(analysis.exists())
            if not analysis.exists():
                save_json(analysis, dict(notes=[{'pitch': 64}], method='测试'))
            (folder / 'source.mp3').write_bytes(b'preview')
            return finish(folder)

        with patch.object(staff, '_decode', return_value=2), patch.object(staff, '_pipeline', side_effect=process):
            first = settled(self.queue, upload(self.queue, self.data)['id'])
            revised = self.queue.start({'source_job_id': first['id'], 'transpose': 1}, self.workflow, None)
            self.assertTrue(settled(self.queue, revised['id'])['reused_transcription'])
            different = upload(self.queue, self.data, mode='piano')
            self.assertFalse(settled(self.queue, different['id']).get('reused_transcription'))
            change = upload(self.queue, self.data, title='小夜曲第二版', meter='3/4')
            self.assertTrue(settled(self.queue, change['id'])['reused_transcription'])
            for job in (first, revised, change):
                cache = self.queue.directory / job['id'] / 'transcription.json'
                save_json(cache, dict(notes=[{'pitch': 63}], method='测试'))
            fresh = upload(self.queue, self.data, bpm=122)
            self.assertEqual(settled(self.queue, fresh['id'])['stage'], 'ready')
            self.assertEqual(seen, [False, True, False, True, False])

    def test_local_split_uses_uploaded_original(self):
        uid = str(uuid.uuid4())
        folder = self.root / 'projects' / uid
        (folder / 'data').mkdir(parents=True)
        save_json(folder / 'upload.json', {'id': uid, 'extension': '.wav'})
        save_json(folder / 'data/project.json', {'id': uid, 'title': '原曲'})
        source = folder / 'upload.wav'
        source.write_bytes(self.data)
        split = SimpleNamespace(source=lambda _: source)
        with patch.object(staff, '_decode', side_effect=ValueError('停止测试')):
            job = self.queue.start({'song_id': uid}, self.workflow, split)
            self.assertEqual(settled(self.queue, job['id'])['stage'], 'error')
            self.assertEqual(job['title'], '原曲')
            self.assertEqual((self.queue.directory / job['id'] / 'input.wav').read_bytes(), self.data)

    @unittest.skipUnless(shutil.which('ffmpeg'), 'needs FFmpeg')
    def test_real_ffmpeg_and_external_worker_cache_transpose_and_retry(self):
        fake = self.root / 'worker.py'
        fake.write_text('''import argparse,json,wave
from pathlib import Path
parser=argparse.ArgumentParser()
parser.add_argument('--folder',type=Path)
d=parser.parse_args().folder
with wave.open(str(d/'analysis.wav'),'rb') as wav:
    assert (wav.getnchannels(),wav.getframerate(),wav.getsampwidth())==(2,44100,2)
cfg=json.loads((d/'options.json').read_text())
if cfg['transpose']==0:
    (d/'result.json').write_text(json.dumps(dict(error='先选调号')))
    raise SystemExit(1)
for f in ('score.pdf','score.mid','score.musicxml','piano.mp3','page-1.png'):
    (d/f).write_bytes(b'rendered')
(d/'result.json').write_text(json.dumps(dict(tempo=96,duration=2,note_count=3,pages=[dict(file='page-1.png')])))
''', encoding='utf-8')
        with patch.object(staff, 'SCRIPT', fake):
            failed = settled(self.queue, upload(self.queue, self.data)['id'])
            self.assertEqual(failed['error'], '先选调号')
            job = self.queue.start({'source_job_id': failed['id'], 'transpose': 2}, self.workflow, None)
            ready = settled(self.queue, job['id'])
            self.assertEqual(ready['stage'], 'ready')
            self.assertEqual(ready['title'], '小夜曲')
            path = self.queue.asset(job['id'], 'source.mp3')
            self.assertGreater(path.stat().st_size, 1000)
            cached = upload(self.queue, self.data, transpose='2')
            self.assertEqual(cached['id'], job['id'])
            path.unlink()
            replacement = upload(self.queue, self.data, transpose=2)
            self.assertNotEqual(replacement['id'], cached['id'])
            self.assertEqual(settled(self.queue, replacement['id'])['stage'], 'ready')

    @unittest.skipUnless(shutil.which('ffmpeg'), 'needs FFmpeg')
    def test_invalid_and_too_short_audio_never_reach_models(self):
        with patch.object(staff, '_pipeline') as pipeline:
            for bad in (b'playlist', tone(.2)):
                self.assertEqual(settled(self.queue, upload(self.queue, bad)['id'])['stage'], 'error')
            pipeline.assert_not_called()


if __name__ == '__main__':
    unittest.main()
