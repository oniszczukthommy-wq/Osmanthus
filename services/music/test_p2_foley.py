"""Deterministic synthetic data only. No network, model, audio device or user media."""

import json
import unittest

import numpy as np

import p2_foley as f

SR = 48000
FPS = 12


def clicks(bpm=120, duration=12, offset=0.183, sr=SR):
    a = np.zeros(round(sr * duration), 'float32')
    t = np.arange(round(0.05 * sr)) / sr
    tone = np.sin(t * 5500) * np.exp(-t * 100)
    starts = np.arange(offset, duration, 60 / bpm)
    for j, bt in enumerate(starts):
        i = round(bt * sr)
        a[i : i + len(t)] = tone[: len(a) - i] * (1 if j % 4 == 0 else 0.7)
    return a, starts


def footage():
    x = np.zeros((144, 54, 96), dtype='uint8')
    x[:36] = 20
    x[36:72] = 145
    x[72:108] = 211
    x[108:] = 78
    x[12:20, 12:29, 18:48] = 224
    x[27] = 255
    return x


class FoleyTests(unittest.TestCase):
    def test_hard_cuts_local_motion_and_flash(self):
        frames = footage()
        before = frames.copy()
        result = f.analyze(frames, FPS, None, SR, 12)
        self.assertEqual(result['cuts'], [3, 6, 9])
        self.assertEqual(result['motion'], [1, 1.66667])
        self.assertEqual(len(result['cues']), 5)
        self.assertTrue(all(cue['suggested'] for cue in result['cues']))
        self.assertEqual(result['beat_source'], 'fallback')
        json.dumps(result, allow_nan=False)
        np.testing.assert_array_equal(frames, before)

    def test_reliable_regular_audio_does_not_add_foley_on_every_beat(self):
        for bpm in (60, 72, 87, 96, 116.25, 120, 138, 160, 180):
            with self.subTest(bpm=bpm):
                a, starts = clicks(bpm)
                original = np.column_stack([a, a * 0.5])
                r = f.analyze(np.zeros_like(footage()), 12, original, SR, 12)
                self.assertEqual(r['beat_source'], 'audio')
                self.assertAlmostEqual(r['bpm'], bpm, delta=0.1)
                self.assertLess(np.max(np.abs(starts - r['beats'])), 0.012)
                self.assertEqual(r['cues'], [])
                np.testing.assert_array_equal(original[:, 0], a)

    def test_subdivision_transients_are_not_automatically_effects(self):
        y = clicks(120)[0] + clicks(120, offset=0.433)[0] * 0.5
        r = f.analyze(np.zeros_like(footage()), 12, y, SR, 12)
        self.assertEqual(r['cues'], [])
        self.assertAlmostEqual(r['bpm'], 120, delta=0.1)

    def test_short_silent_irregular_and_visual_fallback(self):
        for original in [None, np.zeros(SR, 'float32')]:
            d = f.analyze(np.zeros((12, 54, 96), 'uint8'), 12, original, SR, 1)
            self.assertEqual((d['beat_source'], d['beat_confidence'], d['cues']), ('fallback', 0, []))
        arr = np.zeros_like(footage())
        arr[::6, 8:23, 8:24] = 235
        d = f.analyze(arr, 12, None, SR, 12)
        self.assertEqual(d['beat_source'], 'visual')
        self.assertAlmostEqual(d['bpm'], 120, delta=0.1)
        y = np.zeros(12 * SR, 'float32')
        for start in [1.4, 5.1, 8.7]:
            i = round(SR * start)
            y[i : i + 200] = np.hanning(200)
        d = f.analyze(np.zeros_like(arr), 12, y, SR, 12)
        self.assertEqual(d['beat_source'], 'fallback')
        self.assertEqual([r['source'] for r in d['cues']], ['audio'] * 3)

    def test_original_attack_is_not_an_extra_effect_at_same_cut(self):
        t = np.arange(900) / SR
        y = np.zeros(12 * SR, 'float32')
        y[3 * SR : 3 * SR + len(t)] = np.sin(t * 5000) * np.exp(-110 * t)
        result = f.analyze(footage(), 12, y, SR, 12)
        cues = [cue for cue in result['cues'] if abs(cue['time'] - 3) < 0.4]
        self.assertEqual(len(cues), 1)
        self.assertEqual((cues[0]['time'], cues[0]['source'], cues[0]['audio_match']), (3, 'cut', True))

    def test_dense_cut_suggestions_bounded_and_sorted(self):
        gray = np.repeat(np.tile(np.array([20, 230], 'uint8'), 60), 6)
        frames = np.broadcast_to(gray[:, None, None], (720, 54, 96))
        cues = f.analyze(frames, 12, None, SR, 60)['cues']
        self.assertEqual(len(cues), 24)
        self.assertGreater(cues[-1]['time'], 52)
        self.assertTrue(all(b['time'] - a['time'] >= 0.34 for a, b in zip(cues, cues[1:])))

    def test_instrumental_not_affected_by_foley_and_visual_accents_affect_it(self):
        d = f.analyze(footage(), 12, clicks(offset=0.025)[0], SR, 12)
        renders = []
        for style in ('pulse', 'warm', 'calm'):
            mix = f.score(d, style, SR, 12)
            self.assertEqual((mix.dtype, mix.shape), (np.float32, (12 * SR, 2)))
            self.assertGreater(mix.std(), 0.015)
            self.assertGreater(np.std(mix[:, 0] - mix[:, 1]), 0.002)
            self.assertLessEqual(np.max(abs(mix)), 0.7)
            np.testing.assert_array_equal(mix[-1], 0)
            np.testing.assert_array_equal(f.score(dict(d, cues=[]), style, SR, 12), mix)
            self.assertFalse(np.array_equal(f.score(dict(d, cuts=[], motion=[]), style, SR, 12), mix))
            renders.append(mix)
        self.assertFalse(np.array_equal(renders[0], renders[1]))
        self.assertFalse(np.array_equal(renders[1], renders[2]))

    def test_effects_have_prompt_attacks_and_quiet_edges(self):
        all_effects = set()
        for kind in f.KINDS:
            hit = f.effect(kind, SR)
            self.assertEqual((hit.dtype, hit.ndim), (np.float32, 1))
            self.assertTrue(np.isfinite(hit).all())
            self.assertLess(np.flatnonzero(np.abs(hit) > 0.01)[0], 0.003 * SR)
            self.assertLessEqual(np.max(np.abs(hit)), 0.8)
            self.assertGreater(hit.std(), 0.025)
            np.testing.assert_array_equal(hit[[0, -1]], 0)
            np.testing.assert_array_equal(f.effect(kind, SR), hit)
            all_effects.add(hit.tobytes())
        self.assertEqual(len(all_effects), 5)

    def test_bad_dimensions_nan_and_over_budget(self):
        frames = footage()
        for movie, fps, audio in [
            (frames, 0, None),
            (frames[:, :, :15], 12, None),
            (frames, 12, np.zeros((SR, 3))),
            (frames, 12, np.full(SR, np.nan)),
            (frames, 12, np.arange(SR)),
        ]:
            with self.assertRaises(ValueError):
                f.analyze(movie, fps, audio, SR, 12)
        for options in [
            ({'bpm': float('inf')}, 'warm', 1),
            ({'beats': [1, 0.5]}, 'calm', 2),
            ({'motion': [99]}, 'pulse', 2),
            ({}, 'unknown', 1),
            ({}, 'warm', 1300),
        ]:
            with self.assertRaises(ValueError):
                f.score(options[0], options[1], SR, options[2])
        with self.assertRaises(ValueError):
            f.effect('unknown', SR)


if __name__ == '__main__':
    unittest.main()
