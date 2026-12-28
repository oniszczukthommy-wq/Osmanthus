"""All fixtures are local synthetic color frames and a sine wave."""

import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import numpy as np

if __package__:
    from .film_evidence import _cuts, _difference, _holds, inspect_film
else:
    from film_evidence import _cuts, _difference, _holds, inspect_film


def plan(*edges):
    return [{"id": f"shot-{i+1}", "start": a, "end": b}
            for i, (a, b) in enumerate(zip(edges, edges[1:]))]


class FrameChecks(unittest.TestCase):
    def test_one_frame_flash_is_not_a_cut(self):
        frames = np.full((48, 2, 2, 3), 40, dtype=np.uint8)
        frames[24] = 250
        changes = _cuts(plan(0, 1, 2), frames, np.arange(48) / 24,
                        _difference(frames[1:], frames[:-1]))
        self.assertIsNone(changes[0]["observed"])

    def test_slow_fade_is_not_a_frozen_frame(self):
        frames = np.full((60, 8, 8, 3), 12, dtype=np.uint8)
        for i, frame in enumerate(frames):
            frame[:] += i // 5
            frame[:i % 5] += 1
        self.assertEqual(_holds(frames, np.arange(60) / 24,
                                _difference(frames[1:], frames[:-1]), 2.5), ([], []))

    def test_irregular_frame_timestamps_and_no_invented_cut(self):
        frames = np.full((24, 2, 2, 3), 120, dtype=np.uint8)
        frames[8:] = 20
        timestamps = np.r_[np.arange(8) / 8, 1.032 + np.arange(16) / 16]
        cuts = _cuts(plan(0, 1, 1.5, 2), frames, timestamps,
                     _difference(frames[1:], frames[:-1]))
        self.assertEqual(cuts[0]["observed"], 1.032)
        self.assertEqual(cuts[0]["deltaMs"], 32)
        self.assertIsNone(cuts[1]["observed"])
        self.assertIsNone(cuts[1]["deltaMs"])

    def test_reject_wrong_time_base_and_malformed_shots(self):
        for shots in ([], plan(31.44, 36.101, 40.851), plan(0, float("nan")),
                      plan(0, 2, 2), plan(0, 2) + plan(3, 4), plan(0, "4")):
            with self.subTest(shots=shots):
                with self.assertRaisesRegex(ValueError, "分镜"):
                    inspect_film("unused.mp4", shots)


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs FFmpeg")
class FilmChecks(unittest.TestCase):
    def render(self, frames, audio=None):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        out = Path(directory.name) / "测试片.mp4"
        args = ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                "-s", "64x36", "-r", "24", "-i", "pipe:0"]
        if audio is not None:
            offset, length = audio
            args += ["-itsoffset", str(offset), "-f", "lavfi", "-i",
                     f"sine=frequency=440:duration={length}:sample_rate=48000", "-c:a", "aac"]
        args += ["-c:v", "mpeg4", "-q:v", "2", "-pix_fmt", "yuv420p", str(out)]
        subprocess.run(args, input=frames.tobytes(), capture_output=True, check=True, timeout=15)
        return out

    def test_native_cut_quantization_audio_padding_and_json(self):
        frames = np.zeros((60, 36, 64, 3), dtype=np.uint8)
        frames[:24, :, :, 0] = 255
        frames[24:, :, :, 2] = 255
        report = inspect_film(self.render(frames, audio=(0, 2.48)), plan(0, .974, 2.48))
        self.assertEqual(json.loads(json.dumps(report, allow_nan=False)), report)
        self.assertEqual(report["fps"], 24.)
        self.assertTrue(report["hasAudio"])
        self.assertEqual(report["flags"], [])
        self.assertEqual(report["audioStartDeltaMs"], 0)
        self.assertAlmostEqual(report["audioEndDeltaMs"], -20, delta=4)
        self.assertEqual(report["cuts"][0]["observed"], 1.)
        self.assertEqual(report["cuts"][0]["deltaMs"], 26)
        self.assertGreater(report["cuts"][0]["changePct"], 55)

    def test_missing_track_separate_from_short_black_and_still_candidates(self):
        frames = np.zeros((72, 36, 64, 3), dtype=np.uint8)
        frames[18:55] = 140
        frames[55:60] = 0
        frames[60:] = 80
        report = inspect_film(self.render(frames), plan(0, 3))
        self.assertFalse(report["hasAudio"])
        self.assertIsNone(report["audioStartDeltaMs"])
        self.assertEqual(report["flags"], ["missing_audio"])
        self.assertEqual(report["black"], [{"start": 0., "end": .75}])
        self.assertEqual(report["still"], [{"start": .75, "end": 2.292}])

    def test_delayed_short_audio_and_stale_timeline(self):
        frames = np.zeros((72, 36, 64, 3), dtype=np.uint8)
        report = inspect_film(self.render(frames, audio=(.4, 1.5)), plan(0, 2))
        self.assertTrue(report["hasAudio"])
        self.assertGreater(report["audioStartDeltaMs"], 300)
        self.assertLess(report["audioEndDeltaMs"], -1000)
        self.assertEqual(set(report["flags"]), {"av_start_offset", "av_end_offset", "timeline_mismatch"})

    def test_reject_clip_outside_window(self):
        path = self.render(np.zeros((24, 36, 64, 3), dtype=np.uint8))
        with self.assertRaisesRegex(ValueError, "2 至 60"):
            inspect_film(path, plan(0, 1))
