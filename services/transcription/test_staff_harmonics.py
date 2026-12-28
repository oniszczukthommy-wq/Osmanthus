"""Regression examples for coincident partials and quieter upper voices."""
import importlib.util
import unittest

import numpy as np

if importlib.util.find_spec('scipy'):
    import staff_transcribe as detector
else:
    detector = None


def event(key, confidence, start=0., end=.6):
    return dict(pitch=key, velocity=confidence, start=start, end=end)


def synthesize(voicing, seed=510619, count=80):
    """Play independently decaying, slightly inharmonic strings with staggered attacks."""
    rng = np.random.default_rng(seed)
    expected, sections = [], []
    position = 0.
    for _ in range(count):
        span = rng.choice([.5, .84, .66, .74])
        mix = np.zeros(round(detector.SR * span))
        root = rng.integers(35, 66)
        offsets = voicing
        if offsets is None:
            options = [(0,16,19), (0,12,24), (0,12,16,19), (0,7,15),
                       (0,3,7,10), (0,7,19), (0,24)]
            offsets = options[rng.integers(0, len(options))]
        for interval in offsets:
            start = rng.choice([0, 0, .005, .007, .011, .065]) if interval else 0.
            offset = round(start * detector.SR)
            time = np.arange(len(mix)-offset) / detector.SR
            pitch = root + interval
            freq = 440 * 2**((pitch-69)/12)
            slope, decay = rng.uniform(.72, 1.6), rng.uniform(1.5, 4.)
            stiffness = rng.choice([0, .00002, .00018, .0007])
            end = rng.uniform(.80, .99)*span - start
            attack = np.minimum(time*rng.uniform(80, 250), 1)
            envelope = attack * np.exp(-time*decay) * np.clip((end-time)*30, 0, 1)
            gain = rng.uniform(.2,.7) if interval >= 12 else rng.uniform(.8,1)
            voice = np.zeros_like(time)
            for h in range(1, rng.integers(7, 15)):
                angle = time*freq*h*np.pi*2*np.sqrt(1 + stiffness*h*h)
                voice += .09/h**slope * np.sin(angle + rng.uniform(-np.pi, np.pi)) * np.exp(-.15*h*time)
            mix[offset:] += gain * voice * envelope
            expected.append((position + start, pitch))
        sections.append(mix)
        position += span
    return np.concatenate(sections).astype('float32'), expected


def errors(expected, events):
    """One-to-one matches by pitch with a 150 ms onset tolerance. No offset scoring."""
    remaining = events.copy()
    missed = 0
    for start, pitch in expected:
        match = next((n for n in remaining
                      if n['pitch'] == pitch and abs(n['start']-start) < .15), None)
        if match:
            remaining.remove(match)
        else:
            missed += 1
    return len(remaining), missed


@unittest.skipUnless(detector, 'Optional scipy')
class PartialFilterTest(unittest.TestCase):
    def test_weak_octave_has_independent_upper_partials(self):
        time = np.arange(detector.SR) / detector.SR
        phase = time * 220 * 2*np.pi
        base = np.sin(phase) + .2*np.sin(2*phase)
        candidates = [event(57, 96), event(69, 88)]
        self.assertEqual(detector._reject_partials(candidates, base), candidates[:1])
        upper = sum(.27/h * np.sin(2*h*phase) for h in range(1, 6))
        self.assertEqual(detector._reject_partials(candidates, base+upper), candidates)

    def test_two_coincident_partials(self):
        # A4's third and E5's second partial overlap near E6. Neither alone
        # explains the whole measured amplitude.
        phase = np.arange(detector.SR) / detector.SR * 440 * 2*np.pi
        audio = np.sin(phase) + np.sin(1.5*phase) + .7*np.sin(3*phase)
        notes = [event(69, 95), event(76, 93), event(88, 72)]
        self.assertEqual(detector._reject_partials(notes, audio), notes[:2])

    def test_rearticulated_or_sustained_high_note(self):
        phase = np.arange(detector.SR) / detector.SR * 220 * 2*np.pi
        audio = np.sin(phase) + .3*np.sin(2*phase)
        for start,end in ((.25,.6), (0.,.9)):
            notes = [event(57, 95), event(69, 72, start, end)]
            self.assertEqual(detector._reject_partials(notes, audio), notes)

    @unittest.skipUnless(detector and (detector.MODELS/'nmp.onnx').is_file()
                         and importlib.util.find_spec('onnxruntime'), 'Optional local piano model')
    def test_varied_octaves_and_chords(self):
        extra = missed = total = 0
        for voicing in ((0,), (0,4,7), (0,7,12,16), (0,12), (0,12,24), None):
            wave, expected = synthesize(voicing)
            false_positives, false_negatives = errors(expected, detector.transcribe(wave, 'piano'))
            if voicing == (0,12):
                self.assertLessEqual(false_negatives, 16)
            extra += false_positives
            missed += false_negatives
            total += len(expected)
        # Tolerate small differences between inference backends.
        self.assertLess(missed / total, .09)
        self.assertLess(extra / total, .10)


if __name__ == '__main__':
    unittest.main()
