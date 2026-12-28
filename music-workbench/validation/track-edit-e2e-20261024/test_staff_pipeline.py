"""Local, deterministic transcription tests. No external audio or network access."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from xml.etree import ElementTree as ET

import mido
import numpy as np
import soundfile as sf

import staff_pipeline as pipeline

if importlib.util.find_spec('scipy'):
    import staff_transcribe as detector
    import staff_rhythm as rhythm
else:
    detector = None


class TimingTest(unittest.TestCase):
    def test_clock_clip(self):
        pages = [dict(start=0, end=5.1, measures=[dict(start=0, end=2.2),dict(start=2.2, end=5.1)])]
        pipeline._clock(pages, .2, 4)
        self.assertEqual(pages, [dict(start=0, end=4, measures=[dict(start=0, end=2),dict(start=2, end=4)])])

    def test_sung_slide_and_pause(self):
        def note(pitch,start,end):
            return dict(pitch=pitch, start=start, end=end, velocity=88)
        source = [note(60,0,.34),note(61,.34,.41),note(62,.59,.675),note(62,.675,.99)]
        self.assertEqual(pipeline._voices(source), [note(60,0,.41), *source[2:]])
        self.assertEqual(source[0]['end'], .34)

    @unittest.skipUnless(detector, 'Optional scipy')
    def test_silence(self):
        with self.assertRaisesRegex(ValueError, '声音'):
            detector.transcribe(np.zeros(44100), 'melody')

    @unittest.skipUnless(detector, 'Optional scipy')
    def test_meter_and_transpose(self):
        notes = [dict(pitch=51, start=0, end=.49, velocity=90),dict(pitch=71,start=.49,end=1,velocity=84)]
        out = rhythm.prepare(notes,120,0,1,'melody',-3)
        self.assertEqual([n['pitch'] for n in out], [48,68])
        self.assertEqual(out[0]['end'],out[1]['start'])
        self.assertEqual(notes[0]['pitch'],51)


@unittest.skipUnless(detector and (detector.MODELS/'nmp.onnx').exists() and all(
    importlib.util.find_spec(m) for m in ('onnxruntime','verovio','resvg_py')), 'Optional local score worker and model')
class RecognitionTest(unittest.TestCase):
    chords = [(48,60,64,67),(48,62,65,69),(47,59,62,67),(48,60,64,67),
              (43,59,62,67),(45,60,64,69),(41,60,65,69),(43,59,62,67)]
    tune = [67,69,72,76,74,72,69,67,64,67,69,72,71,67,64,60]

    def test_chords_and_harmonic_rejection(self):
        t = np.arange(44100) / 44100
        pieces = []
        for notes in self.chords:
            y = sum(.095 / h * np.sin(t * 440 * (2**((p-69)/12)) * h * np.pi * 2)
                    for p in notes for h in range(1,5))
            pieces.append(y*np.minimum(t*260,1)*np.exp(-t*3)*np.clip((.95-t)*30,0,1))
        y = np.concatenate(pieces).astype('float32')
        notes = detector.transcribe(y,'piano')
        self.assertEqual(len(notes),32)
        for i,chord in enumerate(self.chords):
            self.assertEqual(sorted(n['pitch'] for n in notes if abs(n['start']-i)<.15),list(chord))
        self.assertEqual(rhythm.beat_grid(y,notes,60),(60,0))

    def test_melody_roundtrip(self):
        t = np.arange(22050) / 44100
        parts = []
        for note in self.tune:
            f = 440*2**((note-69)/12)
            y = sum(np.sin(2*np.pi*t*f*k)/k**1.75 for k in range(1,6))
            parts.append(y*.42*np.minimum(t*60,1)*np.exp(-t*3.5)*np.clip((.47-t)*18,0,1))
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            sf.write(folder/'analysis.wav',np.repeat(np.concatenate(parts)[:,None],2,axis=1),44100)
            args = dict(title='测试 A & B',mode='melody',meter='4/4',bpm=0,transpose=2)
            (folder/'options.json').write_text(json.dumps(args),encoding='utf-8')
            doc = pipeline.run(folder)
            self.assertEqual(doc['note_count'],16)
            self.assertEqual(doc['tempo'],120)
            self.assertEqual(len(doc['pages'][0]['measures']),4)
            self.assertAlmostEqual(doc['pages'][0]['end'],8.)
            xml = ET.parse(folder/'score.musicxml')
            self.assertEqual(len(xml.findall('.//note/pitch')),16)
            midi = mido.MidiFile(folder/'score.mid')
            self.assertEqual([m.note for m in midi if m.type=='note_on' and m.velocity],
                             [p+2 for p in self.tune])
            self.assertTrue((folder/'score.pdf').read_bytes().startswith(b'%PDF'))
            self.assertGreater((folder/'piano.mp3').stat().st_size,10000)


if __name__ == '__main__':
    unittest.main()
