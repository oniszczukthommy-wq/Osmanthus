"""Offline stem isolation, imported samples and local limiting."""

from hashlib import sha256
from uuid import uuid4
import unittest
from unittest.mock import patch

import numpy as np
import p2_mix as mixer

SR = 48000


def cue(t=1.0, kind='door', **kwargs):
    return dict(dict(time=t, id=str(uuid4()), kind=kind, gain=1.0, mute=False), **kwargs)


def signature(data):
    return sha256(data.tobytes()).hexdigest()


class MixTests(unittest.TestCase):
    def setUp(self):
        t = np.arange(SR * 3) / SR
        self.original = (0.28 * np.sin(2 * np.pi * 220 * t) * (t > 1) * (t < 2)).astype('float32')
        self.music = np.column_stack(
            (0.23 * np.sin(2 * np.pi * 330 * t), 0.21 * np.sin(2 * np.pi * 440 * t))
        ).astype('float32')

    def test_door_move_hashes_and_locality_with_and_without_duck(self):
        event = cue(0.1)
        before = [signature(a) for a in [self.music, self.original]]
        for duck in (True, False):
            a = mixer.mix(self.original, self.music, [event], SR, 3, duck=duck)
            b = mixer.mix(self.original, self.music, [dict(event, time=2.2)], SR, 3, duck=duck)
            for key in ['original', 'music']:
                self.assertEqual(signature(a[key]), signature(b[key]))
            for key in ['effects', 'mix']:
                self.assertNotEqual(signature(a[key]), signature(b[key]))
                np.testing.assert_array_equal(a[key][SR : 2 * SR], b[key][SR : 2 * SR])
            np.testing.assert_array_equal(
                a['effects'][4800 : 4800 + 20000], b['effects'][105600 : 105600 + 20000]
            )
            self.assertFalse(np.shares_memory(a['original'], self.original))
            self.assertFalse(np.shares_memory(a['music'], self.music))
        self.assertEqual([signature(a) for a in [self.music, self.original]], before)

    def test_duck_is_original_activity_only_and_has_finite_release(self):
        ordinary = mixer.mix(self.original, self.music, [], SR, 3)
        avoided = mixer.mix(self.original, self.music, [cue(0.2, 'impact')], SR, 3, duck=True)
        for region in [slice(0, SR // 2), slice(int(2.4 * SR), 3 * SR)]:
            np.testing.assert_array_equal(ordinary['music'][region], avoided['music'][region])
        region = slice(int(1.2 * SR), int(1.8 * SR))
        self.assertAlmostEqual(
            float(avoided['music'][region].std() / ordinary['music'][region].std()), 0.35, places=5
        )
        muted = mixer.mix(self.original, self.music, [cue(0, 'chime')], SR, 3, original_gain=0, duck=True)
        np.testing.assert_array_equal(muted['music'], ordinary['music'])
        np.testing.assert_array_equal(muted['original'], 0)

    def test_sample_accurate_import_gain_pan_and_late_truncation(self):
        sound = np.array([[0.4, -0.7], [0.25, 0.03], [-0.2, 0.4]], 'float32')
        saved = sound.copy()
        events = [cue(1234 / SR, samples=sound, gain=0.5), cue(3 - 1 / SR, samples=sound, gain=1.5)]
        with patch.object(mixer, 'effect', side_effect=AssertionError('must use supplied recording')):
            r = mixer.mix(None, None, events, SR, 3, fx_gain=0.4)
        np.testing.assert_array_equal(r['effects'][1234:1237], sound * 0.5 * 0.4)
        np.testing.assert_array_equal(r['mix'][-1], sound[0] * 1.5 * 0.4)
        np.testing.assert_array_equal(r['effects'][:1234], 0)
        np.testing.assert_array_equal(r['effects'][1237:-1], 0)
        np.testing.assert_array_equal(r['original'], 0)
        np.testing.assert_array_equal(r['music'], 0)
        np.testing.assert_array_equal(sound, saved)
        self.assertEqual(r['attenuation'], 1)

    def test_multi_event_overlap_mono_and_stereo_padding(self):
        a = np.full(200, 0.15, 'float32')
        b = np.full((300, 1), 0.1, 'float32')
        x = mixer.mix(
            a,
            b,
            [cue(0, samples=a), cue(0, samples=b), cue(0, mute=True)],
            SR,
            1,
            original_gain=0.5,
            music_gain=0.5,
            fx_gain=0.5,
        )
        for key in ['original', 'music', 'effects', 'mix']:
            self.assertEqual(x[key].shape, (SR, 2))
            self.assertEqual(x[key].dtype, np.float32)
            np.testing.assert_array_equal(x[key][300:], 0)
        np.testing.assert_allclose(x['mix'][:200], 0.25)
        np.testing.assert_allclose(x['mix'][200:300], 0.1)
        self.assertAlmostEqual(x['peak'], 0.25, places=6)

    def test_master_peak_control_does_not_change_stems_or_far_samples(self):
        original = np.full((SR * 3, 2), 0.1, 'float32')
        burst = np.ones((32, 2), 'float32')
        effects = [cue(1.2, samples=burst, gain=1.5), cue(1.2, samples=burst, gain=1.5)]
        r = mixer.mix(original, None, effects, SR, 3, fx_gain=1)
        self.assertLessEqual(r['peak'], 0.980001)
        self.assertGreater(r['peak'], 0.97)
        self.assertAlmostEqual(r['attenuation'], 0.98 / 3.1, places=6)
        self.assertAlmostEqual(float(np.max(r['effects'])), 3, places=5)
        np.testing.assert_array_equal(r['original'], original)
        np.testing.assert_array_equal(r['mix'][:SR], original[:SR])
        np.testing.assert_array_equal(r['mix'][2 * SR :], original[2 * SR :])
        # Gain change is smooth on the steady source immediately before the transient.
        self.assertLess(np.max(abs(np.diff(r['mix'][SR : round(1.2 * SR), 0]))), 0.001)

    def test_short_tail_opposite_channels_and_empty_mix(self):
        for frames in [2401, 2407, 5999]:
            a = np.zeros((frames, 2), 'float32')
            a[-1] = [-1.5, 1.5]
            d = mixer.mix(a, None, [], SR, frames / SR)
            self.assertEqual(d['mix'].shape, (frames, 2))
            self.assertLessEqual(d['peak'], 0.980001)
            self.assertAlmostEqual(d['mix'][-1].sum(), 0.0)
        e = mixer.mix(None, None, [], SR, 1)
        self.assertEqual((e['peak'], e['attenuation']), (0, 1))

    def test_malformed_data_and_event_rejection(self):
        e = cue(0.2)
        for events in [
            None,
            [e, e],
            [dict(e, id='bad')],
            [cue(-1)],
            [cue(3)],
            [cue(float('inf'))],
            [cue(0.1, 'what')],
            [cue(0.1, mute='False')],
            [cue(0.1, gain=1.6)],
            [cue(0.1, gain=True)],
            [cue(0.1, samples=np.full(30, np.nan))],
            [cue(0.1, samples=np.empty((4, 3)))],
            [cue(0.1, samples=np.array([0.3, 0.4]))] * 257,
        ]:
            with self.assertRaises(ValueError):
                mixer.mix(None, None, events, SR, 3)
        for params in [dict(music_gain=-1), dict(duck=1), dict(original_gain=float('nan'))]:
            with self.assertRaises(ValueError):
                mixer.mix(None, None, [], SR, 1, **params)
        with self.assertRaises(ValueError):
            mixer.mix(np.array([np.inf]), None, [], SR, 1)
        with self.assertRaises(ValueError):
            mixer.mix(None, None, [], SR, 999)


if __name__ == '__main__':
    unittest.main()
