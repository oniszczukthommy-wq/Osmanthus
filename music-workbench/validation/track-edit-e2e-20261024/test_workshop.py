"""End-to-end version, input and consent checks using offline audio fixtures."""

from pathlib import Path
import base64
import io
import json
import tempfile
import unittest
from unittest.mock import Mock, patch
import uuid

import numpy as np
import soundfile as sf

import p1_melody
import p1_singers
import p1_sampler
from refine import Refine
from mv_bridge import MVHandoffs
from test_p1_sampler import vowel
from test_refine import FFMPEG, needs_encoder, tone
import workshop


def uid():
    return str(uuid.uuid4())


def wave(x, rate=16000):
    raw = io.BytesIO()
    sf.write(raw, x, rate, format='WAV')
    return raw.getvalue()


class WorkshopIntegration(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.store = Refine(self.root, None, MVHandoffs(self.root, FFMPEG))
        self.key = self.store.create(tone(8), 'Quick.wav')
        self.notes = [
            dict(start=0, end=0.45, pitch=57, velocity=90),
            dict(start=0.52, end=0.91, pitch=60, velocity=75),
        ]

    def state(self):
        return self.store.read(self.key)

    def data(self, mode='notes', **kw):
        params = dict(
            revision=self.state()['revision'], request_id=uid(), mode=mode, start=1, end=2, notes=self.notes
        )
        return {**params, **kw}

    def apply(self, vid):
        self.store.update(self.key, dict(revision=self.state()['revision'], active=vid))

    def call(self, suffix, body=None, headers=None):
        h = Mock()
        raw = body if isinstance(body, bytes) else json.dumps(body).encode()
        h.rfile = io.BytesIO(raw)
        h.wfile = io.BytesIO()
        h.headers = {'X-Osmanthus-Edit': '1', 'Content-Length': str(len(raw)), **(headers or {})}
        h.json.side_effect = lambda status, payload: (status, payload)
        h.serve.side_effect = lambda path: (200, path)
        result = workshop.handle(
            h, self.store, '/api/workshop/' + self.key + '/' + suffix, {}, body is not None
        )
        return result if result else (200, h.wfile.getvalue())

    def test_cross_site_invalid_request_and_retries(self):
        body = self.data()
        for headers in (
            {'X-Osmanthus-Edit': ''},
            {'Sec-Fetch-Site': 'cross-site'},
            {'Sec-Fetch-Site': 'same-site'},
        ):
            self.assertEqual(self.call('create', body, headers)[0], 403)
        self.assertEqual(self.call('create', dict(body, notes=[dict(self.notes[0], pitch=128)]))[0], 400)
        self.assertEqual(self.call('create', dict(body, notes=[dict(self.notes[0], start=-1)]))[0], 400)
        self.assertEqual(self.call('create', dict(body, end=200))[0], 400)
        self.assertEqual(self.state()['revision'], 0)
        self.assertEqual(self.call('create', body)[0], 201)
        self.assertEqual(self.call('create', body)[1]['version'], body['request_id'])
        self.assertEqual(self.call('create', dict(body, request_id=uid()))[0], 409)
        self.assertEqual(self.state()['revision'], 1)
        self.assertEqual(self.state()['active'], 'original')
        self.assertEqual(self.call('part/' + body['request_id'] + '/../../x')[0], 404)

    def test_preview_and_midi_round_trip_do_not_modify_song(self):
        body = self.data(instrument='piano')
        code, raw = self.call('preview', body)
        self.assertEqual(code, 200)
        self.assertEqual(sf.info(io.BytesIO(raw)).duration, 1)
        payload = self.call('midi-export', body)[1]
        midi = base64.b64decode(payload['midi'])
        imported = self.call('midi-import', json.dumps(body).encode() + b'\n' + midi)[1]['notes']
        self.assertEqual([n['pitch'] for n in imported], [57, 60])
        self.assertAlmostEqual(imported[0]['start'], 0)
        full = self.call('midi-export', dict(body, absolute=True))[1]
        self.assertAlmostEqual(p1_melody.from_midi(base64.b64decode(full['midi']))[0]['start'], 1)
        self.assertEqual(self.state()['revision'], 0)

    def test_isolated_edit_keeps_prior_track_and_current_lyrics(self):
        first = workshop.candidate(self.store, self.key, self.data())
        self.apply(first)
        other = workshop.candidate(self.store, self.key, self.data('arrange', start=4, end=7))
        self.apply(other)
        current = self.state()
        catalog = workshop.inspect_song(self.store, current)
        self.assertEqual(catalog['tracks'][0]['version'], first)
        self.assertEqual(len(catalog['tracks']), 3)
        for vid in (first, other):
            data, sr = sf.read(self.store.audio(current, vid))
            if vid == first:
                before = data
            else:
                np.testing.assert_array_equal(before[: 4 * sr], data[: 4 * sr])
        self.store.update(
            self.key, dict(revision=current['revision'], lines=[dict(start=0.1, end=2, text='现在')])
        )
        self.assertEqual(self.call('score/' + other)[1]['lines'][0]['text'], '现在')

    def test_backing_idempotent_gain(self):
        original = workshop.candidate(self.store, self.key, self.data('backing', gain=0.37, style='folk'))
        self.apply(original)
        t = workshop.inspect_song(self.store, self.state())['tracks'][0]
        self.assertEqual(t['gain'], 0.37)
        revised = workshop.candidate(
            self.store,
            self.key,
            self.data(target=t['id'], notes=t['notes'], instrument=t['instrument'], gain=t['gain']),
        )
        x, _ = sf.read(self.store.audio(self.state(), original))
        y, _ = sf.read(self.store.audio(self.state(), revised))
        np.testing.assert_allclose(x, y, rtol=0, atol=1e-7)

    def test_full_audio_part_longer_than_three_minutes(self):
        raw = wave(vowel(8000, 181), 8000)
        self.key = self.store.create(raw, 'long.wav')
        vid = workshop.candidate(self.store, self.key, self.data('audio', start=0, end=181), raw)
        self.apply(vid)
        track = workshop.inspect_song(self.store, self.state())['tracks'][0]
        new = workshop.candidate(
            self.store, self.key, self.data('audio', target=track['id'], start=0, end=181), raw
        )
        self.assertEqual(sf.info(self.store.audio(self.state(), new)).duration, 181)

    @needs_encoder
    def test_deleted_lyrics_never_reappear_in_mv(self):
        state = self.state()
        state.update(original_text='原曲副歌', lines=[dict(start=3, end=8, section='副歌', text='原曲副歌')])
        self.store.save(state)
        vid = workshop.candidate(self.store, self.key, self.data('sections', order=[0]))
        self.apply(vid)
        result = self.store.handoff(self.key, dict(revision=self.state()['revision']))
        self.assertEqual((result['lyrics'], result['timed_lyrics']), ('', []))
        self.apply('original')
        self.assertEqual(self.state()['lines'][0]['text'], '原曲副歌')

    def test_repeat_independently_after_adding_instrument(self):
        self.store.update(
            self.key,
            dict(
                revision=0,
                lines=[
                    dict(start=0, end=4, section='主歌', text='慢'),
                    dict(start=4, end=8, section='副歌', text='快'),
                ],
            ),
        )
        for params in [self.data('sections', order=[0, 1, 1]), self.data()]:
            params['revision'] = self.state()['revision']
            self.apply(workshop.candidate(self.store, self.key, params))
        parts = workshop.inspect_song(self.store, self.state())['sections']
        self.assertEqual([p['label'] for p in parts], ['主歌', '副歌', '副歌'])
        self.apply(workshop.candidate(self.store, self.key, self.data('sections', order=[2, 0])))
        self.assertEqual([r['text'] for r in self.state()['lines']], ['快', '慢'])

    def test_bound_voice_preview_two_songs_and_revocation_during_render(self):
        sid = p1_singers.create(
            self.store, dict(name='自制元音', source='own', authorized=True), wave(vowel(16000)), b''
        )
        first = self.key
        second = self.store.create(tone(7), '另一个速度.wav')
        sample = dict(instrument='sample', singer=sid, sample_consent=True)
        self.assertEqual(self.call('preview', self.data(**sample))[0], 400)
        for self.key in (first, second):
            p1_singers.bind(self.store, self.key, sid, None)
            self.assertEqual(self.call('preview', self.data(instrument='sample', singer=sid))[0], 400)
            self.assertEqual(self.call('preview', self.data(**sample))[1][:4], b'RIFF')
            args = self.data(**sample)
            if self.key == second:
                args['notes'] = [dict(n, start=n['start'] * 0.85, end=n['end'] * 0.85) for n in self.notes]
            self.assertEqual(self.call('create', args)[0], 201)
        render = p1_sampler.render_sample

        def revoke(*args):
            result = render(*args)
            p1_singers.revoke(self.store, sid)
            return result

        with patch.object(p1_sampler, 'render_sample', side_effect=revoke):
            self.assertEqual(self.call('create', self.data(**sample))[0], 400)
        for self.key in (first, second):
            self.assertEqual(len(self.state()['versions']), 1)
            self.assertEqual(self.call('preview', self.data(**sample))[0], 400)
            self.assertFalse(list((self.store.folder(self.key) / 'workshop').glob('.draft-*')))
