"""Run with python -B -m unittest visualizer.test_visualizer from the web app."""
import io
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

if __package__:
    from . import server
else:
    import server


class VisualizerTest(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory(dir=server.ROOT)
        self.addCleanup(workspace.cleanup)
        data = Path(workspace.name) / "data"
        self.enterContext(patch.multiple(server, DATA=data, UPLOADS=data / "uploads",
                                          EXPORTS=data / "exports", library_snapshot=lambda _: []))

    def post(self, endpoint, body, **params):
        reply = []
        request = SimpleNamespace(headers={"Content-Length": str(len(body))},
                                  rfile=io.BytesIO(body), send_data=reply.append)
        server.Handler.post(request, endpoint, params)
        return reply[0]

    def test_instrumental_mix_inherits_original_flag(self):
        identifier = "12345678-1234-1234-1234-123456789012"
        bridge = Mock()
        bridge.MVHandoffs.return_value.public.return_value = {
            "project_id": identifier, "duration": 15, "title": "纯音乐", "timed_lyrics": [{"text": "旧词"}],
        }
        sources = [{"id": "123456781234", "instrumental": True}]
        with patch.dict(sys.modules, mv_bridge=bridge), patch.object(server, "all_songs", return_value=sources):
            song = server.public_song(server.find_song("mix-" + identifier))
        self.assertTrue(song["instrumental"])
        self.assertEqual(song["lyrics"], [])

    def test_streamed_recording_without_duration(self):
        webm = server.media_tool(["ffmpeg", "-f", "lavfi", "-i", "sine=duration=1",
                                  "-c:a", "libopus", "-f", "webm", "pipe:1"], 15)
        song = self.post("/api/upload", webm, name="录音.webm")
        self.assertAlmostEqual(song["duration"], 1, delta=.02)
        audio = Path(server.find_song(song["id"])["audio"])
        frames = json.loads(server.spectrum(str(audio), audio.stat().st_mtime_ns))
        self.assertAlmostEqual(len(frames["frames"]), frames["fps"], delta=1)

    def test_cropped_audio_in_both_export_formats(self):
        # One second of silence followed by one second of tone.
        wav = server.media_tool(["ffmpeg", "-f", "lavfi", "-i", "sine=duration=1",
                                 "-af", "adelay=1000", "-f", "wav", "pipe:1"], 15)
        song = self.post("/api/upload", wav, name="定点.wav")
        for fmt, codec in [("h264", "libx264"), ("mjpeg", "mjpeg")]:
            with self.subTest(fmt=fmt):
                frames = server.media_tool(["ffmpeg", "-f", "lavfi", "-i", "color=s=160x90:r=24:d=0.5",
                                            "-c:v", codec, "-bf", "0", "-f", fmt, "pipe:1"], 15)
                result = self.post("/api/export", frames, id=song["id"], start=1.1,
                                   duration=.5, fps=24, format=fmt)
                path = server.EXPORTS / Path(result["url"]).name
                streams = server.probe(path)["streams"]
                self.assertEqual({s["codec_name"] for s in streams}, {"h264", "aac"})
                for stream in streams:
                    self.assertAlmostEqual(float(stream["duration"]), .5, delta=.05)
                samples = server.media_tool(["ffmpeg", "-i", str(path), "-map", "0:a:0",
                                             "-f", "s16le", "pipe:1"], 15)
                self.assertGreater(server.np.frombuffer(samples, dtype="<i2").max(), 1000)


if __name__ == "__main__":
    unittest.main()
