import unittest
import numpy as np

from score_reference import reference, timbre


class ReferenceTest(unittest.TestCase):
    def test_quiet_and_antiphase(self):
        wave = np.sin(2 * np.pi * np.arange(8000) * 140 / 8000)
        self.assertIsNone(timbre(wave * 0, 8000, [], 1))
        self.assertIsNone(timbre(None, 8000, [], 1))
        source = np.column_stack((wave, -wave))
        self.assertEqual(timbre(source, 8000, [], 1)['style'], 'calm')
        self.assertEqual(timbre(source, 8000, [0, 0.5], 1)['style'], 'pulse')
        self.assertEqual(
            timbre(np.sin(2 * np.pi * np.arange(8000) * 550 / 8000), 8000, [0, 0.5], 1)['style'], 'warm'
        )

    def test_picture_reference_does_not_depend_on_music(self):
        analysis = dict(cuts=[0.1, 0.6, 1.1, 1.6, 2.1, 2.6], motion=[], audio_onsets=[])
        a = reference(None, 8000, analysis, 3)
        self.assertAlmostEqual(a['visual']['bpm'], 120)
        self.assertAlmostEqual(a['visual']['beat_offset'], 0.1)
        b = reference(None, 8000, dict(analysis, cuts=[]), 3)
        self.assertEqual(b['visual']['bpm'], 96)
