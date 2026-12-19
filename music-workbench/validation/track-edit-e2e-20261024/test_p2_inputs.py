"""Native frozen projects, selected Refine mixes and offline codec checks."""

from __future__ import annotations

from pathlib import Path
import hashlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import uuid

import numpy as np
import soundfile as sf

from p2_inputs import SR, acquire, decode
from project import Project, save_json
from refine import Refine
from runtime_support import media_binary


def uid():
    return str(uuid.uuid4())


def native_project(root, rate=48000):
    key = uid()
    folder = root / key
    folder.mkdir()
    tracks = []
    t = np.arange(rate * 3) / rate
    for name, hz in [('vocals', 330), ('drums', 110), ('other', 231)]:
        path = folder / (name + '.wav')
        data = np.column_stack((np.sin(2 * np.pi * hz * t), np.cos(2 * np.pi * hz * t))) * 0.095
        sf.write(path, data, rate, subtype='FLOAT')
        tracks.append(
            dict(id=name, label=name, file=path.name, sha256=hashlib.sha256(path.read_bytes()).hexdigest())
        )
    save_json(
        folder / 'preparation.json',
        dict(
            project_id=key,
            song_title='配乐试验',
            source_sha256=tracks[0]['sha256'],
            sample_rate=rate,
            frames=len(t),
            duration_seconds=3,
            separation_seconds=0,
            master_gain=0.63,
            tracks=tracks,
        ),
    )
    native = Project(folder)
    native.state['tracks']['drums']['gain_db'] = -5
    native.state['tracks']['vocals']['gain_db'] = 1
    return native


def metadata(native):
    return dict(
        title=native.state['title'], snapshot=native.audio_snapshot(), fingerprint=native.fingerprint()
    )


class InputTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        self.native = native_project(self.path)
        self.project = self.native.state['id']
        self.store = Refine(self.path, lambda k: metadata(self.native), None)
        self.path_audio = self.path / 'original.wav'
        self.a = (0.36 * np.sin(2 * np.pi * 350 * np.arange(SR * 2) / SR)).astype('float32')
        sf.write(self.path_audio, self.a, SR, subtype='FLOAT')

    def test_mix_gain_master_switches_and_no_double_counting(self):
        track_settings = self.native.state['tracks']
        self.native.apply(
            dict(
                type='segment_gain',
                track_id='vocals',
                start_seconds=0.8,
                end_seconds=1.25,
                mode='gain',
                gain_db=-6,
            ),
            'manual',
            self.native.state['revision'],
            compact=True,
        )
        track_settings = self.native.state['tracks']
        label, stems = acquire(self.store, 'project', self.project, 0.5, 1)
        self.assertEqual(label, '配乐试验')
        interval = slice(SR // 2, 3 * SR // 2)
        np.testing.assert_array_equal(stems['music'], self.native.mix()[interval])
        for name in ('drums', 'vocals'):
            expected = (
                self.native.render_track(name)[interval] * 10 ** (track_settings[name]['gain_db'] / 20) * 0.63
            )
            np.testing.assert_array_equal(stems[name], expected)
        track_settings['drums']['solo'] = True
        _, solo = acquire(self.store, 'project', self.project, 0.5, 1)
        self.assertEqual(set(solo), {'music', 'drums'})
        np.testing.assert_array_equal(solo['music'], solo['drums'])
        track_settings['drums']['removed'] = True
        _, removed = acquire(self.store, 'project', self.project, 0.5, 1)
        self.assertEqual(set(removed), {'music', 'vocals'})
        track_settings['vocals']['muted'] = True
        self.assertEqual(set(acquire(self.store, 'project', self.project, 0.5, 1)[1]), {'music'})

    def test_refine_original_matching_fingerprint_or_only_frozen_music(self):
        key = self.store.create(origin=self.project)
        label, stems = acquire(self.store, 'refine', key, 0.5, 1)
        self.assertEqual(set(stems), {'music', 'drums', 'vocals'})
        self.native.meta['master_gain'] = 0.66
        _, drift = acquire(self.store, 'refine', key, 0.5, 1)
        self.assertEqual(set(drift), {'music'})
        self.native.meta['master_gain'] = 0.63
        self.native.state['tracks']['drums']['muted'] = True
        _, drift = acquire(self.store, 'refine', key, 0.5, 1)
        self.assertEqual(set(drift), {'music'})
        np.testing.assert_array_equal(stems['music'], drift['music'])
        with patch.object(self.store, 'resolve_song', side_effect=ValueError('missing')):
            self.assertEqual(set(acquire(self.store, 'refine', key, 0.5, 1)[1]), {'music'})

    def test_current_edit_never_borrows_native_drums_and_vocals(self):
        key = self.store.create(origin=self.project)
        s = self.store.read(key)
        vid = uid()
        folder = self.store.folder(key) / 'workshop' / vid
        folder.mkdir(parents=True)
        sf.write(folder / 'mix.wav', self.a, SR, subtype='FLOAT')
        s['versions'][vid] = dict(status='ready', provider='workshop')
        s['active'] = vid
        self.store.save(s)
        with patch.object(
            self.store, 'resolve_song', side_effect=AssertionError('must use the selected edition')
        ):
            _, stems = acquire(self.store, 'refine', key, 0.25, 1)
        self.assertEqual(set(stems), {'music'})
        np.testing.assert_array_equal(stems['music'][:, 0], self.a[SR // 4 : 5 * SR // 4])

    def test_project_without_stems_and_resampling(self):
        self.store.resolve_song = lambda key: dict(audio_file=self.path_audio, title='单文件')
        label, result = acquire(self.store, 'project', self.project, 0.25, 1.0)
        self.assertEqual((label, set(result)), ('单文件', {'music'}))
        np.testing.assert_array_equal(result['music'][:, 0], result['music'][:, 1])
        self.native = native_project(self.path, 44100)
        self.store.resolve_song = lambda key: metadata(self.native)
        self.project = self.native.state['id']
        key = self.store.create(origin=self.project)
        start = 1.156125
        _, r = acquire(self.store, 'refine', key, start, 0.86425)
        self.assertEqual(set(r), {'music', 'drums', 'vocals'})
        _, full = acquire(self.store, 'project', self.project, 0, 3)
        for k, value in r.items():
            self.assertEqual(value.shape, (round(0.86425 * SR), 2))
            self.assertEqual(value.dtype, np.float32)
            np.testing.assert_allclose(
                value, full[k][round(start * SR) : round(start * SR) + len(value)], atol=2e-6
            )

    def test_codec_round_trip_exact_selected_sample_grid(self):
        for ext in ('wav', 'flac', 'mp3', 'aac', 'm4a'):
            with self.subTest(codec=ext):
                path = self.path_audio.with_suffix('.' + ext)
                if ext != 'wav':
                    subprocess.run(
                        [media_binary('ffmpeg'), '-v', 'error', '-nostdin', '-i', self.path_audio, path],
                        timeout=20,
                        check=True,
                    )
                full = decode(path, 0, 0.1, short=True)
                end = round(0.575 * SR)
                chosen = decode(path, 0.125, 0.45)
                np.testing.assert_array_equal(chosen, full[SR // 8 : end])
                self.assertEqual(chosen.shape, (round(SR * 0.45), 2))
                self.assertTrue(np.isfinite(chosen).all())
                self.assertGreater(chosen.std(), 0.12)
                if ext != 'aac':
                    self.assertEqual(len(full), 2 * SR)

    def test_duration_tolerance_tail_and_short_sample_limits(self):
        a = decode(self.path_audio, 1, 1.05)
        self.assertEqual(len(a), round(1.05 * SR))
        np.testing.assert_array_equal(a[-2400:], 0)
        with self.assertRaisesRegex(ValueError, '短于'):
            decode(self.path_audio, 1, 1.05 + 1 / SR)
        for n in (959, 960, SR * 8, SR * 8 + 1):
            sf.write(self.path_audio, np.zeros(n, 'float32'), SR, subtype='FLOAT')
            if n in (959, SR * 8 + 1):
                with self.assertRaisesRegex(ValueError, '0.02'):
                    decode(self.path_audio, 0, 2, short=True)
            else:
                self.assertEqual(len(decode(self.path_audio, 0, 2, short=True)), n)

    def test_reject_playlists_symlinks_invalid_samples_and_foreign_sources(self):
        with patch('p2_inputs._run', side_effect=AssertionError('no external read')):
            for text in [
                '#EXTM3U\nhttps://example.invalid/voice.mp3',
                'ffconcat version 1.0\nfile input.wav',
            ]:
                self.path_audio.write_text(text)
                with self.assertRaises(ValueError):
                    decode(self.path_audio, 0, 1)
            with self.assertRaises(ValueError):
                decode('https://example.invalid/sound.mp3', 0, 1)
        sf.write(self.path_audio, self.a, SR, subtype='FLOAT')
        link = self.path / 'link.wav'
        try:
            link.symlink_to(self.path_audio)
        except OSError as exc:
            if getattr(exc, 'winerror', None) != 1314:
                raise
            # Windows without developer mode cannot create symlinks.
            with patch.object(Path, 'is_symlink', return_value=True), self.assertRaisesRegex(ValueError, '未找到'):
                decode(self.path_audio, 0, 1)
        else:
            with self.assertRaisesRegex(ValueError, '未找到'):
                decode(link, 0, 1)
        self.a[1234] = np.nan
        sf.write(self.path_audio, self.a, SR, subtype='FLOAT')
        with self.assertRaisesRegex(ValueError, '无效'):
            decode(self.path_audio, 0, 1)
        for start, duration in [(float('nan'), 1), (-1, 1), (True, 2), (0, 0), (0, 61), (0, float('inf'))]:
            with self.assertRaises(ValueError):
                decode(self.path_audio, start, duration)
        with self.assertRaises(ValueError):
            acquire(self.store, 'other', self.project, 0, 1)
        self.store.resolve_song = lambda k: dict(metadata(self.native), fingerprint='stale')
        with self.assertRaises(ValueError):
            acquire(self.store, 'project', self.project, 0, 1)


if __name__ == '__main__':
    unittest.main()
