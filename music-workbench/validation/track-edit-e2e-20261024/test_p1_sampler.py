"""No microphone, user recordings, models or network: synthetic vowel fixtures only."""
from pathlib import Path
import tempfile
import unittest

import numpy as np
import soundfile as sf

from p1_sampler import render_sample


def vowel(rate=44100, duration=1.6, hz=220., alternative=False):
    t = np.arange(round(rate * duration)) / rate
    x = np.zeros_like(t)
    # Two vowel-like harmonic envelopes, with the same known fundamental.
    amplitudes = ([1, .33, .08, .13, .42, .17, .09, .05] if alternative
                  else [1, .13, .61, .46, .08, .22, .12, .06])
    for i, amp in enumerate(amplitudes, 1):
        x += amp * np.sin(2 * np.pi * i * hz * t + .18 * i)
    x *= .32 * np.clip(np.minimum(t - .15, duration - .05 - t) / .06, 0, 1)
    x[:int(.12 * rate)] = np.random.default_rng(132).normal(0., .1, int(.12 * rate))
    return x


def note(start, end, pitch, velocity=96):
    return dict(start=start, end=end, pitch=pitch, velocity=velocity)


def fundamental(audio, sr):
    spec = np.abs(np.fft.rfft(audio * np.hanning(len(audio)), n=131072))
    return np.argmax(spec) * sr / 131072


class SamplerTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / 'voice.wav'
        x = vowel()
        sf.write(self.path, np.stack([x, x * .85], axis=1), 44100, subtype='PCM_24')

    def test_reversed_stereo_polarity_keeps_vowel_pitch(self):
        x = vowel()
        sf.write(self.path, np.column_stack((x, -x)), 44100, subtype='PCM_24')
        audio = render_sample(self.path, [note(0, 1, 57)], 16000, 1.)
        self.assertAlmostEqual(fundamental(audio, 16000), 220, delta=1)

    def test_pitch_clock_rests_join_and_envelope(self):
        sr = 22050
        notes = [note(.125, 1.25, 57), note(1.45, 2.35, 64), note(2.56, 2.61, 59)]
        audio = render_sample(self.path, notes, sr, 2.743)
        self.assertEqual(audio.dtype, np.float32)
        self.assertEqual(len(audio), round(sr * 2.743))
        self.assertLessEqual(np.max(abs(audio)), .95)
        self.assertTrue(np.isfinite(audio).all())
        self.assertFalse(audio[:round(sr * .125)].any())
        self.assertFalse(audio[round(sr * 1.25):round(sr * 1.45)].any())
        self.assertFalse(audio[round(sr * 2.61):].any())
        for row in notes:
            crop = audio[round(row['start'] * sr):round(row['end'] * sr)]
            self.assertEqual((crop[0], crop[-1]), (0, 0))
            self.assertLess(np.argmax(abs(crop) > .015) / sr, .012)
            if len(crop) >= .35 * sr:
                hz = fundamental(crop, sr)
                target = 440 * 2 ** ((row['pitch'] - 69) / 12)
                self.assertLess(abs(1200 * np.log2(hz / target)), 5)
        # No discontinuity spike at any periodic seam in the first held vowel.
        body = audio[round(sr * .22):round(sr * 1.17)]
        diff = abs(np.diff(body))
        self.assertLess(diff.max(), np.percentile(diff, 99.9) * 1.4)

    def test_same_voice_two_songs_short_and_long_shared_phrase(self):
        sr = 16000
        slow = [note(.1, 1.15, 57), note(1.25, 2., 60)]
        fast = [note(0, .3, 64), note(.42, .93, 57), note(1., 1.3, 55)]
        a = render_sample(self.path, slow, sr, 2.)
        b = render_sample(self.path, fast, sr, 1.5)
        # Equal note, same envelope and waveform despite a different score and tempo.
        first = a[round(.1 * sr):round(.5 * sr)]
        second = b[round(.42 * sr):round(.82 * sr)]
        np.testing.assert_array_equal(first, second)
        np.testing.assert_array_equal(b, render_sample(self.path, fast, sr, 1.5))
        sf.write(self.path, vowel(alternative=True), 44100)
        other = render_sample(self.path, fast, sr, 1.5)
        self.assertLess(np.corrcoef(second, other[round(.42 * sr):round(.82 * sr)])[0, 1], .95)

    def test_limits_missing_sample_and_unstable_inputs(self):
        notes = [note(.1, .9, 57)]
        with self.assertRaisesRegex(ValueError, '音域'):
            render_sample(self.path, [note(.1, .9, 80)], 16000, 1)
        with self.assertRaises(ValueError):
            render_sample(self.path, [], 16000, 1)
        with self.assertRaises(ValueError):
            render_sample(self.path, notes, 192000, 1)
        with self.assertRaises(ValueError):
            render_sample(self.path, notes, 96000, 1100)
        t = np.arange(16000) / 16000
        for x in (np.zeros(8000), np.ones(1000), np.random.default_rng(1).normal(0., .15, 16000),
                  np.sign(np.sin(2*np.pi*220*t)), .5*np.sin(2*np.pi*(120*t+130*t*t))):
            sf.write(self.path, x, 16000)
            with self.assertRaisesRegex(ValueError, '元音|失真'):
                render_sample(self.path, notes, 16000, 1)


if __name__ == '__main__':
    unittest.main()
