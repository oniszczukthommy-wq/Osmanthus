"""Offline contract of native line timing with the workbench and lyric PV."""
import copy
import json
import unittest

import native_lyrics


def cue(text, begin, end, **fields):
    return dict(text=text, start_ms=begin, end_ms=end, **fields)


def result(*rows, **kwargs):
    return native_lyrics.result({'id': 'song-a', 'duration_seconds': 62.184, 'timed_lyrics': list(rows), **kwargs})


class NativeLyricsTests(unittest.TestCase):
    def test_revision_compares_nearest_transcript_without_asserting_audio_accuracy(self):
        edit = {'kind': 'lyrics', 'replacement_line': '右耳是你的晚安', 'start': 26.32, 'end': 27.68}
        job = {'music_edit': edit, 'duration_seconds': 64.184, 'download_ready': True}
        self.assertEqual(native_lyrics.revision_check(job)['status'], 'unavailable')
        job['timed_lyrics'] = [cue('耳机分你一半', 23000, 25000), cue('右耳是你呢一半', 26160, 28000)]
        check = native_lyrics.revision_check(job)
        self.assertEqual((check['status'], check['text']), ('different', '右耳是你呢一半'))
        job['timed_lyrics'][1]['text'] = '右耳 是你的晚安。'
        self.assertEqual(native_lyrics.revision_check(job)['status'], 'match')

    def test_sections_absolute_timing_and_repeated_chorus(self):
        rows = [cue('[Verse 1]', 5520, 5600), cue('车窗起了雾', 5600, 8960, confidence=1.0, estimated=False),
                cue('[Pre-Chorus]', 25120, 25200), cue('谁也没按下去', 25200, 28160),
                cue('[Chorus]', 34000, 34080), cue('多坐一站', 34080, 37840),
                cue('多坐一站', 38720, 42800, confidence=.72, estimated=True),
                cue('[Outro]', 53680, 53760), cue('你把那扇窗', 53760, 55280)]
        prior = copy.deepcopy(rows)
        data = result(*rows)
        self.assertEqual(prior, rows)
        self.assertFalse(data['can_align'])
        self.assertEqual(data['job']['stage'], 'ready')
        self.assertEqual(data['job']['method'], 'happyshrimp_line_sync')
        self.assertFalse(data['job']['accuracy_accepted'])
        lines = data['job']['lines']
        self.assertEqual([row['index'] for row in lines], list(range(5)))
        self.assertEqual([row['section'] for row in lines], ['主歌', '预副歌', '副歌', '副歌', '尾声'])
        self.assertEqual((lines[3]['start'], lines[3]['end']), (38.72, 42.8))
        self.assertEqual((lines[3]['estimated'], lines[3]['confidence']), (True, .72))
        self.assertNotIn('words', lines[3])
        self.assertEqual(data['lyrics'].count('多坐一站'), 2)

    def test_disclosure_is_not_sung_text(self):
        data = result(cue('【副歌】', 0, 100), cue('我在等你', 200, 3400),
                      cue('本音乐由 AI 生成。', 4000, 6000), cue('This song is AI-generated.', 6100, 7000),
                      lyrics='[Chorus]\n我在等你\n本音乐由 AI 生成。')
        self.assertEqual(data['lyrics'], '[Chorus]\n我在等你')
        self.assertEqual([v['text'] for v in data['job']['lines']], ['我在等你'])

    def test_malformed_rows_and_ms_rounding(self):
        rows = [None, {}, cue('', 0, 1), cue('未开始', -20, 50), cue('无效', '500', 700),
                cue('无效', 0, float('inf')), cue('跳过', False, 50), cue('过短', 500, 500),
                cue('保留', 60100, 62193, estimated='false', confidence=float('nan')),
                cue('越界', 62181, 63000)]
        data = result(*rows)
        json.dumps(data, allow_nan=False)
        line, = data['job']['lines']
        self.assertEqual((line['text'], line['start'], line['end']), ('保留', 60.1, 62.184))
        self.assertIsNone(line['confidence'])
        self.assertFalse(line['estimated'])

    def test_no_fabricated_timing(self):
        for invalid in (None, {}, {'timed_lyrics': 'invalid'}, {'duration_seconds': True},
                        {'timed_lyrics': [cue('测试', 0, 1200)], 'duration_seconds': float('nan')}):
            self.assertIsNone(native_lyrics.result(invalid))
        self.assertIsNone(result(cue('[Outro]', 10, 20)))
        self.assertIsNone(result(cue('一句', 20, 50), cue('倒序', 10, 19)))
        self.assertIsNone(result(cue('一句', 20, 50), cue('同起点', 20, 100)))
        self.assertIsNone(result(cue('一句', 20, 50), instrumental=True))


if __name__ == '__main__':
    unittest.main()
