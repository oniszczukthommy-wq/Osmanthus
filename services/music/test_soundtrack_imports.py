"""Offline import tests for the actual P2 project store.

Only the local MV-library fetch is replaced. Video decoding, Refine lookup, track
selection, mixing, sample placement, preview and project persistence are real.
"""

from __future__ import annotations

from contextlib import nullcontext
from copy import deepcopy
from hashlib import sha256
import io
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import soundfile as sf

from refine import Refine
from runtime_support import media_binary
import soundtrack
from soundtrack import SR, Soundtracks, uid
from test_p2_inputs import metadata, native_project


def wav(audio, sr=SR):
    buf = io.BytesIO()
    sf.write(buf, audio, sr, format='WAV', subtype='FLOAT')
    return buf.getvalue()


def audible(hz, seconds=2):
    t = np.arange(round(SR * seconds)) / SR
    return (0.22 * np.sin(2 * np.pi * hz * t)).astype('float32')


def digest(x):
    return sha256(x.tobytes()).hexdigest()


class SoundtrackImports(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.video = Path(temp.name) / 'local.mp4'
        subprocess.run(
            [
                media_binary('ffmpeg'),
                '-nostdin',
                '-v',
                'error',
                '-f',
                'lavfi',
                '-i',
                'color=c=gray:s=160x90:r=30:d=1.5',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=216:sample_rate=48000:duration=1.5',
                '-c:v',
                'libx264',
                '-pix_fmt',
                'yuv420p',
                '-c:a',
                'aac',
                '-shortest',
                cls.video,
            ],
            check=True,
            timeout=25,
        )

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.native = native_project(self.root)
        self.project = self.native.state['id']

        def resolve(key):
            self.assertEqual(key, self.project)
            return metadata(self.native)

        self.refine = Refine(self.root, resolve, None)
        self.beds = Soundtracks(self.root, self.refine, 0)
        self.key = uid()

        def fetch(port, ref, directory, video):
            self.assertEqual(ref['id'], self.key)
            self.assertTrue(video)
            path = directory / 'input.mp4'
            shutil.copyfile(self.video, path)
            return path

        with patch.object(soundtrack, 'material_file', side_effect=fetch):
            self.s = self.beds.open(dict(id=self.key, name='本地灰色视频.mp4'))
        self.folder = self.beds.folder(self.key)
        self.assertAlmostEqual(self.s['duration'], 1.5, delta=0.001)

    def attach(self, role, blob=None, **kwargs):
        body = dict(role=role, revision=self.s['revision'], **kwargs)
        self.s = self.beds.attach(self.key, body, blob)
        self.assertEqual(self.s, self.beds.read(self.key))

    def save(self, events):
        config = dict(self.s['config'], events=events)
        self.s = self.beds.save(self.key, dict(revision=self.s['revision'], config=config))

    def mixed(self):
        return self.beds._mix(self.folder, self.s, self.s['config'])[0]

    def test_conflicting_tab_can_fork_its_own_tracks_config_and_one_shot(self):
        self.attach('song', source='project', song=self.project, start=0.25)
        self.attach('sample', wav(audible(980, 0.12)), name='提示铃.wav')
        stale = deepcopy(self.s)
        (sample,) = stale['samples']
        hit = dict(id=uid(), kind=sample, time=0.43, gain=0.87, mute=False, source='manual')
        config = dict(stale['config'], events=[hit], music=0.28)
        expected = self.beds._mix(self.folder, stale, config)[0]
        # The other tab commits a different song, dropping the previous linked stems.
        self.attach('music', wav(audible(392)), name='另一页的新曲.wav')
        newer = deepcopy(self.s)
        with self.assertRaises(RuntimeError):
            self.beds.save(self.key, dict(revision=stale['revision'], config=config))
        refs = {role: item['id'] for role, item in stale['tracks'].items()}
        result = self.beds.fork(self.key, dict(config=config, tracks=refs))
        self.assertNotEqual(result['id'], self.key)
        self.assertEqual(result['tracks'], stale['tracks'])
        self.assertEqual(result['config'], config)
        self.assertEqual(result['exports'], [])
        self.assertFalse(self.beds.public(result)['can_undo'])
        reopened = Soundtracks(self.root, self.refine, 0)
        self.assertEqual(reopened.read(self.key), newer)
        self.assertEqual(reopened.read(result['id']), result)
        folder = reopened.folder(result['id'])
        for ref in [sample, *refs.values()]:
            source_file = self.beds.media(self.folder, newer, ref)
            copy = reopened.media(folder, result, ref)
            self.assertFalse(source_file.samefile(copy))
            self.assertEqual(source_file.read_bytes(), copy.read_bytes())
        for kind in ('video', 'original'):
            self.assertEqual(
                reopened.file(newer, [kind]).read_bytes(), reopened.file(result, [kind]).read_bytes()
            )
        actual = reopened._mix(folder, result, result['config'])[0]
        for name in ('original', 'music', 'effects', 'mix'):
            np.testing.assert_array_equal(actual[name], expected[name])
        # A fresh save on the fork must not increment the other project's revision.
        reopened.save(result['id'], dict(revision=result['revision'], config=dict(config, music=0.4)))
        self.assertEqual(reopened.read(self.key), newer)

    def test_undo_restored_export_recovers_unexported_music_and_timeline_after_reopen(self):
        self.attach('song', source='project', song=self.project, start=0.25)
        old = deepcopy(self.s)
        exported = self.beds.export(self.key, dict(revision=old['revision']))['export']
        self.s = self.beds.read(self.key)
        self.attach('music', wav(audible(525)), name='只保存过的配乐.wav')
        self.save([dict(id=uid(), kind='door', time=0.38, gain=0.93, mute=False)])
        draft = deepcopy(self.s)
        expected = self.mixed()
        restored = self.beds.restore(self.key, dict(revision=draft['revision'], export=exported['id']))
        self.assertEqual(restored['tracks'], old['tracks'])
        self.assertEqual(restored['config'], old['config'])
        self.assertTrue(self.beds.public(restored)['can_undo'])
        self.assertNotIn('history', self.beds.public(restored))
        reopened = Soundtracks(self.root, self.refine, 0)
        with self.assertRaises(RuntimeError):
            reopened.undo(self.key, dict(revision=draft['revision']))
        self.assertEqual(reopened.read(self.key), restored)
        undone = reopened.undo(self.key, dict(revision=restored['revision']))
        self.assertEqual(undone['revision'], restored['revision'] + 1)
        for field in ('tracks', 'config', 'controls', 'activity', 'beats', 'exports'):
            self.assertEqual(undone[field], draft[field])
        self.assertEqual(reopened.read(self.key), undone)
        for name, track in reopened._mix(self.folder, undone, undone['config'])[0].items():
            if isinstance(track, np.ndarray):
                np.testing.assert_array_equal(track, expected[name])

    def test_switch_style_or_detach_music_excludes_linked_stems_but_keeps_manual_tracks(self):
        self.attach('song', source='project', song=self.project, start=0.25)
        original = deepcopy(self.s)
        for role in ('drums', 'vocals'):
            self.assertTrue(original['tracks'][role]['linked'])
        for style in ('warm', 'pulse', 'none'):
            self.s = self.beds.save(
                self.key,
                dict(revision=self.s['revision'], config=dict(self.s['config'], style=style, mode='stems')),
            )
            self.assertEqual(self.s['config']['mode'], 'off')
            self.assertEqual(self.s['activity']['available'], ['mix'])
            for role in ('drums', 'vocals'):
                self.assertEqual(self.s['activity'][role], [])
            for curve in self.s['controls'].values():
                np.testing.assert_array_equal(curve, 1.0)
        self.s = self.beds.save(self.key, dict(revision=self.s['revision'], config=original['config']))
        self.assertEqual(self.s['activity'], original['activity'])
        detached = self.beds.detach(self.key, dict(revision=self.s['revision'], role='music'))
        self.assertEqual(detached['tracks'], {})
        self.assertEqual(detached['config']['mode'], 'off')
        self.assertEqual(detached['activity']['available'], ['mix'])
        self.s = self.beds.undo(self.key, dict(revision=detached['revision']))
        self.assertEqual(self.s['tracks'], original['tracks'])
        self.attach('vocals', wav(audible(267)), name='自带人声.wav')
        manual = deepcopy(self.s['tracks']['vocals'])
        self.assertFalse(manual.get('linked'))
        self.s = self.beds.save(
            self.key, dict(revision=self.s['revision'], config=dict(self.s['config'], style='calm'))
        )
        self.assertEqual(self.s['activity']['available'], ['mix', 'vocals'])
        self.assertEqual(self.s['config']['mode'], 'stems')
        np.testing.assert_array_equal(self.s['controls']['zoom'], 1.0)
        self.assertGreater(max(self.s['controls']['brightness']), 1)
        detached = self.beds.detach(self.key, dict(revision=self.s['revision'], role='music'))
        self.assertEqual(detached['tracks'], {'vocals': manual})
        self.assertEqual(detached['activity']['available'], ['mix', 'vocals'])
        self.assertEqual(detached['config']['mode'], 'stems')

    def test_different_song_never_reuses_old_reference_stems_or_controls(self):
        self.attach('song', source='project', song=self.project, start=0.25)
        first = self.s
        self.assertEqual(set(first['tracks']), {'music', 'drums', 'vocals'})
        self.assertEqual(first['config']['mode'], 'stems')
        self.assertEqual(set(first['activity']['available']), {'mix', 'drums', 'vocals'})
        other = audible(441)
        key = self.refine.create(wav(other), name='另一首歌.wav')
        self.attach('song', source='refine', song=key, start=0.5)
        self.assertEqual(set(self.s['tracks']), {'music'})
        self.assertEqual(self.s['config']['mode'], 'off')
        self.assertNotEqual(first['tracks']['music']['id'], self.s['tracks']['music']['id'])
        self.assertNotEqual(first['preview'], self.s['preview'])
        for name in ('drums', 'vocals'):
            self.assertEqual(self.s['activity'][name], [])
        self.assertEqual(self.s['activity']['available'], ['mix'])
        for vals in self.s['controls'].values():
            np.testing.assert_array_equal(vals, 1.0)
        # The source video has a tone and enables automatic music ducking.
        # Compare the selected file independently from the sidechain gain.
        raw = self.beds._prepare(self.folder, self.s, self.s['config'])[1]
        np.testing.assert_array_equal(raw[:, 0], other[SR // 2 :])
        c = dict(self.s['config'], duck=False)
        dry = self.beds._mix(self.folder, self.s, c)[0]
        np.testing.assert_array_equal(dry['music'][:, 0], other[SR // 2 :] * np.float32(c['music']))

    def test_uploaded_drum_and_vocal_affect_only_their_own_control(self):
        self.attach('music', wav(audible(410)), name='配乐.wav')
        music_before = self.mixed()
        video_audio = self.s['preview']
        drum = audible(76)
        drum[:] = 0
        for at in (0.2, 0.7, 1.2):
            n = round(at * SR)
            drum[n : n + 4800] = audible(76, 0.1) * np.exp(-np.arange(4800) / 900)
        voice = audible(304)
        voice[: SR // 3] = 0
        voice[SR:] = 0
        self.attach('drums', wav(drum), name='鼓.wav')
        zoom = self.s['controls']['zoom']
        self.assertGreater(max(zoom), 1)
        np.testing.assert_array_equal(self.s['controls']['brightness'], 1)
        self.attach('vocals', wav(voice), name='主唱.wav')
        self.assertEqual(self.s['controls']['zoom'], zoom)
        self.assertGreater(max(self.s['controls']['brightness']), 1)
        self.assertEqual(self.s['preview'], video_audio)
        for k in ('music', 'mix', 'original', 'effects'):
            self.assertEqual(digest(self.mixed()[k]), digest(music_before[k]))
        for name, expected in [('drums', drum), ('vocals', voice)]:
            ref = self.s['tracks'][name]['id']
            saved = soundtrack.read_audio(self.beds.media(self.folder, self.s, ref))
            np.testing.assert_array_equal(saved[:, 0], expected[: len(saved)])
        self.attach('music', wav(audible(125)), name='替换配乐.wav')
        self.assertEqual(set(self.s['tracks']), {'music'})
        self.assertEqual(self.s['config']['mode'], 'off')

    def test_user_one_shot_moves_independently_and_keeps_real_length(self):
        short = np.zeros(round(SR * 0.123), dtype='float32')
        short[:17] = np.linspace(0.22, 0, 17)
        self.attach('sample', wav(short), name='录制关门声.wav')
        (ref,) = self.s['samples']
        self.assertAlmostEqual(self.s['samples'][ref]['duration'], 0.123, places=5)
        hit = dict(id=uid(), kind=ref, time=0.22, gain=0.6, mute=False)
        self.save([hit])
        before = self.mixed()
        controls = deepcopy(self.s['controls'])
        self.save([dict(hit, time=1.1)])
        after = self.mixed()
        self.assertEqual(self.s['controls'], controls)
        for name in ('original', 'music'):
            self.assertEqual(digest(before[name]), digest(after[name]))
        for track, t in [(before, 0.22), (after, 1.1)]:
            start = round(t * SR)
            self.assertEqual(np.flatnonzero(track['effects'][:, 0])[0], start)
            np.testing.assert_array_equal(track['effects'][start : start + len(short), 0], short * 0.6 * 0.7)
        self.save([dict(hit, mute=True)])
        np.testing.assert_array_equal(self.mixed()['effects'], 0)
        self.assertIn(ref, self.s['samples'])

    def test_reject_foreign_assets_invalid_paths_and_invalid_files_without_state_change(self):
        initial = self.beds.read(self.key)
        with patch('soundtrack.http.client.HTTPConnection', side_effect=AssertionError('must fail locally')):
            for url in (
                'https://example.invalid/voice.wav',
                '/files/materials/../song.wav',
                f'/files/materials/{uid()}.wav',
                f'/files/materials/{self.key}.mp4',
            ):
                with self.assertRaises(ValueError):
                    self.attach('drums', material=dict(id=self.key, url=url))
        for body, name in [
            (b'#EXTM3U\nhttps://example.invalid/voice.aac', 'pretend.wav'),
            (b'broken', 'broken.aac'),
            (self.video.read_bytes(), 'movie.m4a'),
            (wav(audible(150, 0.4)), 'too_short.wav'),
            (wav(audible(230)), 'wrong.txt'),
        ]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.attach('music', body, name=name)
        with self.assertRaises(ValueError):
            self.save([dict(id=uid(), kind=uid(), time=0.3, mute=False, gain=1)])
        with self.assertRaises(ValueError):
            self.beds.folder('../other')
        self.assertEqual(initial, self.beds.read(self.key))
        untrusted = uid()
        outside = self.root / 'outside.wav'
        outside.write_bytes(wav(audible(60)))
        link = self.folder / 'assets' / (untrusted + '.wav')
        resolution = nullcontext()
        try:
            link.symlink_to(outside)
        except OSError as exc:
            if getattr(exc, 'winerror', None) != 1314:
                raise
            # Windows without symlink privileges: simulate only the target
            # resolution. The real outside file and parent check remain active.
            resolve = Path.resolve
            def redirected(path, *args, **kwargs):
                return resolve(outside if path == link else path, *args, **kwargs)

            resolution = patch.object(Path, 'resolve', redirected)
        with resolution, self.assertRaisesRegex(ValueError, '无效文件'):
            self.beds.media(self.folder, dict(initial, assets={untrusted: {}}), untrusted)
        self.assertEqual(initial, self.beds.read(self.key))


if __name__ == '__main__':
    unittest.main()
