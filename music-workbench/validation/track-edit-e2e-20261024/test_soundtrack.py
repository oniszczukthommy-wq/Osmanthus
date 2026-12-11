"""Exercise real on-disk soundtrack projects, local rendering and portable exports.

Only the loopback material lookup is replaced with a synthetic local clip.
The tests never start the application server or read the user's library.
"""

from __future__ import annotations

from copy import deepcopy
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch
import zipfile

import numpy as np
import soundfile as sf

import p2_video
from runtime_support import media_binary
import soundtrack
from soundtrack import BASE, NAMES, SR, Soundtracks, uid


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def door(at):
    return dict(id=uid(), kind='door', time=at, gain=0.87, mute=False, source='manual')


class LocalRequest:
    def __init__(self, body, **headers):
        raw = json.dumps(body, ensure_ascii=False).encode()
        self.rfile = io.BytesIO(raw)
        self.headers = {'Content-Length': str(len(raw)), 'X-Osmanthus-Edit': '1', **headers}
        self.close_connection = False

    def json(self, status, value):
        return status, value


class SoundtrackVersions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.source = Path(temp.name) / '本地试片.mp4'
        subprocess.run(
            [
                media_binary('ffmpeg'),
                '-nostdin',
                '-v',
                'error',
                '-f',
                'lavfi',
                '-i',
                'testsrc2=size=192x108:rate=30:duration=2',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=217:sample_rate=48000:duration=2',
                '-c:v',
                'libx264',
                '-pix_fmt',
                'yuv420p',
                '-c:a',
                'aac',
                '-shortest',
                cls.source,
            ],
            timeout=25,
            check=True,
        )
        cls.source_hash = digest(cls.source)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.app = Soundtracks(self.root, None, 0)
        self.key = uid()
        self.material = dict(id=self.key, name='本地试片.mp4')

        def local(port, ref, directory, video):
            self.assertTrue(video)
            self.assertEqual(ref, self.material)
            file = directory / 'input.mp4'
            shutil.copyfile(self.source, file)
            return file

        with patch.object(soundtrack, 'material_file', side_effect=local) as fetch:
            self.s = self.app.open(self.material)
            fetch.assert_called_once()
        self.folder = self.app.folder(self.key)
        self.revision = self.s['revision']
        self.assertEqual(self.s, self.app.read(self.key))
        self.assertEqual(self.s['duration'], 2)
        self.assertEqual(self.s['title'], '本地试片')
        self.assertEqual(self.s['exports'], [])

    def tearDown(self):
        self.assertEqual(digest(self.source), self.source_hash)

    def change(self, **updates):
        config = dict(self.s['config'], **updates)
        self.s = self.app.save(self.key, dict(revision=self.s['revision'], config=config))
        self.assertEqual(self.s, self.app.read(self.key))

    def export(self):
        old = self.s
        response = self.app.export(self.key, dict(revision=old['revision']))
        self.s = self.app.read(self.key)
        self.assertEqual(response['project'], self.app.public(self.s))
        self.assertEqual(response['export']['config'], old['config'])
        return response['export']['id']

    def file(self, eid, name):
        return self.app.file(self.s, ['exports', eid, name])

    def reopen(self):
        self.app = Soundtracks(self.root, None, 0)
        with patch.object(soundtrack, 'material_file', side_effect=AssertionError('already cached')):
            loaded = self.app.open(self.material)
        self.assertEqual(loaded, self.s)
        self.s = loaded

    def test_switch_picture_grid_does_not_edit_original_or_events(self):
        before = self.s
        self.change(reference=False, bpm=96, style='warm')
        self.assertEqual(self.s['config']['events'], before['config']['events'])
        self.assertEqual(self.s['config']['original'], before['config']['original'])
        self.assertFalse(self.s['config']['reference'])
        self.reopen()
        self.assertEqual(self.app.undo(self.key, {'revision': self.s['revision']})['config'], before['config'])
        with self.assertRaises(ValueError):
            soundtrack.clean_config(dict(before['config'], reference='no'), before)

    def test_local_open_saved_settings_preview_and_reopen(self):
        self.assertEqual([row['id'] for row in self.app.library()], [self.key])
        self.assertTrue(self.s['meta']['has_audio'])
        self.assertLessEqual(len(self.s['analysis']['cues']), 24)
        self.assertEqual(len(self.s['controls']['zoom']), 60)
        self.assertFalse(p2_video.probe(self.app.file(self.s, ['video']))['has_audio'])
        original = self.app.file(self.s, ['original'])
        original_hash = digest(original)
        previous = self.app.file(self.s, ['mix', self.s['preview']])
        self.assertEqual(sf.info(previous).frames, 2 * SR)
        self.change(events=[door(0.31)], bpm=128.0, duck=False, style='pulse')
        self.assertEqual(self.s['revision'], self.revision + 1)
        current = self.app.file(self.s, ['mix', self.s['preview']])
        self.assertTrue(previous.is_file())
        self.assertNotEqual(digest(current), digest(previous))
        self.assertAlmostEqual(self.s['beats'][1] - self.s['beats'][0], 60 / 128, places=5)
        self.assertNotIn('assets', self.app.public(self.s))
        self.assertNotIn('cache', self.app.public(self.s))
        self.reopen()
        self.assertEqual(self.s['config']['events'][0]['time'], 0.31)
        saved = deepcopy(self.s)
        self.change()
        self.assertEqual(self.s, saved)
        self.change(mode='mix', zoom=0.83, light=0.72)
        self.assertEqual(self.s['preview'], saved['preview'])
        self.assertGreater(max(self.s['controls']['zoom']), 1)
        self.reopen()
        self.assertEqual(digest(original), original_hash)

    def test_export_across_seconds_moves_only_effects_and_mix_wav_hashes(self):
        event = door(0.2)
        self.change(events=[event], duck=True)
        first = self.export()
        old = {name: digest(self.file(first, name + '.wav')) for name in NAMES}
        old_film = digest(self.file(first, 'film.mp4'))
        old_zip = digest(self.file(first, 'tracks.zip'))
        # FLOAT WAV encoders may store the current second in their PEAK chunk.
        # Comparing only decoded samples or exporting within one second hides that issue.
        time.sleep(1.03)
        self.change(events=[dict(event, time=1.12)])
        second = self.export()
        self.assertNotEqual(first, second)
        self.assertEqual(len(self.s['exports']), 2)
        new = {name: digest(self.file(second, name + '.wav')) for name in NAMES}
        for name in NAMES:
            self.assertEqual(digest(self.file(first, name + '.wav')), old[name])
            self.assertEqual(old[name] == new[name], name in ('original', 'music'), name)
        self.assertEqual(digest(self.file(first, 'film.mp4')), old_film)
        self.assertEqual(digest(self.file(first, 'tracks.zip')), old_zip)
        first_fx = soundtrack.read_audio(self.file(first, 'effects.wav'))
        second_fx = soundtrack.read_audio(self.file(second, 'effects.wav'))
        a, b = round(0.2 * SR), round(1.12 * SR)
        np.testing.assert_array_equal(first_fx[a : a + round(0.59 * SR)], second_fx[b : b + round(0.59 * SR)])
        np.testing.assert_array_equal(first_fx[:a], 0)
        np.testing.assert_array_equal(second_fx[:b], 0)
        self.assertTrue(np.any(second_fx[b : b + 64]))

    def test_film_and_portable_zip_are_aligned_and_reference_the_saved_timeline(self):
        cue = door(0.4)
        self.change(events=[cue, dict(cue, id=uid(), time=1.3)], mode='mix', light=0.7, zoom=0.63, bpm=105.0)
        eid = self.export()
        film = self.file(eid, 'film.mp4')
        meta = p2_video.probe(film)
        self.assertTrue(meta['has_audio'])
        self.assertAlmostEqual(meta['duration'], 2, delta=1 / 30)
        self.assertEqual((meta['width'], meta['height']), (192, 108))
        data = subprocess.run(
            [
                media_binary('ffmpeg'),
                '-nostdin',
                '-v',
                'error',
                '-i',
                film,
                '-map',
                '0:a:0',
                '-ar',
                str(SR),
                '-ac',
                '2',
                '-f',
                'f32le',
                'pipe:1',
            ],
            timeout=20,
            check=True,
            capture_output=True,
        ).stdout
        encoded = np.frombuffer(data, '<f4').reshape(-1, 2)
        mix = soundtrack.read_audio(self.file(eid, 'mix.wav'))
        self.assertLessEqual(abs(len(encoded) - len(mix)), 1024)
        common = min(len(encoded), len(mix))
        self.assertGreater(np.corrcoef(encoded[:common, 0], mix[:common, 0])[0, 1], 0.97)
        self.assertLess(np.std(encoded[:common] - mix[:common]), 0.05)
        with zipfile.ZipFile(self.file(eid, 'tracks.zip')) as z:
            self.assertIsNone(z.testzip())
            names = {v + '.wav' for v in NAMES.values()} | {'时间轴.json', '音效素材/door.wav'}
            self.assertEqual(set(z.namelist()), names)
            self.assertEqual(len(z.namelist()), len(names))
            manifest = json.loads(z.read('时间轴.json'))
            self.assertEqual(manifest['settings'], self.s['config'])
            self.assertEqual(manifest['motion'], self.s['controls'])
            self.assertEqual(manifest['beats'], self.s['beats'])
            self.assertEqual(
                (manifest['duration'], manifest['sample_rate'], manifest['frame_rate']), (2, SR, 30)
            )
            for key, label in NAMES.items():
                raw = z.read(label + '.wav')
                self.assertEqual(raw, self.file(eid, key + '.wav').read_bytes())
                info = sf.info(io.BytesIO(raw))
                self.assertEqual((info.frames, info.channels, info.samplerate), (2 * SR, 2, SR))
            self.assertEqual(
                z.read('音效素材/door.wav'), self.app.file(self.s, ['asset', 'door']).read_bytes()
            )

    def test_restore_previous_version_and_deduplicate_unchanged_exports(self):
        self.change(events=[door(0.62)], style='calm', mode='mix', bpm=77.0)
        first = self.export()
        snapshot = deepcopy(self.s)
        preview_hash = digest(self.app.file(self.s, ['mix', self.s['preview']]))
        with patch.object(p2_video, 'render', side_effect=AssertionError('duplicate render')):
            self.assertEqual(self.export(), first)
            self.assertEqual(self.s, snapshot)
        self.change(events=[], style='pulse', music=0.12, mode='off', bpm=155.0)
        second = self.export()
        self.assertNotEqual(second, first)
        self.reopen()
        revision = self.s['revision']
        self.s = self.app.restore(self.key, dict(revision=revision, export=first))
        self.assertEqual(self.s['revision'], revision + 1)
        for k in ('config', 'beats', 'tracks', 'controls', 'peaks'):
            self.assertEqual(self.s[k], snapshot[k])
        self.assertEqual(digest(self.app.file(self.s, ['mix', self.s['preview']])), preview_hash)
        self.assertEqual([x['id'] for x in self.s['exports']], [first, second])
        self.reopen()
        with patch.object(p2_video, 'render', side_effect=AssertionError('existing export is reusable')):
            self.assertEqual(self.export(), first)
        self.assertEqual(len(self.s['exports']), 2)

    def test_stale_revisions_and_bad_edits_do_not_commit(self):
        old = deepcopy(self.s)
        self.change(events=[door(0.13)])
        for fn in (self.app.save, self.app.export, self.app.restore):
            with self.assertRaisesRegex(RuntimeError, '更新'):
                fn(self.key, dict(revision=old['revision'], config=old['config'], export=uid()))
        with self.assertRaises(ValueError):
            self.app.restore(self.key, dict(revision=self.s['revision'], export=uid()))
        same = door(0.35)
        for overrides in (
            dict(bpm=999),
            dict(music=-1),
            dict(style='import'),
            dict(mode='stems'),
            dict(events=[door(2)]),
            dict(events=[same, same]),
            dict(events=[door(0.1) for _ in range(65)]),
            dict(events=[dict(same, mute='false')]),
            dict(events=[dict(same, gain=1.6)]),
        ):
            with self.subTest(overrides=str(overrides)[:80]), self.assertRaises(ValueError):
                self.app.save(
                    self.key, dict(revision=self.s['revision'], config=dict(self.s['config'], **overrides))
                )
        self.assertEqual(self.app.read(self.key), self.s)
        self.assertEqual(list((self.folder / 'exports').iterdir()), [])

    def test_failed_render_or_publish_leaves_previous_version_intact_and_retryable(self):
        old = self.export()
        old_hash = digest(self.file(old, 'film.mp4'))
        self.change(events=[door(0.1)])
        saved = deepcopy(self.s)
        for target, exc in [
            ('p2_video.render', ValueError('模拟渲染失败')),
            ('soundtrack.atomic', OSError('模拟写入失败')),
        ]:
            with patch(target, side_effect=exc), self.assertRaises(type(exc)):
                self.app.export(self.key, dict(revision=self.s['revision']))
            self.assertEqual(self.app.read(self.key), saved)
            self.assertEqual([p.name for p in (self.folder / 'exports').iterdir()], [old])
            self.assertEqual(digest(self.file(old, 'film.mp4')), old_hash)
        self.assertNotEqual(self.export(), old)
        self.assertEqual(len(self.s['exports']), 2)

    def test_local_api_keeps_edit_guard_and_returns_conflicts_without_touching_disk(self):
        path = BASE + self.key + '/preview'
        style = 'warm' if self.s['config']['style'] == 'calm' else 'calm'
        body = dict(revision=self.s['revision'], config=dict(self.s['config'], style=style))
        for headers in ({'X-Osmanthus-Edit': ''}, {'Sec-Fetch-Site': 'cross-site'}):
            request = LocalRequest(body, **headers)
            status, _ = soundtrack.handle(request, self.app, path, True)
            self.assertEqual(status, 403)
            self.assertTrue(request.close_connection)
        self.assertEqual(self.app.read(self.key), self.s)
        status, public = soundtrack.handle(LocalRequest(body), self.app, path, True)
        self.assertEqual(status, 200)
        self.assertEqual(public['config']['style'], style)
        status, error = soundtrack.handle(LocalRequest(body), self.app, path, True)
        self.assertEqual(status, 409)
        self.assertIn('更新', error['error'])
        self.assertEqual(self.app.public(self.app.read(self.key)), public)
        with soundtrack.SLOT:
            status, _ = soundtrack.handle(LocalRequest(body), self.app, path, True)
            self.assertEqual(status, 409)
        self.assertEqual(self.app.public(self.app.read(self.key)), public)


if __name__ == '__main__':
    unittest.main()
