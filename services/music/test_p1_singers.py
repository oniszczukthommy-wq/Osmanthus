"""All singer fixtures and songs live under a disposable Refine directory."""
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import numpy as np
import soundfile as sf
from PIL import Image

import p1_singers as singers
from refine import Refine


def voice(seconds=1, silent=False):
    out = io.BytesIO()
    x = np.arange(round(16000 * seconds)) / 16000
    sf.write(out, np.sin(x * 440 * np.pi) * (0 if silent else .25), 16000, format='WAV')
    return out.getvalue()


def portrait():
    out = io.BytesIO()
    image = Image.new('RGB', (36, 48), 'navy')
    exif = Image.Exif()
    exif[270] = 'do not keep this description'
    image.save(out, 'JPEG', exif=exif)
    return out.getvalue()


class SingerTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.store = Refine(self.root, None, None)
        self.audio, self.image = voice(), portrait()
        self.a = self.store.create(self.audio, '慢歌.wav')
        self.b = self.store.create(self.audio, '快歌.wav')
        self.body = {'name': '桂花', 'source': 'permission', 'authorized': True}

    def request(self, route='', data=None, song=''):
        handler = Mock()
        if isinstance(data, dict):
            data = json.dumps(data).encode()
        handler.rfile = io.BytesIO(data or b'')
        handler.headers = {'Content-Length': str(len(data or b''))}
        handler.json.side_effect = lambda status, value: (status, value)
        handler.serve.side_effect = lambda path: path
        return singers.handle(handler, self.store, singers.BASE + route, {'song': [song]}, data is not None)

    def add(self, img=True):
        pic = self.image if img else b''
        data = dict(self.body, voiceBytes=len(self.audio), portraitBytes=len(pic))
        status, result = self.request('/create', json.dumps(data).encode() + b'\n' + self.audio + pic)
        self.assertEqual(status, 201)
        return result['id']

    def test_reuse_across_songs_restart_revoke_and_old_urls(self):
        originals = [self.store.read(song) for song in (self.a, self.b)]
        key = self.add()
        for song in (self.a, self.b):
            self.request('/bind', {'song': song, 'id': key, 'expected': None})
        self.store = Refine(self.root, None, None)
        for song in (self.a, self.b):
            state = self.request(song=song)[1]
            self.assertEqual(state['selected'], key)
            self.assertEqual(state['singers'][0]['uses'], 2)
            self.assertEqual(singers.bound_asset(self.store, song, 'voice'), self.request('/' + key + '/voice'))
        voice_file = self.request('/' + key + '/voice')
        image_file = self.request('/' + key + '/portrait')
        self.assertAlmostEqual(sf.info(voice_file).duration, 1)
        with Image.open(image_file) as im:
            self.assertEqual(im.size, (36, 48))
            self.assertFalse(im.getexif())
        self.request('/revoke', {'id': key})
        self.store = Refine(self.root, None, None)
        for song, original in zip((self.a, self.b), originals):
            self.assertIsNone(self.request(song=song)[1]['selected'])
            self.assertEqual(self.store.read(song), original)
            with self.assertRaises(ValueError):
                singers.bound_asset(self.store, song, 'voice')
        for kind in ('voice', 'portrait'):
            self.assertNotIn(kind, self.request()[1]['singers'][0])
            with self.assertRaises(ValueError):
                self.request('/' + key + '/' + kind)
        self.assertFalse(voice_file.exists() or image_file.exists())
        with self.assertRaises(ValueError):
            self.request('/bind', {'song': self.a, 'id': key, 'expected': None})

    def test_detach_and_conflict_do_not_change_other_songs(self):
        key, other = self.add(False), self.add()
        for song in (self.a, self.b):
            singers.bind(self.store, song, key, None)
        with self.assertRaises(RuntimeError):
            singers.bind(self.store, self.a, other, None)
        singers.bind(self.store, self.a, other, key)
        singers.bind(self.store, self.a, None, other)
        self.assertIsNone(singers.catalog(self.store, self.a)['selected'])
        self.assertEqual(singers.catalog(self.store, self.b)['selected'], key)
        with self.assertRaises(ValueError):
            singers.bound_asset(self.store, self.b, 'portrait')

    def test_reject_unlicensed_corrupt_silent_and_oversized_input(self):
        for change in ({'authorized': False}, {'authorized': 1}, {'source': 'unknown'}, {'name': ' '}):
            with self.assertRaises(ValueError):
                singers.create(self.store, dict(self.body, **change), self.audio)
        for audio, pic in ((b'<html>', b''), (voice(0.01), b''), (voice(silent=True), b''),
                           (voice(120.1), b''), (self.audio, b'<svg/>')):
            with self.assertRaises(ValueError):
                singers.create(self.store, self.body, audio, pic)
        for data in (b'{}', b'{}\n', b'{"voiceBytes":1,"portraitBytes":2}\nabcde'):
            with self.assertRaises(ValueError):
                self.request('/create', data)
        self.assertEqual(self.request()[1]['singers'], [])

    def test_bad_paths_and_tampering_cannot_export(self):
        key = self.add()
        path = self.request('/' + key + '/voice')
        for route in ('/../voice', '/' + key + '/../library.json', '/' + key + '/video'):
            with self.assertRaises(ValueError):
                self.request(route)
        path.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            self.request('/' + key + '/voice')
        with self.assertRaises(ValueError):
            singers.bind(self.store, '../song', key, None)

    def test_symlink_cannot_be_bound_even_with_matching_digest(self):
        key = self.add()
        path = self.request('/' + key + '/voice')
        target = self.root / 'same-voice.wav'
        path.rename(target)
        try:
            path.symlink_to(target)
        except OSError as exc:
            if getattr(exc, 'winerror', None) != 1314:
                raise
            # Without Windows symlink privileges, keep a real file with
            # the expected digest and simulate just the link attribute.
            target.rename(path)
            is_link = Path.is_symlink
            with patch.object(Path, 'is_symlink', lambda p: p == path or is_link(p)):
                with self.assertRaises(ValueError):
                    singers.bind(self.store, self.a, key, None)
            return
        with self.assertRaises(ValueError):
            singers.bind(self.store, self.a, key, None)

    def test_failed_cleanup_cannot_restore_access(self):
        key = self.add()
        singers.bind(self.store, self.a, key, None)
        with patch.object(singers.shutil, 'rmtree', side_effect=OSError('busy')):
            with self.assertRaises(RuntimeError):
                singers.revoke(self.store, key)
        self.assertIsNone(singers.catalog(self.store, self.a)['selected'])
        with self.assertRaises(ValueError):
            self.request('/' + key + '/voice')

    def test_invalid_header_and_bad_song_keep_library_empty(self):
        handler = Mock(headers={'Content-Length': 100_000_000})
        with self.assertRaises(ValueError):
            singers.handle(handler, self.store, singers.BASE + '/create', {}, True)
        self.assertTrue(handler.close_connection)
        with self.assertRaises(ValueError):
            self.request(song='not-a-song')
        self.assertFalse((self.store.root.parent / 'singers').exists())


if __name__ == '__main__':
    unittest.main()
