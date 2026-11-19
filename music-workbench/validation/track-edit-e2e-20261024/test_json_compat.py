"""Regression coverage for metadata created on different Windows code pages."""
import tempfile
import unittest
from pathlib import Path

from json_compat import read_json_text


class JsonCompatibilityTest(unittest.TestCase):
    def test_reads_new_utf8_and_legacy_gbk_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'preparation.json'
            value = '{"title":"追心游戏"}'
            for encoding in ('utf-8', 'gbk'):
                with self.subTest(encoding=encoding):
                    path.write_bytes(value.encode(encoding))
                    self.assertEqual(read_json_text(path), value)

    def test_rejects_undecodable_data(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'preparation.json'
            path.write_bytes(b'\xff\xff')
            with self.assertRaises(UnicodeDecodeError):
                read_json_text(path)


if __name__ == '__main__':
    unittest.main()
