"""CPU-only fixture covering independent stem activity, timing and motion limits."""
import json
import math
import unittest

import numpy as np
from PIL import Image

from p2_reactive import analyze, controls, process_frame


def sources(sr=16000, seconds=4.):
    t = np.arange(round(sr * seconds)) / sr
    d = np.zeros_like(t)
    for beat in (.35, .963, seconds - .40):
        u = t - beat
        region = (u >= 0) & (u < .2)
        x = u[region]
        d[region] += .65 * np.exp(-x * 17) * np.sin(2 * np.pi * (55 * x + 2 * (1 - np.exp(-x * 40))))
    # Add a snare and high-frequency content between hits.
    u = t - 1.45
    region = (u >= 0) & (u < .11)
    x = u[region]
    d[region] += .28 * np.exp(-x * 24) * (np.sin(2 * np.pi * 205 * x) + np.sin(2 * np.pi * 3470 * x))
    v = .35 * np.sin(2 * np.pi * 233 * t) * ((t >= 2.) & (t < 3.))
    return d.astype('f'), v.astype('f')


class ReactiveTest(unittest.TestCase):
    def test_missing_is_distinct_from_silence_and_never_falls_back(self):
        d, v = sources()
        a = analyze(d + v, None, np.array([]), 16000, 4)
        self.assertEqual(a['available'], ['mix'])
        for name in ('drums', 'vocals'):
            self.assertEqual(a[name], [])
        self.assertEqual(controls(a, 'stems', 1, 1), controls(a, 'off', 1, 1))
        self.assertGreater(max(controls(a, 'mix', 1, 1)['zoom']), 1)
        b = analyze(None, np.zeros_like(d), np.zeros_like(v), 16000, 4)
        self.assertEqual(b['available'], ['drums', 'vocals'])
        self.assertEqual(b['drums'], [0.] * 120)
        self.assertEqual(b['vocals'], [0.] * 120)
        self.assertEqual(b['kick_times'], [])
        self.assertEqual(controls(b, 'stems', 1, 1), controls(b, 'off', 1, 1))

    def test_kick_timestamps_do_not_drift_and_channels_are_interchangeable(self):
        for sr in (16000, 22050, 44100, 48000):
            seconds = 24. if sr == 22050 else 4.
            d, v = sources(sr, seconds)
            a = analyze(d + v, np.column_stack((d, d)), np.vstack((v, v)), sr, seconds)
            np.testing.assert_allclose(a['kick_times'], [.35, .963, seconds - .40], atol=.022)
            self.assertEqual(len(a['drums']), math.ceil(seconds * 30))
            self.assertEqual(json.loads(json.dumps(a, allow_nan=False)), a)
            z = np.asarray(controls(a, 'stems', .55, .28)['zoom'])
            ix = np.where((z[1:-1] > z[:-2]) & (z[1:-1] >= z[2:]) & (z[1:-1] > 1.005))[0] + 1
            np.testing.assert_allclose(ix / 30, [.35, .963, seconds - .40], atol=.034)
            self.assertTrue(all(0 <= x <= 1 for name in a['available'] for x in a[name]))

    def test_stereo_phase_does_not_erase_audible_beats_or_vocals(self):
        drums, vocals = sources()
        def stereo(x):
            return np.column_stack((x, -x))

        mono = analyze(drums + vocals, drums, vocals, 16000, 4)
        wide = analyze(stereo(drums + vocals), stereo(drums), stereo(vocals), 16000, 4)
        self.assertEqual(wide['kick_times'], mono['kick_times'])
        self.assertEqual(len(wide['kick_times']), 3)
        for key in ('drums', 'vocals', 'mix'):
            self.assertGreater(max(wide[key]), 0.5)
            np.testing.assert_allclose(wide[key], mono[key], atol=1e-5)

    def test_single_stem_switches_and_independence(self):
        d, v = sources()
        a = analyze(v + d, d, v, 16000, 4)
        both = controls(a, 'stems', .55, .28)
        for name, audio, light in [('zoom', d, None), ('brightness', None, v)]:
            single = controls(analyze(None, audio, light, 16000, 4), 'stems', .55, .28)
            self.assertEqual(single[name], both[name])
            self.assertGreater(max(single[name]), 1.01)
            self.assertEqual(single['brightness' if audio is not None else 'zoom'], [1.] * 120)
        self.assertEqual(controls(a, 'stems', 0, 1)['zoom'], [1.] * 120)
        self.assertEqual(controls(a, 'stems', 1, 0)['brightness'], [1.] * 120)
        self.assertEqual(controls(a, 'off', 1, 1), {'zoom': [1.] * 120, 'brightness': [1.] * 120})
        self.assertEqual(max(both['brightness'][:44]), 1.)
        self.assertEqual(max(both['zoom'][60:90]), 1.)

    def test_fractional_and_short_selections_do_not_extend_sound(self):
        d, v = sources()
        for fps in (24, 29.97, 30, 60):
            a = analyze(d[:4], d[:4], v[:4], 16000, .001, fps)
            self.assertEqual([len(a[k]) for k in a['available']], [1, 1, 1])
            self.assertEqual(len(controls(a, 'mix', .5, 1)['zoom']), 1)
            a = analyze(v[:44000], d, v[:44000], 16000, 4.017, fps)
            self.assertEqual(len(a['vocals']), math.ceil(4.017 * fps))
            self.assertEqual(sum(a['vocals'][math.ceil(2.75 * fps):]), 0.)
            self.assertEqual(sum(a['mix'][math.ceil(2.75 * fps):]), 0.)

    def test_slew_and_reduced_motion_on_abrupt_frames(self):
        for fps in (24, 30, 60):
            values = ([0.] * (fps // 2) + [1.] * (fps // 2)) * 3
            a = dict(duration=3, fps=fps, drums=values, vocals=values)
            for reduced in (True, False):
                c = controls(a, 'stems', 1, 1, reduced)
                for key, cap in [('zoom', 1. if reduced else 1.06),
                                 ('brightness', 1.012 if reduced else 1.12)]:
                    self.assertLessEqual(max(c[key]), cap)
                    self.assertGreaterEqual(min(c[key]), 1.)
                    self.assertLessEqual(max(abs(np.diff(c[key]))), (.05 if reduced else .18) / fps + 1.1e-6)

    def test_frame_identity_crop_rgb_and_clipping(self):
        arr = np.zeros((101, 101, 3), dtype=np.uint8)
        arr[:,:] = [100, 210, 250]
        arr[:, :2] = 0
        arr[50, 50] = [90, 100, 110]
        im = Image.fromarray(arr)
        self.assertIs(process_frame(im, 1, 1), im)
        out = process_frame(im, 1.06, 1.1)
        self.assertEqual(out.size, im.size)
        self.assertEqual(out.getpixel((50, 50)), (99, 110, 121))
        self.assertEqual(out.getpixel((0, 10)), (110, 231, 255))
        self.assertEqual(im.getpixel((0, 10)), (0, 0, 0))

    def test_invalid_inputs(self):
        for sr, duration, fps in [(16000, 0, 30), (16000, float('nan'), 30),
                                  (44100, 1201, 30), (44100.2, 1, 30), (8000, 1, 0)]:
            with self.assertRaises(ValueError):
                analyze(None, None, None, sr, duration, fps)
        for bad in [np.zeros((10, 3)), np.array([np.nan]), np.array([np.inf]), ['a']]:
            with self.assertRaises(ValueError):
                analyze(bad, None, None, 16000, 1)
        for curve in [[0], [float('nan')] * 30, [1.1] * 30, [[0.]] * 30]:
            with self.assertRaises(ValueError):
                controls(dict(duration=1, fps=30, mix=curve), 'mix', 1, 0)
        for mode, zoom, light in [('bad', 1, 1), ('off', -1, 0), ('mix', .5, 1.01)]:
            with self.assertRaises(ValueError):
                controls(dict(duration=1, fps=30), mode, zoom, light)
        for mode, zoom, gain in [('RGBA', 1, 1), ('RGB', .9, 1), ('RGB', 1, 1.13)]:
            with self.assertRaises(ValueError):
                process_frame(Image.new(mode, (2, 2)), zoom, gain)


if __name__ == '__main__':
    unittest.main()
