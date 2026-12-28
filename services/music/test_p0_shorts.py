"""Local-only regression tests. All inputs are synthesized under a temp directory."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import shutil

import numpy as np
from PIL import Image
import soundfile as sf

import p0_shorts as shorts


@unittest.skipUnless(
    all(shutil.which(str(shorts.media_binary(name))) for name in ('ffmpeg', 'ffprobe')),
    'FFmpeg and ffprobe are required for real media roundtrips',
)
class ShortsTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.audio = self.root / '合成原曲.wav'
        self.folder = self.root / 'new folder'
        rate = 16000
        t = np.arange(rate * 8) / rate
        click = (t - 0.1) % 0.5
        x = np.sin(2 * np.pi * 135 * t) * 0.45 * np.exp(-click * 26)
        x += 0.06 * np.sin(2 * np.pi * 270 * t) * (t < 3)
        sf.write(self.audio, x, rate)
        self.rows = [
            {'start': 0, 'end': 1.5, 'text': 'Opening', 'section': '主歌'},
            {'start': 3.1, 'end': 4.5, 'text': 'From here', 'section': '副歌'},
            {'start': 4.6, 'end': 5.8, 'text': 'From here', 'section': '副歌'},
        ]
        self.small = dict(width=180, height=320, fps=12)

    def probe(self, item):
        path = Path(item['path'])
        self.assertEqual(path, self.folder.resolve() / item['filename'])
        raw = subprocess.check_output(
            [
                str(shorts.media_binary('ffprobe')),
                '-v',
                'error',
                '-show_entries',
                'stream=codec_name,width,height,duration',
                '-of',
                'json',
                str(path),
            ]
        )
        video, audio = json.loads(raw)['streams']
        self.assertEqual((video['width'], video['height'], video['codec_name']), (180, 320, 'h264'))
        self.assertEqual(audio['codec_name'], 'aac')
        for stream in (video, audio):
            self.assertAlmostEqual(float(stream['duration']), item['duration'], delta=0.1)

    def test_beat_phase_chorus_and_manual_grid(self):
        data = shorts.analyze_song(self.audio, self.rows, duration=2)
        self.assertEqual(data['bpm_source'], 'estimated')
        self.assertAlmostEqual(data['bpm'], 120, delta=1)
        self.assertAlmostEqual(data['beat_offset'], 0.1, delta=0.025)
        self.assertEqual(data['highlights'][0]['start'], 3.1)
        self.assertEqual(data['highlights'][0]['end'], 5.1)
        self.assertIn('副歌', data['highlights'][0]['reason'])
        self.assertEqual(shorts.analyze_song(self.audio, bpm=85)['bpm'], 85)
        self.assertEqual(shorts._cuts(0, 4, 120, 0.1, 2, 20), [0, 22, 42, 62, 80])
        self.assertEqual(shorts._cuts(0, 4, 120, 0.1, 4, 20), [0, 42, 80])
        self.assertEqual(shorts.analyze_song(self.audio)['highlights'][0]['end'], 8)

    def test_fast_tempo_and_english_chorus_marker(self):
        for tempo in (80, 100, 160, 174):
            t = np.arange(10 * 16000) / 16000
            signal = np.sin(2 * np.pi * 160 * t) * np.exp(-((t - 0.145) % (60 / tempo)) * 28)
            sf.write(self.audio, signal, 16000)
            data = shorts.analyze_song(
                self.audio,
                {'sections': [{'tag': 'chorus', 'start_seconds': 4.5, 'end_seconds': 7}]},
                duration=2,
            )
            self.assertAlmostEqual(data['bpm'], tempo, delta=1.0)
            self.assertEqual(data['highlights'][0]['start'], 4.5)

    def test_mp4_two_montages_from_image_and_short_video(self):
        picture = self.root / 'test frame.png'
        Image.new('RGB', (350, 200), '#aa2211').save(picture)
        video = self.root / '测试.mp4'
        subprocess.run(
            shorts._FFMPEG
            + [
                '-f',
                'lavfi',
                '-i',
                'testsrc2=size=320x180:rate=24',
                '-t',
                '0.4',
                '-c:v',
                'libx264',
                str(video),
            ],
            check=True,
        )
        events = []
        result = shorts.render_shorts(
            self.audio,
            1.1,
            5.1,
            self.rows,
            [picture, video],
            self.folder,
            bpm=120,
            progress=lambda f, s: events.append(f),
            **self.small,
        )
        self.assertEqual([(x['variant'], x['cut_count']) for x in result], [('fast', 3), ('slow', 1)])
        self.assertEqual(events, sorted(events))
        self.assertEqual((events[0], events[-1]), (0.0, 1.0))
        for item in result:
            self.probe(item)
            self.assertEqual(item['mode'], 'montage')
        self.assertNotEqual(Path(result[0]['path']).read_bytes(), Path(result[1]['path']).read_bytes())

    def test_full_song_chinese_subtitles_and_timing_gaps(self):
        try:
            shorts._font_path(True)
        except ValueError:
            self.skipTest('No local CJK typeface')
        rows = [
            {'start_seconds': 2.0, 'end_seconds': 3.0, 'text': '桂花落在了风里', 'section_label': '副歌 1'}
        ]
        result = shorts.render_shorts(
            self.audio, 0, 8, {'lines': rows}, [], self.folder, variants=['lyrics'], **self.small
        )
        self.probe(result[0])
        self.assertEqual(result[0]['mode'], 'lyrics')

        # Chinese text should appear only in the measured second.
        def count_white(time):
            rgb = subprocess.check_output(
                shorts._FFMPEG
                + [
                    '-ss',
                    str(time),
                    '-i',
                    result[0]['path'],
                    '-frames:v',
                    '1',
                    '-f',
                    'rawvideo',
                    '-pix_fmt',
                    'rgb24',
                    'pipe:1',
                ]
            )
            pixels = np.frombuffer(rgb, np.uint8).reshape(320, 180, 3)[178:225]
            return int((pixels.min(axis=2) > 185).sum())

        self.assertEqual(count_white(1.5), 0)
        self.assertGreater(count_white(2.5), 15)
        self.assertEqual(count_white(3.5), 0)

    def test_both_edits_follow_selection_order_and_share_exact_pinned_frames(self):
        # Starting mid-song must not shift the short-relative lock. The blue
        # shot crosses beat cuts and must never appear elsewhere in either MP4.
        clips = []
        for color in ('red', 'blue', 'lime'):
            path = self.root / f'{color}.png'
            Image.new('RGB', (180, 320), color).save(path)
            clips.append(path)
        edits = shorts.render_shorts(
            self.audio,
            1.1,
            7.1,
            [],
            clips,
            self.folder,
            bpm=120,
            pin=dict(index=1, start=2.5, end=4.25),
            **self.small,
        )
        for edit in edits:
            self.probe(edit)
            data = subprocess.check_output(
                shorts._FFMPEG
                + ['-i', edit['path'], '-vf', 'scale=2:2', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']
            )
            colors = np.frombuffer(data, dtype=np.uint8).reshape(-1, 4, 3).mean(axis=1).argmax(axis=1)
            self.assertEqual(len(colors), 72)
            self.assertEqual(colors[0], 0)
            self.assertEqual(colors[15 if edit['variant'] == 'fast' else 27], 1)
            np.testing.assert_array_equal(np.flatnonzero(colors == 2), np.arange(30, 51))

    def test_pin_plan_edges_reject_bad_ranges_and_reuse_one_source(self):
        for index, start, end in (
            (True, 0, 1),
            (-1, 0, 1),
            (1, 0, 1),
            (0, 1, 1),
            (0, 0, 1.01),
            (0, 0, 0.001),
            (0, -1, 0.5),
            (0, 0, float('nan')),
            (0, '0', 1),
        ):
            with self.assertRaises(ValueError):
                shorts.pin_frames(dict(index=index, start=start, end=end), 1, 1)
        pin = shorts.pin_frames(dict(index=0, start=0, end=1.01), 1, 1.01)
        self.assertEqual(shorts._shot_plan([0, 10, 20, 25], 1, pin), ([0, 25], [(0, 0)]))
        self.assertEqual(shorts._shot_plan([0, 10, 20], 2, None)[1], [(0, 0), (1, 1)])
        self.assertEqual(shorts._shot_plan([0, 10, 20], 1, (0, 5, 10))[1], [(0, 0), (0, 0), (0, 1)])

    def test_fallback_silence_no_fabricated_lyrics(self):
        sf.write(self.audio, np.zeros(16000, np.float32), 16000)
        summary = shorts.analyze_song(self.audio, 'plain text')
        self.assertEqual(summary['bpm_source'], 'fallback')
        with self.assertRaisesRegex(ValueError, '歌词同步'):
            shorts.render_shorts(
                self.audio, 0, 1, 'without timing', [], self.folder, variants='lyrics', **self.small
            )
        output = shorts.render_shorts(self.audio, 0.1, 0.8, None, [], self.folder, **self.small)
        self.assertTrue(all(x['mode'] == 'visualizer' and x['lyric_count'] == 0 for x in output))
        self.assertNotEqual(Path(output[0]['path']).read_bytes(), Path(output[1]['path']).read_bytes())

    def test_reject_invalid_inputs_and_cancel_batch(self):
        for bpm in (0, True, float('nan'), 301):
            with self.assertRaises(ValueError):
                shorts.analyze_song(self.audio, bpm=bpm)
        for start, end in ((-1, 1), (2, 1), (0, float('inf')), (0, 10)):
            with self.assertRaises(ValueError):
                shorts.render_shorts(self.audio, start, end, [], [], self.folder)

        def cancel(fraction, _):
            if fraction > 0.48:
                raise RuntimeError('cancel')

        with self.assertRaisesRegex(RuntimeError, 'cancel'):
            shorts.render_shorts(self.audio, 0, 1, [], [], self.folder, progress=cancel, **self.small)
        self.assertFalse(list(self.folder.iterdir()))


if __name__ == '__main__':
    unittest.main()
