import io
import tempfile
import unittest
from unittest.mock import patch

import stem_split


class StemAvailabilityTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.service = stem_split.StemSplit(directory.name)

    def test_missing_dependency_prevents_upload_and_processing(self):
        for missing in ("soundfile", "torch", "demucs", "numpy", "torchaudio"):
            with self.subTest(missing=missing), patch.object(
                stem_split, "find_spec", side_effect=lambda name: None if name == missing else object()
            ):
                caps = self.service.capabilities()
                self.assertFalse(caps["standard"])
                self.assertFalse(caps["fine"])
                self.assertTrue(caps["standard_error"])
                stream = io.BytesIO(b"song")
                with self.assertRaisesRegex(ValueError, "缺少分轨组件"):
                    self.service.start(stream, 4, "song.wav")
                self.assertEqual(stream.tell(), 0)
                self.assertEqual(list(self.service.directory.iterdir()), [])

    def test_advanced_weights_are_optional_for_standard_mode(self):
        with patch.object(stem_split, "find_spec", return_value=object()):
            for reason in (None, "精细模型尚未安装"):
                with patch.object(stem_split, "fine_problem", return_value=reason):
                    caps = self.service.capabilities()
                    self.assertTrue(caps["standard"])
                    self.assertEqual(caps["fine"], reason is None)
                    self.assertEqual(caps["fine_error"], reason)
