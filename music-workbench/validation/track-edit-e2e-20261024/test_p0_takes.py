"""Offline replacement-take tests with real PCM, FFmpeg and fake Mureka responses."""

import concurrent.futures
import io
import json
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

import p0_takes as takes
from runtime_support import media_binary


def wave(seconds, amplitude=0.35, rate=16000, channels=1):
    data = np.full((int(rate * seconds), channels), amplitude)
    stream = io.BytesIO()
    sf.write(stream, data, rate, format='WAV', subtype='PCM_24')
    return stream.getvalue()


@unittest.skipUnless(shutil.which(str(media_binary('ffmpeg'))), 'FFmpeg is required')
class TakeTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.directory = self.root / 'takes'
        self.source = self.root / 'source.wav'
        self.sr = 24000
        self.original = np.random.default_rng(42).uniform(-0.1, 0.1, (6 * self.sr, 2))
        sf.write(self.source, self.original, self.sr, subtype='PCM_24')
        self.original, _ = sf.read(self.source, always_2d=True)
        self.id = str(uuid.uuid4())
        env = patch.dict(
            os.environ,
            {
                'MUSIC_PAID_USAGE_DB': str(self.root / 'usage.sqlite3'),
                'MUREKA_API_KEY': 'test-placeholder',
                'MUREKA_REGION': 'international',
                'MUREKA_CN_API_KEY': '',
                'MUREKA_REGION_EDIT_LIMIT': '1',
                'MUSIC_SONG_DAILY_LIMIT': '10',
                'MUSIC_PAID_TOTAL_LIMIT': '30',
                'MUSIC_PAID_MAX_CONCURRENT': '5',
                'MUSIC_PAID_RATE_PER_MINUTE': '100',
            },
        )
        env.start()
        self.addCleanup(env.stop)
        # Fail closed on accidental network access, even if a test forgets its stub.
        network = patch.object(takes.urllib.request, 'build_opener', side_effect=AssertionError('offline'))
        network.start()
        self.addCleanup(network.stop)

    def local(self, data=None, **kwargs):
        return takes.create_local(
            self.directory,
            self.source,
            1,
            4,
            '改这一句',
            wave(3) if data is None else data,
            self.id,
            **kwargs,
        )

    def cloud(self, confirmed=True):
        return takes.submit_mureka(self.directory, self.source, 1, 4, '改这一句', self.id, confirmed)

    def poll(self):
        return takes.poll_mureka(self.directory, self.source, self.id)

    def assert_region(self, identifier, expected=None):
        candidate, sr = sf.read(takes.take_path(self.directory, identifier), always_2d=True)
        self.assertEqual(sr, self.sr)
        self.assertEqual(candidate.shape, self.original.shape)
        # Crossfade starts and ends on the original frame. No change elsewhere.
        np.testing.assert_array_equal(candidate[: sr + 1], self.original[: sr + 1])
        np.testing.assert_array_equal(candidate[sr * 4 - 1 :], self.original[sr * 4 - 1 :])
        if expected is not None:
            np.testing.assert_allclose(candidate[2 * sr : 3 * sr], expected, atol=0.00001)
        return candidate

    def test_local_source_unchanged_fade_precise_outside_and_reedit(self):
        before = self.source.read_bytes()
        first = self.local()
        self.assertEqual(first['status'], 'ready')
        self.assertEqual(first, self.local())
        self.assertEqual(first['fade_ms'], 25)
        self.assertEqual(before, self.source.read_bytes())
        audio = self.assert_region(self.id, 0.35)
        self.assertLess(np.max(np.abs(audio[self.sr + 1] - self.original[self.sr + 1])), 0.0001)
        self.assertEqual(takes.list_takes(self.directory), [first])
        alt = str(uuid.uuid4())
        take = takes.take_path(self.directory, self.id)
        takes.create_local(self.directory, take, 4, 5, '下一句', wave(1, -0.25), alt)
        edited, _ = sf.read(takes.take_path(self.directory, alt))
        np.testing.assert_array_equal(edited[: 4 * self.sr], audio[: 4 * self.sr])
        self.assertEqual(len(takes.list_takes(self.directory)), 2)
        self.assertFalse((self.root / 'usage.sqlite3').exists())

    def test_local_separate_vocal_and_backing(self):
        backing = self.root / 'bed.wav'
        backing.write_bytes(wave(6, 0.1, self.sr, 2))
        self.assertEqual(self.local(backing=backing)['mix_mode'], 'vocal')
        self.assert_region(self.id, 0.45)
        with self.assertRaisesRegex(ValueError, '编号'):
            self.local()

    def test_upload_real_mp3_and_source_mp3(self):
        raw = self.root / 'recording.wav'
        raw.write_bytes(wave(3, 0.22))
        for source in [raw, self.source]:
            subprocess.run(
                [
                    str(media_binary('ffmpeg')),
                    '-v',
                    'error',
                    '-i',
                    str(source),
                    '-c:a',
                    'libmp3lame',
                    str(source.with_suffix('.mp3')),
                ],
                check=True,
            )
        self.source = self.source.with_suffix('.mp3')
        self.original, _ = sf.read(self.source, always_2d=True)
        self.local(raw.with_suffix('.mp3').read_bytes())
        self.assert_region(self.id)

    def test_incorrect_inputs_do_not_publish(self):
        for bad in (wave(2), wave(4), b'missing file', b'', b'ID3invalid'):
            with self.subTest(size=len(bad)), self.assertRaises(ValueError):
                self.local(bad)
        for a, b in ((True, 4), (float('nan'), 5), (-1, 4), (1, 6.1), (5, 4), (1, 1.01)):
            with self.subTest(a=a, b=b), self.assertRaises(ValueError):
                takes.create_local(self.directory, self.source, a, b, '', wave(3), self.id)
        self.assertEqual(takes.list_takes(self.directory), [])
        with self.assertRaises(ValueError):
            takes.take_path(self.directory, '../source.wav')

    def test_concurrent_import_and_tamper_guard(self):
        data = wave(3)
        with concurrent.futures.ThreadPoolExecutor(3) as pool:
            results = list(pool.map(self.local, [data] * 3))
        self.assertEqual(results, [results[0]] * 3)
        self.assertEqual(len(takes.list_takes(self.directory)), 1)
        with self.assertRaisesRegex(ValueError, '编号'):
            self.local(wave(3, 0.1))
        takes.take_path(self.directory, self.id).write_bytes(b'broken')
        with self.assertRaises(ValueError):
            takes.take_path(self.directory, self.id)

    def test_requires_explicit_confirmation_config_and_minimum_range(self):
        with patch.object(takes, '_api') as api:
            for value in (False, 'true', 1, None):
                with self.assertRaisesRegex(ValueError, '确认'):
                    self.cloud(value)
            for key, val in [
                ('MUREKA_REGION_EDIT_LIMIT', '0'),
                ('MUREKA_API_KEY', ''),
                ('MUREKA_REGION_EDIT_LIMIT', 'invalid'),
            ]:
                with patch.dict(os.environ, {key: val}):
                    self.assertFalse(takes.capabilities()['mureka'])
                    with self.assertRaises(ValueError):
                        self.cloud()
            with self.assertRaisesRegex(ValueError, '3 秒'):
                takes.submit_mureka(self.directory, self.source, 1, 3.9, '新词', self.id, True)
            with (
                patch.dict(os.environ, {'MUSIC_SONG_DAILY_LIMIT': '0'}),
                self.assertRaises(takes.PaidUsageError),
            ):
                self.cloud()
            api.assert_not_called()

    def test_offline_transport_two_results_and_independent_quota(self):
        calls = []

        def fake_request(request, maximum):
            calls.append(request.full_url)
            if request.full_url.startswith('https://static-cos.mureka.ai/'):
                self.assertIsNone(request.get_header('Authorization'))
                is_first = request.full_url.endswith('first')
                # Detect a wrong crop: left and right sections must not be inserted.
                data = np.zeros((6 * self.sr, 2))
                data[self.sr : self.sr * 4] = 0.55 if is_first else -0.20
                buf = io.BytesIO()
                sf.write(buf, data, self.sr, format='WAV', subtype='PCM_24')
                return buf.getvalue()
            self.assertEqual(request.get_header('Authorization'), 'Bearer test-placeholder')
            if request.full_url.endswith('files/upload'):
                self.assertIn('multipart/form-data; boundary=', request.get_header('Content-type'))
                self.assertIn(b'name="purpose"\r\n\r\naudio\r\n', request.data)
                self.assertIn(b'filename="song.mp3"', request.data)
                return b'{"id": "0123"}'
            if request.full_url.endswith('song/region-edit'):
                self.assertEqual(
                    json.loads(request.data),
                    {'edit_start': 1000, 'edit_end': 4000, 'lyrics': '改这一句', 'upload_audio_id': '0123'},
                )
                return b'{"id":"task-3","status":"queued"}'
            self.assertEqual(request.full_url, 'https://api.mureka.ai/v1/song/query/task-3')
            self.assertEqual(request.get_method(), 'GET')
            return json.dumps(
                {
                    'id': 'task-3',
                    'status': 'succeeded',
                    'choices': [
                        {'url': 'https://static-cos.mureka.ai/first'},
                        {'url': 'https://static-cos.mureka.ai/second'},
                    ],
                }
            ).encode()

        with patch.object(takes, '_request', side_effect=fake_request):
            original = self.cloud()
            self.assertEqual(original['status'], 'pending')
            self.assertEqual(original, self.cloud())
            self.assertEqual(takes.capabilities()['used'], 1)
            self.assertFalse(takes.capabilities()['mureka'])
            with self.assertRaisesRegex(ValueError, '用完'):
                takes.submit_mureka(self.directory, self.source, 1, 4, '其他', str(uuid.uuid4()), True)
            ready = self.poll()
            self.assertEqual(ready['status'], 'ready')
            self.assertEqual(ready, self.poll())
            self.assertEqual(ready, self.cloud())
        self.assertEqual(len(calls), 5)
        choices = {candidate['choice']: candidate for candidate in takes.list_takes(self.directory)}
        self.assertEqual(set(choices), {1, 2})
        self.assertEqual(choices[2]['parent_id'], self.id)
        self.assert_region(self.id, 0.55)
        self.assert_region(choices[2]['id'], -0.20)
        for state in self.directory.glob('*/state.json'):
            self.assertNotIn('test-placeholder', state.read_text())
            self.assertNotIn('https://', state.read_text())

    def test_unknown_outcome_does_not_resubmit_or_leak_secrets(self):
        with patch.object(takes, '_api', side_effect=[{'id': '42'}, TimeoutError('test-placeholder')]) as api:
            result = self.cloud()
            self.assertEqual(result['status'], 'unknown')
            self.assertNotIn('test-placeholder', json.dumps(result))
            self.assertEqual(result, self.cloud())
            self.assertEqual(result, self.poll())
            self.assertEqual(api.call_count, 2)
            # Even deleting just this request's local metadata cannot authorize another POST.
            (self.directory / self.id / 'state.json').unlink()
            with (
                patch.dict(os.environ, {'MUREKA_REGION_EDIT_LIMIT': '2'}),
                self.assertRaisesRegex(ValueError, '已登记'),
            ):
                self.cloud()
            self.assertEqual(api.call_count, 2)

    def test_recoverable_query_and_terminal_failure_never_repost(self):
        with patch.object(
            takes,
            '_api',
            side_effect=[
                {'id': '42'},
                {'id': 'job'},
                TimeoutError('private'),
                {'status': 'running'},
                {'status': 'failed'},
            ],
        ) as api:
            self.cloud()
            self.assertEqual(self.poll()['status'], 'pending')
            self.assertIsNone(self.poll()['error'])
            self.assertEqual(self.poll()['status'], 'error')
            self.assertEqual(self.cloud()['status'], 'error')
            self.assertEqual(
                [call.args[0] for call in api.call_args_list],
                ['files/upload', 'song/region-edit'] + ['song/query/job'] * 3,
            )

    def test_region_defaults_and_credentials_do_not_fall_back(self):
        with patch.dict(os.environ, {}):
            os.environ.pop('MUREKA_REGION')
            self.assertEqual(takes.capabilities()['region'], 'international')
            self.assertTrue(takes.capabilities()['mureka'])
        with patch.object(takes, '_request') as request:
            for region, cn, international in (
                ('invalid.example', 'cn-only', 'global-only'),
                ('cn', '', 'global-only'),
                ('international', 'cn-only', ''),
                ('cn', 'same-key', 'same-key'),
            ):
                with (
                    self.subTest(region=region),
                    patch.dict(
                        os.environ,
                        {'MUREKA_REGION': region, 'MUREKA_CN_API_KEY': cn, 'MUREKA_API_KEY': international},
                    ),
                ):
                    self.assertFalse(takes.capabilities()['mureka'])
                    with self.assertRaises(ValueError):
                        self.cloud()
            for path in ('//other.example/audio', 'https://other.example', 'song/query/../files'):
                with self.assertRaises(ValueError):
                    takes._api(path)
            request.assert_not_called()

    def test_vocal_api_accepts_only_explicit_domestic_post(self):
        with (
            patch.dict(os.environ, {'MUREKA_CN_API_KEY': 'cn-offline'}),
            patch.object(takes, '_request', return_value=b'{"id":"sample"}') as request,
        ):
            for path in ('song/vocal-clone', 'song/generate'):
                with self.assertRaises(ValueError):
                    takes._api(path, b'{}', region='international')
                with self.assertRaises(ValueError):
                    takes._api(path, region='cn')
                self.assertEqual(takes._api(path, b'{}', region='cn'), {'id': 'sample'})
                sent = request.call_args.args[0]
                self.assertEqual(
                    (sent.get_method(), sent.full_url), ('POST', 'https://api.mureka.cn/v1/' + path)
                )
                self.assertEqual(sent.get_header('Authorization'), 'Bearer cn-offline')
            self.assertEqual(request.call_count, 2)

    def test_cn_transport_reviewing_and_region_locked_after_restart(self):
        seen = []

        def response(request, maximum):
            seen.append(request.full_url)
            if request.full_url.startswith('https://cdn.mureka.cn/'):
                self.assertIsNone(request.get_header('Authorization'))
                return wave(6, 0.25, self.sr, 2)
            self.assertTrue(request.full_url.startswith('https://api.mureka.cn/v1/'))
            self.assertEqual(request.get_header('Authorization'), 'Bearer cn-offline')
            self.assertNotIn('Authorization', request.headers)
            if request.full_url.endswith('files/upload'):
                self.assertIn(b'name="purpose"\r\n\r\naudio\r\n', request.data)
                return b'{"id":"file7"}'
            if request.full_url.endswith('song/region-edit'):
                self.assertEqual(
                    json.loads(request.data),
                    {
                        'upload_audio_id': 'file7',
                        'edit_start': 1000,
                        'edit_end': 4000,
                        'lyrics': '改这一句',
                    },
                )
                return b'{"id":"edit7","status":"queued"}'
            self.assertTrue(request.full_url.endswith('song/query/edit7'))
            self.assertEqual(request.get_method(), 'GET')
            if len(seen) == 3:
                return b'{"id":"edit7","status":"reviewing"}'
            return b'{"id":"edit7","status":"succeeded","watermarked":false,"choices":[{"url":"https://cdn.mureka.cn/abc.mp3","duration":6000}]}'

        with (
            patch.dict(os.environ, {'MUREKA_REGION': 'cn', 'MUREKA_CN_API_KEY': 'cn-offline'}),
            patch.object(takes, '_request', side_effect=response),
        ):
            config = takes.capabilities()
            self.assertEqual(
                (config['region'], config['region_label'], config['mureka']), ('cn', '国内站', True)
            )
            first = self.cloud()
            self.assertEqual(first['region'], 'cn')
            with patch.dict(os.environ, {'MUREKA_REGION': 'international'}):
                self.assertEqual(self.cloud(), first)
                with patch.dict(os.environ, {'MUREKA_CN_API_KEY': ''}):
                    self.assertIn('MUREKA_CN_API_KEY', self.poll()['error'])
                    self.assertEqual(len(seen), 2)
                self.assertIn('审核', self.poll()['error'])
                ready = self.poll()
                self.assertEqual((ready['region'], ready['status']), ('cn', 'ready'))
                self.assertEqual(len(seen), 5)
                self.assert_region(self.id, 0.25)
                self.assertEqual(takes.capabilities()['used'], 1)
            self.assertNotIn('cn-offline', (self.directory / self.id / 'state.json').read_text())
            self.assertNotIn('cn-offline', json.dumps(config))

    def test_legacy_jobs_remain_international_after_switch(self):
        with patch.object(takes, '_api', side_effect=[{'id': 'file'}, {'id': 'job'}]):
            self.cloud()
        path = self.directory / self.id / 'state.json'
        state = json.loads(path.read_text())
        state.pop('region')
        path.write_text(json.dumps(state))
        with (
            patch.dict(os.environ, {'MUREKA_REGION': 'cn', 'MUREKA_CN_API_KEY': 'cn-only'}),
            patch.object(takes, '_request', return_value=b'{"id":"job","status":"running"}') as transport,
        ):
            self.assertEqual(self.poll()['region'], 'international')
            request = transport.call_args.args[0]
            self.assertEqual(request.full_url, 'https://api.mureka.ai/v1/song/query/job')
            self.assertEqual(request.get_header('Authorization'), 'Bearer test-placeholder')
            state['region'] = 'https://other.example'
            path.write_text(json.dumps(state))
            with self.assertRaises(ValueError):
                self.poll()
            self.assertEqual(transport.call_count, 1)

    def test_marked_results_preserve_both_original_files_and_never_splice(self):
        raw = {'a': wave(11, 0.25), 'b': wave(11, 0.4)}
        results = [
            {'id': 'file'},
            {'id': 'job'},
            {
                'id': 'job',
                'status': 'succeeded',
                'watermarked': True,
                'choices': [{'url': key, 'duration': 11000} for key in raw],
            },
        ]
        with (
            patch.dict(os.environ, {'MUREKA_REGION': 'cn', 'MUREKA_CN_API_KEY': 'cn-only'}),
            patch.object(takes, '_api', side_effect=results) as api,
            patch.object(takes, '_download', side_effect=lambda c, **kwargs: raw[c['url']]),
            patch.object(
                takes, '_render', side_effect=AssertionError('must not clip marked files')
            ) as render,
        ):
            self.cloud()
            reviewed = self.poll()
            self.assertEqual(reviewed, self.poll())
            self.assertEqual(api.call_count, 3)
            render.assert_not_called()
            candidates = takes.list_takes(self.directory)
            self.assertEqual(len(candidates), 2)
            for item in candidates:
                self.assertEqual(item['status'], 'review')
                self.assertTrue(item['watermarked'])
                self.assertTrue(item['provider_original'])
                self.assertEqual(item['provider_duration'], 11)
                self.assertIn('标识', item['error'])
                path = takes.provider_original_path(self.directory, item['id'])
                self.assertEqual(path.read_bytes(), raw['a' if item['choice'] == 1 else 'b'])
                with self.assertRaises(ValueError):
                    takes.take_path(self.directory, item['id'])
                path.write_bytes(b'changed')
                with self.assertRaises(ValueError):
                    takes.provider_original_path(self.directory, item['id'])
        with self.assertRaises(ValueError):
            takes.provider_original_path(self.directory, '../source.wav')

    def test_unconfirmed_marker_or_wrong_duration_keeps_full_result_for_review(self):
        for region, seconds, notice in (('cn', 6, '标识'), ('international', 7, '时长')):
            with (
                self.subTest(region=region),
                patch.dict(
                    os.environ,
                    {
                        'MUREKA_REGION': region,
                        'MUREKA_CN_API_KEY': 'cn-only',
                        'MUREKA_REGION_EDIT_LIMIT': '3',
                    },
                ),
                patch.object(
                    takes,
                    '_api',
                    side_effect=[
                        {'id': 'file'},
                        {'id': 'job'},
                        {'status': 'succeeded', 'choices': [{'url': 'result'}]},
                    ],
                ),
                patch.object(takes, '_download', return_value=wave(seconds, 0.3)),
            ):
                self.id = str(uuid.uuid4())
                self.cloud()
                result = self.poll()
                self.assertEqual(result['status'], 'review')
                self.assertIn(notice, result['error'])
                self.assertEqual(
                    takes.provider_original_path(self.directory, self.id).read_bytes(), wave(seconds, 0.3)
                )

    def test_reject_cross_region_or_unverified_download_hosts(self):
        with patch.object(takes, '_request') as request:
            for region, url in (
                ('cn', 'https://static-cos.mureka.ai/result'),
                ('international', 'https://cdn.mureka.cn/result'),
                ('cn', 'https://other.mureka.cn/result'),
                ('cn', 'https://cdn.mureka.cn.example/result'),
                ('cn', 'https://cdn.mureka.cn:8080/result'),
                ('cn', 'https://api.mureka.cn@cdn.mureka.cn/result'),
                ('cn', 'http://cdn.mureka.cn/result'),
            ):
                with self.subTest(region=region, url=url), self.assertRaises(ValueError):
                    takes._download({'url': url}, region=region)
            request.assert_not_called()

    def test_only_download_provider_audio_via_https(self):
        with patch.object(takes, '_request') as request:
            for url in (
                'file:///etc/passwd',
                'https://127.0.0.1/test',
                'https://static.mureka.ai.example/test',
                'http://static.mureka.ai/test',
                'https://user@static.mureka.ai/clip',
            ):
                with self.assertRaises(ValueError):
                    takes._download({'url': url})
            request.assert_not_called()


if __name__ == '__main__':
    unittest.main()
