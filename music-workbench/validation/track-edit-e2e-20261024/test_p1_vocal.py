"""Real local WAV/MIDI, temporary ledgers, no provider or credential access."""

import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
import uuid

import numpy as np
import soundfile as sf

from refine import Refine
import p0_takes as provider
import p1_singers as library
import p1_vocal as vocal


def uid():
    return str(uuid.uuid4())


def tone(seconds):
    stream = io.BytesIO()
    t = np.arange(round(seconds * 16000)) / 16000
    sf.write(stream, 0.2 * np.sin(t * 440 * np.pi), 16000, format='WAV')
    return stream.getvalue()


class VocalTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.store = Refine(self.root, None, None)
        self.a, self.b = [self.store.create(tone(8), name + '.wav') for name in ('快歌', '慢歌')]
        self.singer = self.make_artist()
        for song in (self.a, self.b):
            library.bind(self.store, song, self.singer, None)
        self.enterContext(
            patch.dict(
                os.environ,
                {
                    'MUSIC_PAID_USAGE_DB': str(self.root / 'quota.sqlite3'),
                    vocal.LIMIT: '5',
                    'MUSIC_PAID_RATE_PER_MINUTE': '10',
                    'MUSIC_PAID_MAX_CONCURRENT': '2',
                    'MUSIC_SONG_DAILY_LIMIT': '10',
                    'MUSIC_PAID_TOTAL_LIMIT': '10',
                },
            )
        )
        self.network = self.enterContext(
            patch.object(provider, '_request', side_effect=AssertionError('offline'))
        )
        self.credential = self.enterContext(patch.object(provider, '_credential', return_value='fake'))
        self.api = self.enterContext(patch.object(provider, '_api'))
        self.download = self.enterContext(patch.object(provider, '_download', return_value=tone(6)))

    def tearDown(self):
        self.network.assert_not_called()

    def make_artist(self, seconds=16):
        return library.create(self.store, dict(source='own', name='本地试唱', authorized=True), tone(seconds))

    def data(self, mode='vocal', song=None):
        song = song or self.a
        body = dict(song=song, revision=0, request_id=uid(), confirmed=True, authorized=True, mode=mode)
        if mode != 'clone':
            body['lyrics'] = '唱一首新的歌'
        if mode == 'melody':
            body.update(start=1, end=7, notes=[dict(start=0, end=5.5, pitch=60, velocity=88)])
        else:
            body['singer'] = self.singer
            body['binding'] = vocal.catalog(self.store, song)['singer']['binding']
        return body

    def route(self, action, body):
        data = json.dumps(body).encode()
        h = Mock(headers={'Content-Length': str(len(data))}, rfile=io.BytesIO(data))
        h.json.side_effect = lambda status, data: data
        return vocal.handle(h, self.store, vocal.BASE + '/' + action, {}, True)

    def link(self):
        self.route(
            'link',
            dict(authorized=True, song=self.a, revision=0, singer=self.singer, vocal_id='vocal-abc123'),
        )

    def test_link_use_two_songs_revoke_and_block_rebinding(self):
        self.link()
        self.api.return_value = dict(id='task-one')
        a = self.data()
        b = self.data(song=self.b)
        b['prompt'] = '慢歌'
        self.assertTrue(a['binding'] == b['binding'])
        first = self.route('submit', a)
        self.route('submit', b)
        self.assertEqual(self.api.call_count, 2)
        for call in self.api.call_args_list:
            self.assertEqual(call.args[0], 'song/generate')
            self.assertEqual(call.kwargs, {'region': 'cn'})
            payload = json.loads(call.args[1])
            self.assertEqual(payload['vocal_id'], 'vocal-abc123')
            self.assertEqual(payload['n'], 1)
            self.assertNotIn('melody_id', payload)
        self.assertEqual(payload['prompt'], '慢歌')
        self.assertNotIn('vocal-abc123', json.dumps(vocal.catalog(self.store, self.b)))
        library.revoke(self.store, self.singer)
        with self.assertRaises(ValueError):
            vocal.submit(self.store, dict(a, request_id=uid()))
        with self.assertRaises(ValueError):
            vocal.poll(self.store, self.a, first['id'])
        new = self.make_artist()
        library.bind(self.store, self.a, new, None)
        with self.assertRaises(ValueError):
            vocal._link(self.store, self.a, new, 'vocal-abc123')
        self.assertEqual(self.api.call_count, 2)

    def test_clone_upload_mp3_only_once(self):
        self.api.return_value = {'vocal_id': 'vocal-a'}
        body = self.data('clone')
        self.assertEqual(self.route('submit', body)['status'], 'linked')
        self.assertEqual(self.route('submit', body)['status'], 'linked')
        self.api.assert_called_once()
        endpoint, raw, content = self.api.call_args.args
        self.assertEqual(endpoint, 'song/vocal-clone')
        self.assertIn('multipart/form-data', content)
        self.assertIn(b'filename="voice.mp3"', raw)
        self.assertNotIn(str(self.root).encode(), raw)
        self.assertTrue(vocal.catalog(self.store, self.b)['singer']['binding'])
        with self.assertRaises(ValueError):
            self.route('submit', self.data('clone', self.b))
        self.assertEqual(vocal._quota(), (5, 1))

    def test_melody_separate_upload_and_recovery_after_restart(self):
        self.api.side_effect = [
            dict(id='m-1', purpose='melody'),
            dict(id='t-1', status='preparing'),
            dict(id='t-1', status='running'),
            dict(
                id='t-1',
                status='succeeded',
                choices=[dict(url='https://cdn.mureka.cn/test.mp3')],
                watermarked=True,
            ),
        ]
        body = self.data('melody')
        result = self.route('submit', body)
        self.assertEqual(result['status'], 'pending')
        call = self.api.call_args_list[0]
        self.assertEqual(call.args[0], 'files/upload')
        self.assertIn(b'name="purpose"\r\n\r\nmelody', call.args[1])
        self.assertIn(b'MThd', call.args[1])
        self.assertEqual(
            json.loads(self.api.call_args_list[1].args[1]),
            dict(melody_id='m-1', n=1, lyrics=body['lyrics'], model='auto'),
        )
        self.store = Refine(self.root, None, None)
        self.assertEqual(vocal.catalog(self.store, self.a)['jobs'][0]['task'], 't-1')
        arg = dict(song=self.a, id=result['id'])
        self.assertEqual(self.route('poll', arg)['status'], 'pending')
        ready = self.route('poll', arg)
        self.assertTrue(ready['watermarked'])
        self.assertEqual(ready['status'], 'ready')
        self.assertEqual(self.route('poll', arg)['status'], 'ready')
        self.assertEqual(self.api.call_count, 4)
        self.download.assert_called_once_with({'url': 'https://cdn.mureka.cn/test.mp3'}, region='cn')
        new = self.route('open', arg)['opened']
        self.assertEqual(self.route('open', arg)['opened'], new)
        self.assertNotEqual(new, self.a)
        self.assertEqual(self.store.read(new)['original_text'], body['lyrics'])
        self.assertEqual(self.store.read(self.a)['revision'], 0)
        self.assertEqual(self.store.read(new)['duration'], 6)

    def test_reject_invalid_combinations_before_transport(self):
        for change in (
            dict(authorized=False),
            dict(confirmed=1),
            dict(n=2),
            dict(vocal_id='foo'),
            dict(singer=self.singer),
            dict(prompt='民谣'),
            dict(lyrics=' '),
            dict(revision=2),
            dict(notes=[dict(start=0, end=4.9, pitch=60, velocity=64)]),
        ):
            with self.assertRaises((ValueError, RuntimeError)):
                vocal.submit(self.store, dict(self.data('melody'), **change))
        self.api.assert_not_called()
        self.assertEqual(vocal._quota(), (5, 0))

    def test_revoke_during_clone_never_restores_or_relinks(self):
        def revoke_during_upload(*args, **kwargs):
            library.revoke(self.store, self.singer)
            return dict(vocal_id='vocal-inflight')

        self.api.side_effect = revoke_during_upload
        result = self.route('submit', self.data('clone'))
        self.assertEqual(result['status'], 'unknown')
        self.assertFalse((self.store.root.parent / 'singers' / self.singer).exists())
        new = self.make_artist()
        library.bind(self.store, self.a, new, None)
        with self.assertRaises(ValueError):
            vocal._link(self.store, self.a, new, 'vocal-inflight')
        self.api.assert_called_once()

    def test_default_off_and_short_clone(self):
        body = self.data('clone')
        with patch.dict(os.environ, {vocal.LIMIT: '0'}):
            with self.assertRaises(ValueError):
                vocal.submit(self.store, body)
        short = self.make_artist(2)
        library.bind(self.store, self.a, short, self.singer)
        with self.assertRaisesRegex(ValueError, '15 秒'):
            vocal.submit(self.store, dict(body, singer=short))
        self.api.assert_not_called()

    def test_unknown_is_not_resubmitted_and_quota_is_durable(self):
        self.link()
        self.api.side_effect = TimeoutError('private-token')
        with patch.dict(os.environ, {vocal.LIMIT: '1'}):
            body = self.data()
            task = self.route('submit', body)
            self.assertEqual(task['status'], 'unknown')
            self.assertNotIn('private-token', json.dumps(task))
            self.assertEqual(self.route('submit', body), task)
            self.assertEqual(vocal.public(vocal.poll(self.store, self.a, task['id'])), task)
            with self.assertRaises(ValueError):
                vocal.submit(self.store, self.data())
            self.api.assert_called_once()
            self.assertEqual(vocal._quota(), (1, 1))

    def test_query_failure_only_repeats_get_and_stale_switch_blocks_call(self):
        self.link()
        body = self.data()
        self.api.side_effect = [dict(id='safe'), TimeoutError('secret'), dict(id='safe', status='failed')]
        task = self.route('submit', body)
        self.assertEqual(vocal.poll(self.store, self.a, task['id'])['status'], 'pending')
        self.assertEqual(vocal.poll(self.store, self.a, task['id'])['status'], 'failed')
        self.assertEqual(
            [call.args[0] for call in self.api.call_args_list],
            ['song/generate', 'song/query/safe', 'song/query/safe'],
        )
        library.bind(self.store, self.a, self.make_artist(), self.singer)
        with self.assertRaises(ValueError):
            vocal.submit(self.store, dict(body, request_id=uid()))
        self.assertEqual(self.api.call_count, 3)


if __name__ == '__main__':
    unittest.main()
