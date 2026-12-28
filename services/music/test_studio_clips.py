"""Stereo clip integration checks. Run with the project Python and -B."""
import hashlib
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from project import Project, save_json

RATE = 44100
N = 4*RATE


def fixture(folder):
    folder.mkdir(exist_ok=True)
    stems = []
    t = np.arange(N)/RATE
    total = np.zeros((N, 2), dtype='float32')
    for i, (name, label) in enumerate(zip(('vocals','drums','bass','other'), ('人声','鼓','贝斯','其他'))):
        wav = folder/(name+'.wav')
        signal = np.cos((i+1)*220*2*np.pi*t) * (.1 - .012*i)
        audio = np.stack((signal, signal*.7), axis=1).astype('float32')
        sf.write(wav, audio, RATE, subtype='FLOAT')
        stems.append(dict(id=name, label=label, file=wav.name, color='#c9ba72',
                          sha256=hashlib.sha256(wav.read_bytes()).hexdigest()))
        total += audio
    original = folder/'original.wav'
    sf.write(original, total, RATE, subtype='FLOAT')
    save_json(folder/'preparation.json', dict(project_id='acb00346-7506-4f05-b78c-d526e9bea871',
        sample_rate=RATE, song_title='片段测试', frames=N, duration_seconds=N/RATE,
        master_gain=1., separation_seconds=0, tracks=stems, provider='local_upload',
        source_sha256=hashlib.sha256(original.read_bytes()).hexdigest()))
    return Project(folder)


class ClipTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.p = fixture(Path(work.name))
        self.start = self.p.mix()

    def edit(self, op, index=0, track='vocals', **kw):
        return self.p.apply(dict(type='clip_'+op, track_id=track, index=index, **kw),
                            'manual', self.p.state['revision'])

    def test_cross_track_audio_preview_undo_and_reopen(self):
        self.edit('split', frame=RATE)
        self.edit('split', 1, frame=2*RATE)
        np.testing.assert_array_equal(self.p.mix(), self.start)
        self.edit('move', 1, target='drums', frame=2*RATE)
        voice = self.p.audio['vocals']
        expected = self.start.copy()
        expected[RATE:2*RATE] -= voice[RATE:2*RATE]
        expected[2*RATE:3*RATE] += voice[RATE:2*RATE]
        np.testing.assert_allclose(self.p.mix(), expected, atol=1e-7)
        moved = self.p.audio_snapshot()
        self.edit('curve', 1, 'drums', points=[[0,0],[RATE//2,1],[RATE-1,0]])
        actual = self.p.render_track('drums')-self.p.audio['drums']
        np.testing.assert_allclose(actual[2*RATE+RATE//2], voice[RATE+RATE//2], atol=1e-7)
        np.testing.assert_allclose(actual[[2*RATE,3*RATE-1]], 0, atol=1e-7)
        _, path, _ = self.p.track_preview('drums')
        np.testing.assert_array_equal(sf.read(path, dtype='float32')[0], self.p.render_track('drums'))
        saved = self.p.mix()
        self.p.move_history('undo', 4)
        np.testing.assert_array_equal(self.p.mix(), moved.mix())
        self.p.move_history('redo', 5)
        np.testing.assert_array_equal(Project(self.p.directory).mix(), saved)
        self.p.restore_history(0,6)
        np.testing.assert_array_equal(self.p.mix(), self.start)

    def test_same_lane_overlap_fade_and_delete(self):
        self.edit('split', frame=2*RATE)
        self.edit('move', 1, target='vocals', frame=RATE)
        self.assertGreater(self.p.render_track('vocals')[RATE,0], .19)
        self.edit('crossfade', 1, other=0)
        np.testing.assert_allclose(self.p.mix()[:3*RATE], self.start[:3*RATE], atol=1e-6)
        self.edit('delete', 1)
        np.testing.assert_array_equal(self.p.render_track('vocals')[2*RATE:], 0)
        self.edit('fade', side='in', count=RATE//2)
        self.assertEqual(self.p.render_track('vocals')[0,0],0)
        before = self.p.render_track('vocals')
        self.edit('split', frame=RATE//4)
        np.testing.assert_allclose(self.p.render_track('vocals'), before, atol=1e-7)

    def test_invalid_edits_never_mutate_audio(self):
        for args in (dict(op='move', target='other', frame=1), dict(op='curve',points=[[0,1],[3,0]]),
                     dict(op='curve',points=[[0,1],[N-1,1.5]]), dict(op='split',frame=-1),
                     dict(op='fade',side='in',count=True), dict(op='move',target='missing',frame=0)):
            with self.assertRaises(ValueError):
                self.edit(**args)
        self.assertEqual(self.p.state['revision'],0)
        np.testing.assert_array_equal(self.p.mix(), self.start)


if __name__ == '__main__':
    unittest.main()
