"""Small local FFmpeg round trips. No model, uploaded media or network required."""
import json
import math
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import wave

import numpy as np

import p2_video as video
from runtime_support import media_binary


def ff(*args):
    subprocess.run([media_binary('ffmpeg'), '-v', 'error', '-nostdin', '-y', *args],
                   check=True, timeout=20, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def inspect(file):
    result = subprocess.check_output([media_binary('ffprobe'), '-v', 'error',
                                      '-show_entries', 'stream=codec_type,codec_name,nb_frames,'
                                      'sample_rate,channels,width,height,r_frame_rate,pix_fmt',
                                      '-of', 'json', file], timeout=10)
    return {s['codec_type']: s for s in json.loads(result)['streams']}


def settings(duration, scale=1., light=1.):
    n = math.ceil(duration * 30)
    return {'zoom': [scale] * n, 'brightness': [light] * n}


def pcm(file):
    with wave.open(str(file), 'rb') as wav:
        assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (48000, 2, 2)
        return np.frombuffer(wav.readframes(wav.getnframes()), dtype='<i2').reshape(-1, 2)


class VideoUnitTest(unittest.TestCase):
    def test_invalid_files_invalid_limits_and_timeout(self):
        with tempfile.TemporaryDirectory() as root:
            d = Path(root)
            for path in (d / 'missing.mp4', d / 'bad.avi', d / 'playlist.mp4'):
                if path.name != 'missing.mp4':
                    path.write_text('#EXTM3U\n#EXTINF:30\nnot-a-video.ts\n')
                with self.assertRaises(ValueError):
                    video.probe(path)
            with patch.object(video.subprocess, 'run', side_effect=subprocess.TimeoutExpired('media', 1)):
                with self.assertRaisesRegex(ValueError, '超时'):
                    video.probe(d / 'playlist.mp4')
            for bad in [float('inf'), -1., 0., 60.01, float('nan'), True]:
                with self.assertRaises(ValueError):
                    video.render(d, d / 'none', {}, d / 'out.mp4', bad)
            for bad in [{}, settings(.5), settings(1, 1.061), settings(1, 1, float('nan'))]:
                with self.assertRaises(ValueError):
                    video.render(d, d / 'none', bad, d / 'out.mp4', 1)


@unittest.skipUnless(all(shutil.which(str(media_binary(tool))) for tool in ('ffmpeg', 'ffprobe')),
                     'local FFmpeg and ffprobe required for integration tests')
class VideoRoundTripTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.d = Path(tmp.name)
        self.export = self.d / '输出.mp4'
        self.folder = self.d / '工程 01'

    def test_rotated_silent_mov_and_upper_bound(self):
        normal = self.d / 'normal.mp4'
        rotated = self.d / '手机.mov'
        ff('-f', 'lavfi', '-i', 'testsrc2=size=1400x700:rate=24:duration=0.38',
           '-c:v', 'libx264', '-pix_fmt', 'yuv420p', normal)
        try:
            ff('-display_rotation:v:0', '90', '-i', normal, '-c', 'copy', rotated)
        except subprocess.CalledProcessError as exc:
            if b'display_rotation' not in exc.stderr:
                raise
            ff('-i', normal, '-c', 'copy', '-metadata:s:v:0', 'rotate=90', rotated)
        meta = video.extract(rotated, self.folder)
        self.assertEqual(meta, video.probe(rotated))
        self.assertFalse(meta['has_audio'])
        self.assertEqual((meta['width'], meta['height']), (700, 1400))
        preview = self.folder / 'preview.mp4'
        tracks = inspect(preview)
        self.assertEqual(set(tracks), {'video'})
        track = tracks['video']
        self.assertEqual((track['width'], track['height']), (640, 1280))
        self.assertEqual((track['codec_name'], track['r_frame_rate'], track['pix_fmt']),
                         ('h264', '30/1', 'yuv420p'))
        self.assertEqual(int(track['nb_frames']), math.ceil(meta['duration'] * 30))
        audio = pcm(self.folder / 'original.wav')
        self.assertEqual(len(audio), round(48000 * meta['duration']))
        self.assertFalse(audio.any())
        data = preview.read_bytes()
        self.assertTrue(0 < data.find(b'moov') < data.find(b'mdat'))
        long_file = self.d / 'long.mp4'
        ff('-f', 'lavfi', '-i', 'color=size=32x32:r=1:duration=61', '-c:v', 'libx264', long_file)
        with self.assertRaisesRegex(ValueError, '60 秒'):
            video.extract(long_file, self.folder)
        self.assertEqual(preview.read_bytes(), data)

    def test_webm_grayscale_and_no_placeholder_audio_in_preview(self):
        webm = self.d / '无声.webm'
        try:
            ff('-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=30:duration=0.5',
               '-c:v', 'libvpx', '-deadline', 'realtime', webm)
        except subprocess.CalledProcessError as exc:
            if b'Unknown encoder' in exc.stderr:
                self.skipTest('FFmpeg build lacks the optional WebM test encoder')
            raise
        self.assertFalse(video.extract(webm, self.folder)['has_audio'])
        g = video.frames(self.folder)
        self.assertEqual(g.shape, (6, 54, 96))
        self.assertEqual(g.dtype, np.uint8)
        self.assertGreater(g.std(), 10)
        self.assertFalse(video.probe(self.folder / 'preview.mp4')['has_audio'])

    def test_audio_delay_both_render_paths_mix_only_and_atomic_failure(self):
        source, mix = self.d / 'original.mp4', self.d / '替换配乐.wav'
        ff('-f', 'lavfi', '-i', 'color=c=0x646464:size=192x108:r=24:d=1',
           '-itsoffset', '0.25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:d=0.4',
           '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', source)
        ff('-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:d=0.75', mix)
        meta = video.extract(source, self.folder)
        self.assertTrue(meta['has_audio'])
        self.assertAlmostEqual(meta['duration'], 1., places=4)
        a = pcm(self.folder / 'original.wav')
        self.assertEqual(len(a), 48000)
        self.assertFalse(a[:8000].any())
        self.assertGreater(np.max(abs(a[15000:24000])), 1000)
        self.assertFalse(a[38000:].any())
        self.assertEqual(video.frames(self.folder).shape, (12, 54, 96))
        light_levels = []
        for scale, light in [(1., 1.), (1.03, 1.1)]:
            with patch.object(video, 'process_frame', wraps=video.process_frame) as called:
                video.render(self.folder, mix, settings(1, scale, light), self.export, 1.)
                self.assertEqual(called.call_count, 0 if scale == 1 else 30)
            tracks = inspect(self.export)
            self.assertEqual(tracks['video']['codec_name'], 'h264')
            self.assertEqual(int(tracks['video']['nb_frames']), 30)
            self.assertEqual(tracks['audio']['codec_name'], 'aac')
            self.assertEqual(tracks['audio']['channels'], 2)
            self.assertEqual(tracks['audio']['sample_rate'], '48000')
            raw = subprocess.check_output([media_binary('ffmpeg'), '-v', 'error', '-i', self.export,
                                           '-an', '-frames:v', '1', '-pix_fmt', 'rgb24',
                                           '-f', 'rawvideo', 'pipe:1'], timeout=15)
            light_levels.append(float(np.frombuffer(raw, np.uint8).mean()))
            decoded = self.d / 'decoded.wav'
            ff('-i', self.export, '-vn', '-ac', '2', '-ar', '48000', decoded)
            audio = pcm(decoded)
            spec = np.abs(np.fft.rfft(audio[0:24000, 0]))
            self.assertEqual(int(np.argmax(spec)) * 2, 880)
            self.assertLess(spec[220], spec[440] * .01)
            self.assertLess(np.max(abs(audio[41000:47500])), 40)
        self.assertAlmostEqual(light_levels[1] / light_levels[0], 1.1, delta=.025)
        previous = self.export.read_bytes()
        with patch.object(video, 'process_frame', side_effect=ValueError('停止渲染')):
            with self.assertRaisesRegex(ValueError, '停止渲染'):
                video.render(self.folder, mix, settings(1, 1.02), self.export, 1.)
        self.assertEqual(self.export.read_bytes(), previous)
        self.assertFalse(list(self.d.glob('.render-*')))
        with self.assertRaisesRegex(ValueError, '覆盖'):
            video.render(self.folder, mix, settings(1), self.folder / 'preview.mp4', 1.)


if __name__ == '__main__':
    unittest.main()
