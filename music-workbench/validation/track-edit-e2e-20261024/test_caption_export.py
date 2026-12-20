"""Offline checks for the saved subtitle track, on-screen preview and actual MP4 frames."""

from __future__ import annotations

import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch
import zipfile

import numpy as np
from PIL import Image

from runtime_support import media_binary
import score_captions
import soundtrack
import test_soundtrack as fixtures


def track(**changes):
    base = dict(
        rows=[
            dict(start=0.4, end=0.9, text='Light & sound'),
            dict(start=1.201, end=1.7, text='Second\nline'),
        ],
        burn=True,
        position='bottom',
        style='box',
    )
    return {**base, **changes}


def decode(path, *args):
    return subprocess.check_output(
        [media_binary('ffmpeg'), '-nostdin', '-v', 'error', '-i', path, *args, 'pipe:1'],
        timeout=20,
    )


class CaptionExports(unittest.TestCase):
    # Use the existing project fixture and helpers without rediscovering its test methods.
    setUp = fixtures.SoundtrackVersions.setUp
    tearDown = fixtures.SoundtrackVersions.tearDown
    change = fixtures.SoundtrackVersions.change
    export = fixtures.SoundtrackVersions.export
    reopen = fixtures.SoundtrackVersions.reopen
    file = fixtures.SoundtrackVersions.file

    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.source = Path(tmp.name) / 'black.mp4'
        # A dark field makes a subtitle stand out even after two lossy encodes.
        subprocess.run(
            [
                media_binary('ffmpeg'),
                '-nostdin',
                '-v',
                'error',
                '-f',
                'lavfi',
                '-i',
                'color=black:size=320x180:rate=30:duration=2',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=220:sample_rate=48000:duration=2',
                '-c:v',
                'libx264',
                '-pix_fmt',
                'yuv420p',
                '-c:a',
                'aac',
                '-shortest',
                cls.source,
            ],
            timeout=20,
            check=True,
        )
        cls.source_hash = fixtures.digest(cls.source)

    def test_handoff_keeps_mix_reopens_edits_and_preserves_source(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            store = soundtrack.Soundtracks(root, None, 0)
            ident, take = 'a' * 32, 'b' * 32
            visual = root / (take + '.mp4')
            score = root / 'media' / ident / ('mix-' + take + '.mp4')
            score.parent.mkdir(parents=True)
            with patch('visualizer.server.EXPORTS', root), patch.dict('os.environ', OSMANTHUS_SCORE_DIR=folder):
                for source, file in [('visualizer/' + take, visual), ('score/' + ident + '/' + take, score)]:
                    file.write_bytes(self.source.read_bytes())
                    state = store.open_export(source)
                    config = state['config']
                    self.assertEqual(config['style'], 'none')
                    self.assertTrue(store.public(state)['render_only'])
                    with patch('soundtrack.local_whisper.available', return_value=True), patch(
                        'soundtrack.local_whisper.transcribe', return_value=[{'start': 0, 'end': 1, 'text': '你好'}]
                    ) as recognize:
                        result = store.transcribe(state['id'])
                        self.assertTrue(store.public(state)['clip_asr'])
                        self.assertEqual(result['result']['segments'][0]['text'], '你好')
                        recognize.assert_called_once_with(store.file(state, ['original']), 0, state['duration'])
                    with patch('soundtrack.local_whisper.available', return_value=False):
                        with self.assertRaises(ValueError):
                            store.transcribe(state['id'])
                    self.assertEqual(state['revision'], store.read(state['id'])['revision'])
                    self.assertEqual(config['events'], [])
                    self.assertEqual(config['original'], 1)
                    self.assertGreater(max(state['peaks']['original']), 0)
                    self.assertEqual(max(state['peaks']['music']), 0)
                    saved = store.save(state['id'], dict(revision=state['revision'], config={**config, 'captions': track()}))
                    reopened = store.open_export(source)
                    self.assertEqual(reopened['config'], saved['config'])
                    self.assertEqual(fixtures.digest(file), self.source_hash)
                self.assertEqual(len(store.library()), 2)
                for invalid in ('visualizer/../black', 'score/' + ident + '/video', 'visualizer/' + 'c' * 32, None):
                    with self.assertRaises(ValueError):
                        store.open_export(invalid)

    def test_editable_score_handoff_with_speech_captions_two_versions_and_restore(self):
        video, first, second = '1' * 32, '2' * 32, '3' * 32
        directory = self.root / 'media' / video
        directory.mkdir(parents=True)
        (directory / 'video.mp4').write_bytes(self.source.read_bytes())
        (directory / 'info.json').write_text(json.dumps(dict(speech=[[0.5, 0.9]])), 'utf-8')
        (directory / f'track-{first}.json').write_text(json.dumps(dict(
            title='一首测试曲', credit='测试署名', smart=dict(aligned=[0.7], bpm=122)
        )), 'utf-8')
        for take, freq in ((first, 440), (second, 880)):
            subprocess.run(
                [media_binary('ffmpeg'), '-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
                 f'sine=frequency={freq}:sample_rate=48000:duration=2', '-c:a', 'aac',
                 directory / f'track-{take}.m4a'], check=True, timeout=15
            )
        a = f'score-edit/{video}/{first}/60/1/1'
        b = f'score-edit/{video}/{second}/75/0/0'
        with patch.dict('os.environ', OSMANTHUS_SCORE_DIR=str(self.root)):
            for invalid in (a.replace('/60/', '/101/'), a.replace(first, '../bad'), a.replace(first, '4' * 32)):
                with self.assertRaises(ValueError):
                    self.app.open_export(invalid)
            request = fixtures.LocalRequest(dict(source=a))
            status, state = soundtrack.handle(request, self.app, soundtrack.BASE + 'from-export', True)
            self.assertEqual(status, 200)
            self.key = state['id']
            self.folder = self.app.folder(self.key)
            self.s = self.app.read(self.key)
            self.assertEqual(self.s['config']['style'], 'import')
            self.assertEqual(self.s['config']['events'], [])
            self.assertTrue(self.s['config']['duck'])
            self.assertEqual(self.s['config']['bpm'], 122)
            self.assertEqual(self.s['tracks']['music']['accents'], [0.7])
            self.assertEqual(self.s['tracks']['music']['label'], '一首测试曲')
            self.assertEqual(self.s['config']['music'], .6)
            dry = self.app._prepare(self.folder, self.s, self.s['config'])[1]
            mix = self.app._mix(self.folder, self.s, self.s['config'])[0]
            np.testing.assert_allclose(mix['music'][:18000], dry[:18000] * .6)
            np.testing.assert_allclose(mix['music'][26000:40000], dry[26000:40000] * .15)
            self.assertGreater(np.abs(mix['original']).max(), 0)
            self.change(events=[fixtures.door(1.3)], captions=track(), duck=False)
            cut = self.export()
            self.change(music=.25)
            lowered = self.export()
            for name in ('original.wav', 'effects.wav'):
                self.assertEqual(fixtures.digest(self.file(cut, name)), fixtures.digest(self.file(lowered, name)))
            with zipfile.ZipFile(self.file(lowered, 'tracks.zip')) as archive:
                self.assertIn('字幕.srt', archive.namelist())
                self.assertEqual(archive.read('配乐署名.txt').decode('utf-8'), '测试署名')
                self.assertNotIn(b'score-edit/', archive.read('时间轴.json'))
            np.testing.assert_array_equal(soundtrack.read_audio(self.file(lowered, 'music.wav')), dry * .25)
            self.app = soundtrack.Soundtracks(self.root, None, 0)
            self.assertEqual(self.app.open_export(a), self.s)
            # A new take is proposed first. Opening a link alone cannot overwrite edits.
            self.assertEqual(self.app.open_export(b), self.s)
            with self.assertRaises(RuntimeError):
                self.app.open_export(b, self.s['revision'] - 1)
            newer = self.app.open_export(b, self.s['revision'])
            self.assertEqual(newer['id'], self.key)
            self.assertEqual(newer['config']['original'], 0)
            self.assertEqual(newer['config']['music'], .75)
            self.assertNotEqual(newer['tracks'], self.s['tracks'])
            for prop in ('events', 'captions'):
                self.assertEqual(newer['config'][prop], self.s['config'][prop])
            restored = self.app.undo(self.key, dict(revision=newer['revision']))
            self.assertEqual(restored['tracks'], self.s['tracks'])
            self.assertEqual(restored['config'], self.s['config'])
            recovered = self.app.restore(self.key, dict(revision=restored['revision'], export=cut))
            self.assertEqual(recovered['config']['music'], .6)
            self.assertEqual(recovered['config']['captions'], track())
            self.assertEqual(fixtures.digest(directory / 'video.mp4'), self.source_hash)

    def test_burn_intervals_audio_sidecars_and_clean_export(self):
        preview = self.s['preview']
        self.change(captions=track())
        burned = self.export()
        self.change(captions=track(burn=False))
        clean = self.export()
        self.assertNotEqual(clean, burned)
        self.assertEqual(self.s['preview'], preview)
        for name in soundtrack.NAMES:
            self.assertEqual(
                fixtures.digest(self.file(burned, name + '.wav')),
                fixtures.digest(self.file(clean, name + '.wav')),
            )
        audio = []
        for eid in (burned, clean):
            movie = self.file(eid, 'film.mp4')
            frames = decode(movie, '-map', '0:v:0', '-pix_fmt', 'gray', '-f', 'rawvideo')
            pixels = np.frombuffer(frames, np.uint8).reshape(60, 180, 320)
            self.assertLess(pixels[:, :90].max(), 32)
            visible = np.flatnonzero(pixels[:, 90:].max(axis=(1, 2)) > 140)
            # Start inclusive, end exclusive, with the second cue just after frame 36.
            expected = np.r_[12:27, 37:51] if eid == burned else np.array([], int)
            np.testing.assert_array_equal(visible, expected)
            audio.append(decode(movie, '-map', '0:a:0', '-f', 's16le'))
            with zipfile.ZipFile(self.file(eid, 'tracks.zip')) as archive:
                self.assertIsNone(archive.testzip())
                manifest = json.loads(archive.read('时间轴.json'))
                self.assertEqual(manifest['settings']['captions'], track(burn=eid == burned))
                self.assertIn(b'00:00:01,201 --> 00:00:01,700\nSecond\nline', archive.read('字幕.srt'))
                self.assertIn(b'Light &amp; sound', archive.read('字幕.vtt'))
                self.assertIn(b'[00:00.900]\n[00:01.201]Second line', archive.read('字幕.lrc'))
                self.assertEqual(archive.read('字幕.txt'), b'Light & sound\nSecond\nline\n')
        self.assertTrue(audio[0])
        self.assertEqual(*audio)
        with patch('p2_video.render', side_effect=AssertionError('unchanged export rendered twice')):
            self.assertEqual(self.export(), clean)
        self.assertEqual(len(self.s['exports']), 2)

    def test_old_project_reopen_caption_undo_restore_and_reuse(self):
        # A pre-caption project contains no subtitle fields. Reading must not migrate it on disk.
        file = self.folder / 'project.json'
        legacy = json.loads(file.read_bytes())
        legacy.pop('reference_info', None)
        for name in ('initial', 'config'):
            legacy[name].pop('reference', None)
            legacy[name].pop('captions', None)
        file.write_text(json.dumps(legacy), encoding='utf-8')
        old_hash = fixtures.digest(file)
        self.s = self.app.read(self.key)
        self.reopen()
        self.assertEqual(fixtures.digest(file), old_hash)
        plain = self.export()
        with zipfile.ZipFile(self.file(plain, 'tracks.zip')) as archive:
            self.assertFalse(any(name.startswith('字幕.') for name in archive.namelist()))
        self.change(captions=track(position='top', style='plain'))
        marked = self.export()
        self.reopen()
        self.assertEqual(self.s['config']['captions'], track(position='top', style='plain'))
        self.s = self.app.undo(self.key, dict(revision=self.s['revision']))
        self.assertEqual(self.s['config'], legacy['config'])
        for eid in (marked, plain):
            self.s = self.app.restore(self.key, dict(revision=self.s['revision'], export=eid))
            self.reopen()
            self.assertEqual('captions' in self.s['config'], eid == marked)
            with patch('p2_video.render', side_effect=AssertionError('restored export rendered twice')):
                self.assertEqual(self.export(), eid)

    def test_bad_track_does_not_commit_a_revision_or_create_an_export(self):
        valid = track()['rows'][0]
        for bad in (
            track(burn=1),
            track(style='script'),
            track(position='right'),
            track(rows=[valid] * 201),
            track(rows=[valid, dict(valid, start=0.88, end=1)]),
            *(
                track(rows=[dict(valid, **change)])
                for change in (
                    dict(start=-0.1),
                    dict(start=True),
                    dict(end=2.001),
                    dict(end=0.439),
                    dict(start=float('nan')),
                    dict(text=' '),
                    dict(text='x' * 121),
                    dict(text='one\ntwo\nthree'),
                    dict(text='A\x00B'),
                )
            ),
        ):
            with self.subTest(bad=str(bad)[:100]), self.assertRaises(ValueError):
                self.change(captions=bad)
        self.assertEqual(self.app.read(self.key)['revision'], self.revision)
        self.assertFalse(list((self.folder / 'exports').iterdir()))

    def test_overwide_line_blocks_burn_only_and_preserves_prior_export(self):
        text = 'W' * 118 + '\nx'
        rows = [dict(start=0, end=1, text=text)]
        self.change(captions=track(rows=rows, burn=False))
        clean = self.export()
        with zipfile.ZipFile(self.file(clean, 'tracks.zip')) as archive:
            self.assertIn(text, archive.read('字幕.srt').decode())
        before = fixtures.digest(self.file(clean, 'film.mp4'))
        self.change(captions=track(rows=rows))
        with self.assertRaisesRegex(ValueError, '第 1 句'):
            self.export()
        self.assertEqual(self.app.read(self.key), self.s)
        self.assertEqual([p.name for p in (self.folder / 'exports').iterdir()], [clean])
        self.assertEqual(fixtures.digest(self.file(clean, 'film.mp4')), before)

    def test_caption_preview_serves_a_transparent_strip_and_rejects_a_stale_revision(self):
        self.change(captions=track(position='top', style='plain'))
        path = f'{soundtrack.BASE}{self.key}/caption/{self.s["revision"]}/0'
        response = Mock(wfile=io.BytesIO())
        soundtrack.handle(response, self.app, path)
        response.send_response.assert_called_once_with(200)
        response.send_header.assert_any_call('Content-Type', 'image/png')
        with Image.open(response.wfile) as image:
            self.assertEqual((image.mode, image.size), ('RGBA', (320, 180)))
            alpha = np.asarray(image.getchannel('A'))
            self.assertGreater(alpha[:90].max(), 180)
            self.assertFalse(alpha[90:].any())
        self.change(captions=track(position='bottom'))
        self.assertEqual(soundtrack.handle(fixtures.LocalRequest({}), self.app, path)[0], 409)


class CaptionText(unittest.TestCase):
    def test_multilingual_sidecars_round_milliseconds_and_escape_webvtt_separators(self):
        rows = [
            dict(start=0.0005, end=1.5, text='桂花 <b> & 风\r\n第一句'),
            dict(start=1.5, end=60, text='第二句 --> 尾声'),
        ]
        saved = score_captions.validate(track(rows=rows), 60)
        files = score_captions.sidecars(saved['rows'])
        self.assertIn('00:00:00,001 --> 00:00:01,500\n桂花 <b> & 风\n第一句', files['srt'])
        self.assertIn('桂花 &lt;b&gt; &amp; 风', files['vtt'])
        self.assertIn('第二句 --&gt; 尾声', files['vtt'])
        self.assertTrue(files['vtt'].startswith('WEBVTT\n\n'))
        self.assertIn('00:01:00.000', files['vtt'])
        self.assertEqual(files['lrc'].count('[00:01.500]'), 1)
        self.assertEqual(files['txt'], '桂花 <b> & 风\n第一句\n第二句 --> 尾声\n')
