"""Offline regression checks for the editable melody contract."""
from copy import deepcopy
import io
import struct
import unittest

import mido
import numpy as np

import p1_melody as melody


def humming(sr=16000):
    # A short portamento, repeated G separated by silence, then a descending E.
    t = np.arange(round(sr * 3.6)) / sr
    voice = np.zeros_like(t)
    for i, (start, end, pitch) in enumerate(((.15, .77, 60), (.89, 1.57, 67),
                                             (1.85, 2.51, 67), (2.6, 3.36, 64))):
        local = np.maximum(0., t - start)
        contour = pitch + .18 * np.sin(2 * np.pi * 5 * t)
        if i == 1:
            contour -= 4 * np.clip(1 - local / .16, 0, 1)
        phase = np.cumsum(2 * np.pi * 440 * 2 ** ((contour - 69) / 12) / sr)
        amp = np.clip(np.minimum(local, end - t) / .03, 0, 1)
        voice += amp * (.32 * np.sin(phase) + .17 * np.sin(phase * 2) + .08 * np.sin(phase * 3))
    return voice


def note(a, b, n, v=92):
    return dict(start=a, end=b, pitch=n, velocity=v)


class MelodyTests(unittest.TestCase):
    def test_voice_slide_repeated_note_rest_and_stereo(self):
        for sr in (8000, 16000, 44100, 48000):
            x = humming(sr)
            notes = melody.detect(np.stack([x, x * .75], axis=1), sr)
            self.assertEqual([n['pitch'] for n in notes], [60, 67, 67, 64])
            for n, onset in zip(notes, (.15, .89, 1.85, 2.6)):
                self.assertAlmostEqual(n['start'], onset, delta=.03)
                self.assertTrue(0 < n['velocity'] <= 127)
            self.assertGreater(notes[2]['start'] - notes[1]['end'], .2)
            self.assertEqual(melody.from_midi(melody.to_midi(notes)), notes)

    def test_opposite_polarity_hum_survives_midi_round_trip(self):
        voice = humming()
        for gain in (-1., -.999):
            stereo = np.column_stack((voice, gain * voice))
            notes = melody.detect(stereo, 16000)
            self.assertEqual([n['pitch'] for n in notes], [60, 67, 67, 64])
            self.assertEqual(melody.from_midi(melody.to_midi(notes)), notes)

    def test_silence_short_noise_dc_and_bad_audio(self):
        for data in (np.zeros(16000), np.ones(16000), np.zeros((16000, 2)), np.ones(12),
                     np.random.default_rng(9).normal(0, .15, 32000)):
            self.assertEqual(melody.detect(data, 16000), [])
        for data in (np.array([np.inf]), np.array([np.nan]), np.zeros((2400, 3)), np.ones((2, 48000))):
            with self.assertRaises(ValueError):
                melody.detect(data, 16000)
        self.assertEqual([n['pitch'] for n in melody.detect((humming() * 32767).astype('int16'), 16000)],
                         [60, 67, 67, 64])

    def test_arrangement_is_separate_deterministic_and_bounded(self):
        lead = [note(.12, .55, 60), note(.6, 1.3, 64), note(1.65, 2.2, 67), note(2.5, 3.8, 72)]
        original = deepcopy(lead)
        tracks = []
        for style in ('pop', 'folk', 'waltz'):
            track = melody.arrange(lead, style, 3.75)
            self.assertTrue(track)
            self.assertEqual(track, melody.arrange(lead, style, 3.75))
            self.assertTrue(all(0 <= n['start'] < n['end'] <= 3.75 for n in track))
            self.assertEqual(lead, original)
            self.assertNotIn(track, tracks)
            tracks.append(track)
        self.assertEqual(melody.arrange([], 'pop', 1), [])

    def test_preview_sample_counts_peak_and_timbres(self):
        voices = []
        for instrument in ('piano', 'guitar', 'bass', 'lead'):
            audio = melody.render([note(.1, .5, 69), note(.3, .65, 72)], 22050, 1.2345, instrument)
            self.assertEqual(audio.shape, (round(22050 * 1.2345),))
            self.assertEqual(audio.dtype, np.float32)
            self.assertTrue(np.isfinite(audio).all())
            self.assertGreater(np.max(abs(audio)), .1)
            self.assertLessEqual(np.max(abs(audio)), .95)
            self.assertFalse(np.any(audio[:2205]))
            self.assertFalse(np.any(audio[round(.65*22050):]))
            self.assertTrue(all(not np.array_equal(audio, v) for v in voices))
            voices.append(audio)

    def test_midi_overlapping_same_pitch_and_velocity(self):
        expected = [note(0, 2.25, 60, 80), note(.125, .25, 60, 63),
                    note(.25, .5, 60, 100), note(.25, .55, 67, 101)]
        data = melody.to_midi(expected)
        self.assertEqual(data[:4], b'MThd')
        self.assertEqual(melody.from_midi(data), expected)

    def test_midi_tempo_map_and_percussion(self):
        midi = mido.MidiFile(type=1, ticks_per_beat=480)
        t = midi.add_track()
        t.append(mido.MetaMessage('set_tempo', tempo=500000))
        t.append(mido.MetaMessage('set_tempo', tempo=1000000, time=480))
        v = midi.add_track()
        v.append(mido.Message('note_on', note=36, channel=9))
        v.append(mido.Message('note_on', note=64, velocity=90, time=240))
        v.append(mido.Message('note_on', note=64, velocity=0, time=720))
        data = io.BytesIO()
        midi.save(file=data)
        self.assertEqual(melody.from_midi(data.getvalue()), [note(.25, 1.5, 64, 90)])

    def test_invalid_events_and_limits(self):
        for row in (note(1, 0, 65), note(0, 1, 128), note(0, .3, 63.5),
                    note(0, 1, 33, False), note(0, float('nan'), 42)):
            with self.assertRaises(ValueError):
                melody.to_midi([row])
        with self.assertRaises(ValueError):
            melody.to_midi([note(0, .1, 61)] * 4097)
        with self.assertRaises(ValueError):
            melody.render([], 48000, 1201., 'lead')
        with self.assertRaises(ValueError):
            melody.arrange([], 'missing', 4)
        with self.assertRaises(ValueError):
            melody.render([], 16000, 4., 'missing')
        midi = melody.to_midi([note(0, .1, 65)])
        overlong = midi[:18] + struct.pack('>I', 10) + bytes([128] * 10)
        for data in (b'', b'X' * 600000, midi[:-3], midi + b'junk', overlong):
            with self.assertRaises(ValueError):
                melody.from_midi(data)


if __name__ == '__main__':
    unittest.main()
