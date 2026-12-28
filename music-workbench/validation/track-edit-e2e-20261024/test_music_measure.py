"""Local, synthetic MP3 files only."""

import json
import math
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import soundfile as sf

import music_measure as meter


class MusicMeasureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.path = Path(tmp.name) / 'complete.mp3'
        cls.rate = 44100
        t = np.arange(cls.rate * 2) / cls.rate
        tone = .5 * np.sin(2 * np.pi * 440 * t)
        tone[t < .75] = 0
        sf.write(cls.path, np.column_stack((tone, -tone)), cls.rate, format='MP3')

    def test_stereo_rms_does_not_cancel_and_matches_decoded_samples(self):
        value = meter.measure(self.path, 1, 1.75)
        decoded, rate = sf.read(self.path)
        samples = decoded[rate:round(1.75 * rate)]
        rms = math.sqrt(np.mean(samples ** 2))
        peak = np.amax(np.abs(samples))
        self.assertEqual(value, {'start': 1., 'end': 1.75,
                                 'rms_dbfs': round(20 * math.log10(rms), 1),
                                 'peak_dbfs': round(20 * math.log10(peak), 1)})
        self.assertAlmostEqual(value['rms_dbfs'], -9, delta=1)
        self.assertAlmostEqual(value['peak_dbfs'], -6, delta=1)
        json.dumps(value, allow_nan=False)

    def test_parallel_meter_requests_serialize_native_opens(self):
        import concurrent.futures
        from reference_audio import DECODE_LOCK
        from threading import Barrier
        gate = Barrier(8)
        def read(_):
            gate.wait(timeout=10)
            return meter.measure(self.path, 1, 1.75)
        reader = meter._MP3Reader
        def check(*args):
            self.assertTrue(DECODE_LOCK.locked())
            return reader(*args)
        with patch.object(meter, '_MP3Reader', side_effect=check):
            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
                results = list(pool.map(read, range(8)))
        self.assertTrue(all(r == results[0] for r in results))

    def test_silent_segment_reports_finite_floor(self):
        value = meter.measure(str(self.path), .05, .5)
        self.assertEqual(value, {'start': .05, 'end': .5, 'rms_dbfs': -100., 'peak_dbfs': -100.})

    def test_long_mono_selection_is_bounded_from_actual_start(self):
        path = self.path.with_name('long.mp3')
        rate = 16000
        with sf.SoundFile(path, 'w', samplerate=rate, channels=1, format='MP3') as output:
            silent = np.zeros(rate)
            for _ in range(65):
                output.write(silent)
        reads = []

        class Counted(meter._MP3Reader):
            def read(self, frames=-1, **kwargs):
                reads.append(frames)
                return super().read(frames, **kwargs)

        with patch.object(meter, '_MP3Reader', Counted):
            value = meter.measure(path, 2.5, 64.5)
        self.assertEqual((value['start'], value['end']), (2.5, 62.5))
        self.assertEqual(sum(reads), 60 * rate)
        self.assertTrue(all(0 < n <= meter._BLOCK for n in reads))

    def test_invalid_intervals_fail_before_a_partial_result(self):
        for start, end in [(-1, 1), (1, 1), (1, .5), (0, 2.1), (0, 1e-12),
                           (0, math.inf), (math.nan, 1), (0, math.nan), (0, 10**500),
                           (True, 1.2), (0, '1'), (None, 1)]:
            with self.subTest(start=start, end=end), self.assertRaises(ValueError):
                meter.measure(self.path, start, end)

    def test_only_local_mp3_audio_is_accepted(self):
        fake = self.path.with_name('renamed.mp3')
        sf.write(fake, np.zeros(44100), 44100, format='WAV')
        for path in (fake, self.path.with_suffix('.part'), self.path.with_name('missing.mp3'),
                     'https://media.invalid/sample.mp3', None):
            with self.subTest(path=path), self.assertRaises(ValueError):
                meter.measure(path, 0, .5)


if __name__ == '__main__':
    unittest.main()
