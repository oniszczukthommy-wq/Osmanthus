"""Exercise immutable workshop edits against real Project, Refine and WAV files.

The fixture registers a synthetic piano using the production arrangement receipt
and writes absolute note events like an existing 30–34 second authoring job.
No user project, model, external network or live ledger is needed.
"""

from __future__ import annotations

from copy import deepcopy
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import uuid

import numpy as np
import soundfile as sf

from arrangement_adapter import _register, digest
from project import Project, save_json
from refine import Refine
import workshop

SR = 8000
DURATION = 36
START, END = 30, 34
LEFT, RIGHT = START * SR, END * SR
PIANO = 'piano_add_1234abcdef'
TARGET = 'native:' + PIANO
NOTES = [
    dict(start=0.25, end=1.0, pitch=60, velocity=78),
    dict(start=1.5, end=2.5, pitch=64, velocity=82),
    dict(start=3.0, end=4.0, pitch=67, velocity=75),
]


def uid():
    return str(uuid.uuid4())


def stereo(hz, seconds=DURATION, level=0.048):
    t = np.arange(seconds * SR, dtype='float64') / SR
    return (level * np.column_stack([np.sin(2 * np.pi * hz * t), np.sin(2 * np.pi * hz * t + 0.3)])).astype(
        'float32'
    )


def recording(seconds=4):
    stream = io.BytesIO()
    sf.write(stream, stereo(490, seconds, 0.18), SR, format='WAV', subtype='FLOAT')
    return stream.getvalue()


class WorkshopNativeTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        env = patch.dict(
            os.environ,
            {
                'MUREKA_REGION': 'international',
                'MUREKA_API_KEY': '',
                'MUREKA_CN_API_KEY': '',
                'MUREKA_REGION_EDIT_LIMIT': '0',
                'MUSIC_PAID_USAGE_DB': str(self.root / 'unused.sqlite3'),
            },
        )
        env.start()
        self.addCleanup(env.stop)
        self.origin = uid()
        self.native = self.root / 'projects' / self.origin
        self.native.mkdir(parents=True)
        tracks = []
        for name, hz in (('vocals', 190), ('drums', 135), ('bass', 90), ('other', 340)):
            file = self.native / (name + '.wav')
            sf.write(file, stereo(hz), SR, subtype='FLOAT')
            tracks.append(dict(id=name, label=name, file=file.name, sha256=digest(file)))
        save_json(
            self.native / 'preparation.json',
            dict(
                project_id=self.origin,
                song_title='原生钢琴验证',
                source_sha256=tracks[0]['sha256'],
                sample_rate=SR,
                frames=SR * DURATION,
                duration_seconds=DURATION,
                separation_seconds=0,
                master_gain=0.72,
                tracks=tracks,
            ),
        )
        project = Project(self.native)
        piano = np.zeros_like(project.audio['vocals'])
        piano[LEFT:RIGHT] = stereo(260, END - START, 0.16)
        metadata = _register(
            project,
            piano,
            dict(
                id=PIANO,
                operation='piano',
                instrument='piano',
                range_seconds=[START, END],
            ),
        )
        self.job = self.root / 'arrangement-jobs' / uid()
        self.job.mkdir(parents=True)
        save_json(
            self.job / 'state.json',
            dict(
                id=self.job.name,
                stage='ready',
                operation='piano',
                project_id=self.origin,
                start_seconds=START,
                end_seconds=END,
                result=dict(track=metadata, note_count=len(NOTES)),
            ),
        )
        absolute = [
            dict(
                start_seconds=START + n['start'],
                end_seconds=START + n['end'],
                pitch=n['pitch'],
                velocity=n['velocity'],
                chord='C',
            )
            for n in NOTES
        ]
        save_json(self.job / 'notes.json', absolute)
        self.project = Project(self.native)
        self.native_edit(dict(type='add_part', track_id=PIANO))
        self.native_edit(dict(type='track_mix', track_id=PIANO, gain_db=-4))
        self.native_edit(
            dict(
                type='segment_gain', track_id=PIANO, start_seconds=31, end_seconds=32, mode='gain', gain_db=-5
            )
        )
        self.native_edit(dict(type='track_mix', track_id='bass', gain_db=-2))
        self.native_edit(dict(type='track_mix', track_id='drums', muted=True))
        self.initial_files = self.receipts()
        self.original = self.project.mix().copy()
        # Independent reference for the exact routed background without the old piano.
        bed = self.project.audio_snapshot()
        bed.state['tracks'][PIANO]['muted'] = True
        self.bed = bed.mix()
        self.store = Refine(self.root, self.resolve, None)
        self.key = self.store.create(origin=self.origin)
        self.original_path = self.store.audio(self.current())
        self.original_digest = digest(self.original_path)

    def native_edit(self, command):
        self.project.apply(command, 'manual', self.project.state['revision'], compact=True)

    def receipts(self):
        return {
            file.relative_to(self.root): digest(file)
            for root in (self.native, self.job)
            for file in root.iterdir()
            if file.is_file() and file.suffix in ('.wav', '.json')
        }

    def resolve(self, origin):
        self.assertEqual(origin, self.origin)
        return dict(
            title='原生钢琴验证',
            fingerprint=self.project.fingerprint(),
            snapshot=self.project.audio_snapshot(),
            lyrics='[Verse]\n原来的主歌\n[Chorus]\n一段副歌\n[Outro]\n尾声',
            timed_lyrics=[
                dict(start=0, end=30, text='原来的主歌'),
                dict(start=30, end=34, text='一段副歌'),
                dict(start=34, end=36, text='尾声'),
            ],
        )

    def current(self):
        return self.store.read(self.key)

    def inspect(self):
        return workshop.inspect_song(self.store, self.current())

    def select(self, vid):
        self.store.update(self.key, dict(revision=self.current()['revision'], active=vid))

    def body(self, mode='notes', **kwargs):
        data = dict(
            mode=mode,
            start=START,
            end=END,
            gain=0.55,
            revision=self.current()['revision'],
            request_id=uid(),
            notes=deepcopy(NOTES),
            instrument='piano',
            style='pop',
        )
        data.update(kwargs)
        return data

    def read_mix(self, vid):
        path = self.store.audio(self.current(), vid)
        data, sr = sf.read(path, dtype='float32', always_2d=True)
        self.assertEqual(sr, SR)
        return data

    def parts(self, vid):
        s = self.current()
        info = workshop.details(self.store, s, vid)
        result = []
        for track in info['tracks']:
            path = workshop.folder(self.store, s, track['version']) / track['file']
            data, sr = sf.read(path, dtype='float32', always_2d=True)
            self.assertEqual((sr, data.shape), (SR, (RIGHT - LEFT, 2)))
            result.append(data)
        return info, result

    def assert_only_replaced(self, vid, bed):
        output = self.read_mix(vid)
        self.assertEqual(output.shape, self.original.shape)
        np.testing.assert_array_equal(output[:LEFT], self.original[:LEFT])
        np.testing.assert_array_equal(output[RIGHT:], self.original[RIGHT:])
        info, layers = self.parts(vid)
        self.assertTrue(layers)
        self.assertTrue(all(np.std(x) > 0.001 for x in layers))
        np.testing.assert_allclose(output[LEFT:RIGHT], bed[LEFT:RIGHT] + sum(layers), rtol=0, atol=2e-7)
        self.assertEqual(self.initial_files, self.receipts())
        self.assertEqual(self.original_digest, digest(self.original_path))
        np.testing.assert_array_equal(self.project.mix(), self.original)
        return info, layers

    def test_native_absolute_notes_to_relative_single_track_and_restore(self):
        view = self.inspect()
        native = next(x for x in view['tracks'] if x['id'] == TARGET)
        self.assertEqual((native['start'], native['end'], native['instrument']), (30, 34, 'piano'))
        self.assertEqual(native['notes'], NOTES)
        self.assertNotIn('native:drums', {x['id'] for x in view['tracks']})
        played = deepcopy(native['notes'])
        played[1]['pitch'] += 3
        request = self.body(target=TARGET, notes=played)
        vid = workshop.candidate(self.store, self.key, request)
        self.assertEqual(vid, request['request_id'])
        self.assertEqual(self.current()['active'], 'original')
        self.assertEqual(workshop.candidate(self.store, self.key, request), vid)
        self.assertEqual(len(self.current()['versions']), 1)
        info, layers = self.assert_only_replaced(vid, self.bed)
        self.assertEqual(info['replaced'], [PIANO])
        self.assertEqual(info['tracks'][0]['notes'], played)
        self.assertEqual(np.max(np.abs(layers[0][: round(0.25 * SR)])), 0)
        self.assertGreater(np.std(layers[0][round(0.25 * SR) : SR]), 0.01)
        self.select(vid)
        active = self.inspect()['tracks']
        self.assertNotIn(TARGET, {x['id'] for x in active})
        self.assertIn('native:vocals', {x['id'] for x in active})
        self.assertEqual(next(x for x in active if x['id'] == info['tracks'][0]['id'])['notes'], played)
        self.select('original')
        np.testing.assert_array_equal(self.read_mix('original'), self.original)
        self.assertEqual(self.inspect()['tracks'], view['tracks'])

    def test_replacing_native_with_recording_and_replacing_the_new_layer(self):
        first = workshop.candidate(self.store, self.key, self.body('audio', target=TARGET), recording())
        info, layers = self.assert_only_replaced(first, self.bed)
        np.testing.assert_allclose(
            layers[0][SR : 2 * SR], stereo(490, 4, 0.18)[SR : 2 * SR] * 0.55, atol=2e-7
        )
        self.select(first)
        target = info['tracks'][0]['id']
        first_before = self.read_mix(first)
        second = workshop.candidate(
            self.store, self.key, self.body('audio', target=target, gain=0.25), recording()
        )
        revised, parts = self.assert_only_replaced(second, self.bed)
        self.assertEqual(len(parts), 1)
        self.assertEqual(revised['replaced'], [PIANO])
        np.testing.assert_allclose(parts[0], layers[0] * (0.25 / 0.55), atol=2e-7)
        np.testing.assert_array_equal(self.read_mix(first), first_before)
        self.assertEqual(self.current()['versions'][second]['base'], first)

    def test_drift_before_edit_blocks_native_only_and_keeps_frozen_mix(self):
        old = self.current()['fingerprint']
        self.native_edit(dict(type='track_mix', track_id='vocals', gain_db=-5))
        self.assertNotEqual(old, self.project.fingerprint())
        info = self.inspect()
        self.assertTrue(info['warning'])
        self.assertFalse(any(x['id'].startswith('native:') for x in info['tracks']))
        with self.assertRaises((RuntimeError, ValueError)):
            workshop.candidate(self.store, self.key, self.body(target=TARGET))
        self.assertFalse(self.current()['versions'])
        self.assertNotEqual(self.store.create(origin=self.origin), self.key)
        np.testing.assert_array_equal(self.read_mix('original'), self.original)
        independent = workshop.candidate(self.store, self.key, self.body())
        self.assertTrue(self.store.audio(self.current(), independent).is_file())

    def test_native_drift_while_rendering_does_not_publish_a_stale_candidate(self):
        original_edit = workshop.edit_part

        def changed(*args, **kwargs):
            rendered = original_edit(*args, **kwargs)
            self.native_edit(dict(type='track_mix', track_id='bass', gain_db=-7))
            return rendered

        request = self.body(target=TARGET)
        with (
            patch.object(workshop, 'edit_part', side_effect=changed),
            self.assertRaises((ValueError, RuntimeError)),
        ):
            workshop.candidate(self.store, self.key, request)
        self.assertFalse(self.current()['versions'])
        self.assertFalse(workshop.folder(self.store, self.current(), request['request_id']).exists())

    def test_length_note_and_selection_errors_leave_no_drafts(self):
        for request, data in (
            (self.body(target=TARGET, start=29), None),
            (self.body(target=TARGET, notes=[dict(NOTES[0], start=30, end=31)]), None),
            (self.body(target='native:drums'), None),
            (self.body('audio', target=TARGET), recording(3)),
            (self.body('audio', target=TARGET), b'bad'),
            (self.body('sections', order=[-1]), None),
        ):
            with self.subTest(mode=request['mode']), self.assertRaises(ValueError):
                workshop.candidate(self.store, self.key, request, data)
        self.assertFalse(self.current()['versions'])
        self.assertFalse(list((self.store.folder(self.key) / 'workshop').glob('.draft-*')))
        self.assertEqual(self.receipts(), self.initial_files)

    def test_backing_preserves_mix_arrange_rebuilds_only_selected_range(self):
        for mode, bed, count in [('backing', self.original, 1), ('arrange', np.zeros_like(self.original), 2)]:
            with self.subTest(mode=mode):
                vid = workshop.candidate(
                    self.store, self.key, self.body(mode, style='folk', instrument='guitar')
                )
                if mode == 'arrange':
                    # Keep the incoming signal at each cut and blend to the new instruments over 5 ms.
                    fade = round(SR * 0.005)
                    bed[LEFT : LEFT + fade] = (
                        self.original[LEFT : LEFT + fade] * np.linspace(1, 0, fade)[:, None]
                    )
                    bed[RIGHT - fade : RIGHT] = (
                        self.original[RIGHT - fade : RIGHT] * np.linspace(0, 1, fade)[:, None]
                    )
                info, layers = self.assert_only_replaced(vid, bed)
                self.assertEqual(len(layers), count)
                self.assertEqual(info['tracks'][-1]['instrument'], 'guitar')
                self.assertTrue(info['tracks'][-1]['notes'])
                if mode == 'arrange':
                    self.assertEqual(info['tracks'][0]['notes'], NOTES)
                    self.assertFalse(info['native'])

    def test_reorder_persists_timeline_and_restore_switches_duration_and_captions(self):
        before = self.current()
        order = [0, 1, {'bridge': 2}, 1, 2]
        request = self.body('sections', order=order)
        vid = workshop.candidate(self.store, self.key, request)
        state = self.current()
        self.assertEqual(state['active'], 'original')
        self.assertEqual(state['duration'], DURATION)
        self.assertEqual(state['versions'][vid]['duration'], 42)
        score = workshop.details(self.store, state, vid)
        self.assertEqual(
            score['mapping'][2], dict(start=34, end=36, source_start=None, source_end=None, label='间奏')
        )
        self.assertEqual(score['order'], order)
        self.assertEqual(self.read_mix(vid).shape, (42 * SR, 2))
        self.select(vid)
        self.assertEqual(self.current()['duration'], 42)
        self.assertEqual(
            [(r['start'], r['end']) for r in self.current()['lines']], [(0, 30), (30, 34), (36, 40), (40, 42)]
        )
        self.select('original')
        self.assertEqual(self.current()['duration'], DURATION)
        self.assertEqual(self.current()['lines'], before['lines'])
        self.assertEqual(self.initial_files, self.receipts())

    def test_failed_commit_and_revision_conflict_never_publish(self):
        request = self.body(target=TARGET)
        with (
            patch.object(self.store, 'save', side_effect=OSError('test write interrupted')),
            self.assertRaises(OSError),
        ):
            workshop.candidate(self.store, self.key, request)
        self.assertFalse(workshop.folder(self.store, self.current(), request['request_id']).exists())
        self.assertFalse(self.current()['versions'])
        self.store.update(self.key, dict(revision=self.current()['revision'], lines=self.current()['lines']))
        with self.assertRaises(RuntimeError):
            workshop.candidate(self.store, self.key, request)
        self.assertEqual(self.initial_files, self.receipts())


if __name__ == '__main__':
    unittest.main()
