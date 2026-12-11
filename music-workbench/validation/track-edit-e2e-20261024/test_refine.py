"""End-to-end local Refine store tests. No live model, network or user files."""

from concurrent.futures import ThreadPoolExecutor
import io
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import uuid

import numpy as np
import soundfile as sf

from mv_bridge import MVHandoffs, digest
import p0_takes
from refine import Refine, waveform, handle
from refine_structure import parse_lrc
from runtime_support import media_binary


RATE = 24000
FFMPEG = media_binary('ffmpeg')
needs_encoder = unittest.skipUnless(shutil.which(str(FFMPEG)), 'FFmpeg required for takes and handoffs')


def uid():
    return str(uuid.uuid4())


def tone(seconds, hz=220):
    stream = io.BytesIO()
    samples = np.arange(round(seconds * RATE)) / RATE
    sf.write(stream, 0.25 * np.sin(2 * np.pi * hz * samples), RATE, format='WAV', subtype='PCM_24')
    return stream.getvalue()


class RefineStoreTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.sources = {}
        self.bridge = MVHandoffs(self.root, FFMPEG)
        self.store = Refine(self.root, self.sources.__getitem__, self.bridge)
        env = patch.dict(
            os.environ,
            {
                'MUSIC_PAID_USAGE_DB': str(self.root / 'test.sqlite3'),
                'MUREKA_API_KEY': '',
                'MUREKA_REGION': 'international',
                'MUREKA_CN_API_KEY': '',
                'MUREKA_REGION_EDIT_LIMIT': '0',
                'MUSIC_SONG_DAILY_LIMIT': '10',
                'MUSIC_PAID_TOTAL_LIMIT': '10',
                'MUSIC_PAID_RATE_PER_MINUTE': '10',
                'MUSIC_PAID_MAX_CONCURRENT': '2',
            },
        )
        env.start()
        self.addCleanup(env.stop)
        # The fake-provider test below replaces _api and _download explicitly.
        network = patch.object(p0_takes, '_request', side_effect=AssertionError('unexpected network request'))
        self.network = network.start()
        self.addCleanup(network.stop)
        self.key = self.store.create(tone(8), '桂花试唱.wav')
        self.lines = parse_lrc(
            '[Verse 1]\n[00:00]开头\n[00:01]第一句\n[Chorus]\n[00:04]第二句\n[00:07]尾声', 8
        )
        self.store.update(self.key, dict(revision=0, lines=self.lines))
        self.original = self.store.audio(self.store.read(self.key))
        self.signature = digest(self.original)

    def tearDown(self):
        self.network.assert_not_called()

    @needs_encoder
    def test_untagged_frame_count_does_not_append_undecoded_mp3_tail(self):
        # Without a Xing frame index the MP3 length can include metadata.
        # The last read is shorter than the advertised frame count.
        mp3 = subprocess.check_output(
            [
                str(FFMPEG),
                '-v',
                'error',
                '-i',
                'pipe:0',
                '-metadata',
                'comment=' + 'A' * 5450,
                '-ar',
                '44100',
                '-ac',
                '2',
                '-c:a',
                'libmp3lame',
                '-b:a',
                '320k',
                '-write_xing',
                '0',
                '-f',
                'mp3',
                'pipe:1',
            ],
            input=tone(6.5),
        )
        expected, rate = sf.read(io.BytesIO(mp3), dtype='float32')
        key = self.store.create(mp3, 'no-frame-index.mp3')
        state = self.store.read(key)
        actual, output_rate = sf.read(self.store.audio(state), dtype='float32')
        self.assertEqual(output_rate, rate)
        self.assertEqual(actual.shape, expected.shape)
        np.testing.assert_allclose(actual, expected, atol=1e-6)
        self.assertEqual(state['duration'], round(len(expected) / rate, 4))

    def request(self, suffix, data=None, headers=None):
        raw = data if isinstance(data, bytes) else json.dumps(data).encode()

        class Request:
            rfile = io.BytesIO(raw)
            close_connection = False

            def json(self, status, value):
                return status, value

            def serve(self, path):
                return 200, path

        req = Request()
        req.headers = {'Content-Length': str(len(raw)), 'X-Osmanthus-Edit': '1', **(headers or {})}
        return handle(req, self.store, '/api/refine/' + suffix, post=data is not None)

    def test_http_origin_revision_and_static_media(self):
        self.assertEqual(self.request(self.key + '/save', {}, {'Sec-Fetch-Site': 'same-site'})[0], 403)
        self.assertEqual(self.request('import', tone(2), {'X-Osmanthus-Edit': ''})[0], 403)
        self.assertEqual(self.request(self.key + '/save', {'revision': 0, 'lines': []})[0], 409)
        self.assertEqual(self.request(self.key + '/audio/original'), (200, self.original))
        self.assertEqual(self.request(self.key + '/media/edit.json')[0], 404)
        self.assertEqual(self.request(self.key + '/audio/..')[0], 400)
        self.assertEqual(
            self.request(
                self.key + '/take',
                dict(revision=1, request_id=uid(), start=1, end=5, lyrics='测试', confirmed=True),
            )[0],
            400,
        )
        self.assertFalse(self.state()['versions'])

    def test_invalid_pin_fails_before_export_and_does_not_change_song(self):
        from PIL import Image

        frame = io.BytesIO()
        Image.new('RGB', (64, 64), 'red').save(frame, format='PNG')
        self.store.add_media(self.key, 1, '画面.png', frame.getvalue())
        before = self.store.read(self.key)
        asset = before['media'][0]['id']
        body = dict(
            revision=2, start=4, end=6, media=[asset], mode='clips', pin=dict(index=0, start=0, end=1)
        )
        for changes in (
            dict(media=[]),
            dict(media=[asset, asset]),
            dict(mode='lyrics'),
            dict(pin=dict(index=0, start=4, end=5)),
            dict(pin=dict(index=1, start=0, end=1)),
        ):
            self.assertEqual(self.request(self.key + '/render', {**body, **changes})[0], 400)
        self.assertEqual(self.store.read(self.key), before)
        self.assertFalse((self.store.folder(self.key) / 'exports').exists())

    @needs_encoder
    def test_pinned_export_preserves_media_order_and_saved_job_after_restart(self):
        from PIL import Image

        self.store.update(self.key, dict(revision=1, lines=[]))
        for color in ('red', 'blue'):
            frame = io.BytesIO()
            Image.new('RGB', (64, 64), color).save(frame, format='PNG')
            self.store.add_media(self.key, self.state()['revision'], color + '.png', frame.getvalue())
        media = [item['id'] for item in reversed(self.state()['media'])]
        pin = dict(index=1, start=0.25, end=0.75)
        body = dict(revision=self.state()['revision'], start=4, end=5, media=media, mode='clips', pin=pin)
        status, result = self.request(self.key + '/render', body)
        self.assertEqual(status, 200)
        self.assertTrue(self.store.render_slot.acquire(timeout=30))
        self.store.render_slot.release()
        reopened = Refine(self.root, self.sources.__getitem__, self.bridge)
        job = reopened.job(self.key, result['jobs'][-1]['id'])
        self.assertEqual(job['status'], 'ready', job['message'])
        self.assertEqual((job['media'], job['pin']), (media, pin))
        self.assertEqual([file['variant'] for file in job['files']], ['fast', 'slow'])
        self.assertEqual(digest(self.original), self.signature)

    @needs_encoder
    def test_http_import_parse_analyze_candidate_and_playback(self):
        status, song = self.request('import', tone(8), {'X-File-Name': 'demo.wav'})
        self.assertEqual((status, song['title']), (200, 'demo'))
        root = song['id'] + '/'
        status, parsed = self.request(root + 'parse', dict(revision=0, text='[Chorus]\n[00:01]落花\n[00:04]'))
        self.assertEqual((status, parsed['lines'][0]['section']), (200, '副歌'))
        _, song = self.request(root + 'save', dict(revision=0, lines=parsed['lines']))
        status, analysis = self.request(
            root + 'analyze', dict(revision=song['revision'], duration=3, bpm=120)
        )
        self.assertEqual(status, 200)
        self.assertTrue(analysis['highlights'])
        body = dict(revision=song['revision'], request_id=uid(), start=1, end=4, lyrics='花开')
        status, updated = self.request(root + 'local', json.dumps(body).encode() + b'\n' + tone(3, 400))
        self.assertEqual((status, updated['versions'][0]['status']), (200, 'ready'))
        self.assertEqual(self.request(root + 'audio/' + body['request_id'])[0], 200)
        self.assertEqual(self.request(root + 'peaks/' + body['request_id'])[0], 200)
        self.assertEqual(self.request(root + 'local', b'{}')[0], 400)

    def state(self):
        return self.store.state(self.key)

    def select(self, version):
        self.store.update(self.key, dict(revision=self.state()['revision'], active=version))

    def local_take(self):
        identifier = uid()
        body = dict(
            revision=self.state()['revision'], request_id=identifier, start=1, end=4, lyrics='本地替唱'
        )
        self.store.take(self.key, body, data=tone(3, 440))
        self.assertEqual(self.state()['versions'][-1]['status'], 'ready')
        self.assertEqual(self.state()['active'], 'original')
        self.assertEqual(self.state()['lines'], self.lines)
        self.select(identifier)
        self.assertEqual(self.state()['lines'][1]['text'], '本地替唱')
        return identifier

    @needs_encoder
    def test_local_edit_two_cloud_siblings_restart_and_restore_original(self):
        first = self.local_take()
        primary = uid()
        responses = [
            {'id': 'upload-1'},
            {'id': 'task-1'},
            {'id': 'task-1', 'status': 'succeeded', 'choices': [{'url': 'first'}, {'url': 'second'}]},
        ]
        with (
            patch.dict(
                os.environ, {'MUREKA_API_KEY': 'offline-placeholder', 'MUREKA_REGION_EDIT_LIMIT': '1'}
            ),
            patch.object(p0_takes, '_api', side_effect=responses) as api,
            patch.object(
                p0_takes, '_download', side_effect=lambda c: tone(8, 660 if c['url'] == 'first' else 880)
            ),
        ):
            self.store.take(
                self.key,
                dict(
                    revision=self.state()['revision'],
                    request_id=primary,
                    start=4,
                    end=7,
                    lyrics='第二句新词',
                    confirmed=True,
                ),
            )
            self.assertEqual(self.state()['versions'][-1]['status'], 'pending')
            # Disk state alone must be enough to finish the original request.
            self.store = Refine(self.root, self.sources.__getitem__, self.bridge)
            for _ in range(2):
                self.store.take(
                    self.key, dict(revision=self.state()['revision'], request_id=primary), polling=True
                )
            self.assertEqual(
                [c.args[0] for c in api.call_args_list],
                ['files/upload', 'song/region-edit', 'song/query/task-1'],
            )
        versions = self.state()['versions']
        self.assertEqual(len(versions), 3)
        self.assertEqual(self.state()['active'], first)
        for candidate in versions[1:]:
            self.assertEqual((candidate['status'], candidate['base']), ('ready', first))
        secondary = next(c['id'] for c in versions if c['id'] not in (first, primary))
        source = self.store.read(self.key)
        a, b = (self.store.audio(source, identifier) for identifier in (primary, secondary))
        self.assertNotEqual(digest(a), digest(b))
        self.select(secondary)
        self.assertEqual(
            [row['text'] for row in self.state()['lines']], ['开头', '本地替唱', '第二句新词', '尾声']
        )
        edited = self.state()['lines']
        edited[-1]['text'] = '只给第二版的尾声'
        self.store.update(self.key, dict(revision=self.state()['revision'], lines=edited))
        self.select(primary)
        self.assertEqual(self.state()['lines'][-1]['text'], '尾声')
        self.select(secondary)
        self.assertEqual(self.state()['lines'], edited)
        self.select('original')
        self.assertEqual(self.state()['lines'], self.lines)
        self.assertEqual(self.store.audio(self.store.read(self.key)), self.original)
        self.assertEqual(digest(self.original), self.signature)

    @needs_encoder
    def test_real_mp3_handoff_preserves_selected_audio_and_caption_revision(self):
        version = self.local_take()
        rev = self.state()['revision']
        frozen = self.store.handoff(self.key, {'revision': rev})
        self.assertEqual(frozen, self.store.handoff(self.key, {'revision': rev}))
        self.assertEqual(self.state()['handoffs'][frozen['id']], version)
        self.assertEqual(frozen['project_id'], self.key)
        self.assertEqual(frozen['timed_lyrics'], self.state()['lines'])
        self.assertEqual(frozen['fingerprint'], digest(self.store.audio(self.store.read(self.key))))
        audio = self.bridge.audio(frozen['id'])
        self.assertEqual(digest(audio), frozen['audio_sha256'])
        self.assertAlmostEqual(sf.info(audio).duration, 8, delta=0.1)
        self.assertIn(frozen['id'], frozen['url'])
        rows = self.state()['lines']
        rows[1]['text'] = '字幕校正'
        self.store.update(self.key, dict(revision=rev, lines=rows))
        revised = self.store.handoff(self.key, {'revision': self.state()['revision']})
        self.assertNotEqual(revised['id'], frozen['id'])
        self.assertNotEqual(revised['metadata_fingerprint'], frozen['metadata_fingerprint'])
        self.assertEqual(revised['audio_sha256'], frozen['audio_sha256'])
        self.select('original')
        self.assertEqual(self.bridge.read(frozen['id'])['public']['timed_lyrics'][1]['text'], '本地替唱')
        self.assertEqual(digest(self.bridge.audio(frozen['id'])), frozen['audio_sha256'])
        with self.assertRaises(RuntimeError):
            self.store.handoff(self.key, {'revision': rev})

    def test_open_workbench_song_is_idempotent_per_source_revision(self):
        origin = uid()
        self.sources[origin] = dict(
            fingerprint=self.signature,
            audio_file=self.original,
            title='来自作品库',
            lyrics='[Verse]\n[00:01.00]第一句\n[00:04.00]第二句',
        )
        key = self.store.create(origin=origin)
        self.assertEqual(self.store.create(origin=origin), key)
        self.assertEqual(self.store.state(key)['lines'][0]['section'], '主歌')
        self.assertEqual(self.store.state(key)['lines'][0]['start'], 1)
        other = self.root / 'updated.wav'
        other.write_bytes(tone(8, 540))
        self.sources[origin].update(audio_file=other, fingerprint=digest(other))
        self.assertNotEqual(self.store.create(origin=origin), key)
        self.assertEqual(len(self.store.library()), 3)
        self.assertEqual(digest(self.original), self.signature)

    @needs_encoder
    def test_cn_review_keeps_download_without_activating_or_crossing_regions(self):
        req = uid()
        body = dict(request_id=req, revision=1, start=1, end=5, lyrics='复核', confirmed=True)
        output = tone(13)
        with (
            patch.dict(
                os.environ,
                {'MUREKA_REGION': 'cn', 'MUREKA_CN_API_KEY': 'mock-cn', 'MUREKA_REGION_EDIT_LIMIT': '1'},
            ),
            patch.object(
                p0_takes,
                '_api',
                side_effect=[
                    {'id': 'file'},
                    {'id': 'job'},
                    {
                        'id': 'job',
                        'status': 'succeeded',
                        'watermarked': True,
                        'choices': [{'url': 'test', 'duration': 13000}],
                    },
                ],
            ) as api,
            patch.object(p0_takes, '_download', return_value=output),
        ):
            self.assertEqual(self.request(self.key + '/take', body)[0], 400)
            api.assert_not_called()
            code, state = self.request(self.key + '/take', dict(body, region='cn'))
            self.assertEqual(code, 200)
            code, state = self.request(self.key + '/poll', dict(request_id=req, revision=state['revision']))
            item = state['versions'][0]
            self.assertEqual((code, item['region'], item['status']), (200, 'cn', 'review'))
            self.assertTrue(item['watermarked'] and item['provider_original'])
            code, file = self.request(self.key + '/provider-original/' + req)
            self.assertEqual((code, file.read_bytes() == output), (200, True))
            self.assertEqual(
                self.request(self.key + '/save', dict(revision=state['revision'], active=req))[0], 400
            )
            self.assertEqual(self.state()['active'], 'original')
            self.assertEqual(digest(self.original), self.signature)

    def test_only_one_writer_can_save_a_revision(self):
        rev = self.state()['revision']

        def edit(word):
            proposed = [dict(x, text=word) for x in self.lines]
            try:
                self.store.update(self.key, dict(revision=rev, lines=proposed))
                return word
            except RuntimeError:
                return None

        with ThreadPoolExecutor(max_workers=2) as pool:
            accepted = [word for word in pool.map(edit, ['甲', '乙']) if word]
        self.assertEqual(len(accepted), 1)
        self.assertEqual(self.state()['revision'], rev + 1)
        self.assertEqual({x['text'] for x in self.state()['lines']}, set(accepted))
        with self.assertRaises(RuntimeError):
            self.store.take(self.key, dict(revision=rev, request_id=uid(), start=1, end=4), tone(3))
        self.assertFalse(self.state()['versions'])

    def test_invalid_times_ids_and_foreign_media_do_not_mutate_project(self):
        before = self.state()
        rev = before['revision']
        for start, end in ((-1, 1), (8, 8), (2, 1), (0, 9), (False, 5), (math.nan, 4), (2, math.inf)):
            with self.subTest(start=start, end=end):
                with self.assertRaises(ValueError):
                    self.store.take(
                        self.key, dict(revision=rev, request_id=uid(), start=start, end=end), tone(1)
                    )
                with self.assertRaises(ValueError):
                    self.store.update(
                        self.key, dict(revision=rev, lines=[dict(start=start, end=end, text='一句')])
                    )
        with self.assertRaises(ValueError):
            self.store.update(self.key, dict(revision=rev, lines=[self.lines[1], self.lines[0]]))
        for illegal in ('../outside', '/tmp/audio', 'original.wav', 'not-an-id'):
            with self.subTest(illegal=illegal), self.assertRaises(ValueError):
                self.store.folder(illegal)
            with self.assertRaises(ValueError):
                self.select(illegal)
        with self.assertRaises(ValueError):
            self.store.render(self.key, dict(revision=rev, start=0, end=3, media=[uid() + '.png']))
        with self.assertRaises(ValueError):
            self.store.add_media(self.key, rev, 'fake.png', b'not an image')
        with self.assertRaises(ValueError):
            self.store.take(self.key, dict(revision=rev, request_id=uid(), start=1, end=4, lyrics='未授权'))
        self.assertEqual(self.state(), before)
        self.assertEqual(digest(self.original), self.signature)

    def test_corrupt_import_and_invalid_take_cannot_replace_current_audio(self):
        with self.assertRaises(ValueError):
            self.store.create(b'broken', 'bad.wav')
        self.assertEqual(len(self.store.library()), 1)
        self.assertFalse(list(self.store.root.glob('.new-*')))
        request = uid()
        self.store.take(
            self.key,
            dict(revision=self.state()['revision'], request_id=request, start=1, end=4, lyrics='未生效'),
            data=b'not audio',
        )
        self.assertEqual(self.state()['versions'][-1]['status'], 'error')
        with self.assertRaises(ValueError):
            self.select(request)
        self.assertEqual(self.state()['active'], 'original')
        self.assertEqual(self.state()['lines'], self.lines)
        self.assertEqual(digest(self.original), self.signature)

    def test_waveform_bounds_both_channels_and_last_partial_block(self):
        audio = np.zeros((RATE * 5 + 1, 2), dtype=np.float32)
        audio[0, 1], audio[-1, 0], audio[65537, 1] = -0.6, 0.75, -0.98
        path = self.root / 'peaks.wav'
        sf.write(path, audio, RATE, subtype='FLOAT')
        peaks = waveform(path)
        self.assertLessEqual(len(peaks), 2400)
        self.assertEqual((peaks[0], peaks[-1], max(peaks)), (0.6, 0.75, 0.98))
        self.assertEqual(sum(v > 0 for v in peaks), 3)
        sf.write(path, np.array([-0.125, 0, 0.25], dtype=np.float32), RATE, subtype='FLOAT')
        self.assertEqual(waveform(path), [0.125, 0, 0.25])


if __name__ == '__main__':
    unittest.main()
