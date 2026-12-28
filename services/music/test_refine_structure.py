"""No provider, decoder or local media needed."""

import unittest
from copy import deepcopy

from refine_structure import parse_lrc, suggest


def rows(*lyrics):
    return [dict(start=i + 0.05, end=i + 0.9, section='未分段', text=text) for i, text in enumerate(lyrics)]


class LrcTests(unittest.TestCase):
    def test_metadata_multiple_stamps_sorting_and_empty_end_marker(self):
        result = parse_lrc(
            '\ufeff[ti:古城]\n[ar:桂花]\n[Verse 1]\n[00:00.5]旧相片\n'
            '[00:03.12][00:07.020]新故事\n[00:05.00]\n[副歌二]\n[00:09.9]归来',
            12,
        )
        self.assertEqual(
            [(r['start'], r['end'], r['text'], r['section']) for r in result],
            [
                (0.5, 3.12, '旧相片', '主歌'),
                (3.12, 5, '新故事', '主歌'),
                (7.02, 9.9, '新故事', '主歌'),
                (9.9, 12, '归来', '副歌'),
            ],
        )

    def test_inline_tags_offset_and_no_duplicate_at_same_timestamp(self):
        text = (
            '[offset:+250]\n[00:00][Intro]风声\n[00:01]【预副歌】晚风\n'
            '[Chorus 2][00:02:50]回家\n[00:02.5]回家\n[00:03][Bridge]路上\n'
            '[00:04][间奏]\n[00:05][Outro]天亮'
        )
        result = parse_lrc(text, 7)
        self.assertEqual([r['section'] for r in result], ['前奏', '预副歌', '副歌', '桥段', '尾奏'])
        self.assertEqual([r['start'] for r in result], [0.25, 1.25, 2.75, 3.25, 5.25])
        self.assertEqual(result[-2]['end'], 4.25)

    def test_plain_lyrics_are_left_for_manual_tapping(self):
        self.assertEqual(parse_lrc('[Verse 1]\n一路有你\n[副歌]\n一起回家', 200), [])
        self.assertEqual(parse_lrc('', 180), [])

    def test_invalid_or_ambiguous_timings_are_not_guessed(self):
        for text in (
            '[00:60]超时',
            '[00:03]你\n[00:03]我',
            '[00:05]越界',
            '[00:02]已有时间\n缺少时间',
            '[offset:-100]\n[00:00]负偏移',
        ):
            with self.subTest(text=text), self.assertRaises(ValueError):
                parse_lrc(text, 5)


class StructureTests(unittest.TestCase):
    def test_refrains_and_comparable_verses_preserve_clocks_and_input(self):
        initial = rows(
            '记起海风',
            '我在街角',
            '慢慢走吧！',
            '一起回家',
            '冬日清早',
            '你在街口',
            '慢慢走吧',
            '一起回家。',
            '留个尾声',
        )
        before = deepcopy(initial)
        result = suggest(initial)
        self.assertEqual(
            [row['section'] for row in result],
            ['主歌', '主歌', '副歌', '副歌', '主歌', '主歌', '副歌', '副歌', '未分段'],
        )
        self.assertEqual(initial, before)
        for a, b in zip(initial, result):
            self.assertEqual(dict(b, section='未分段'), a)
        self.assertEqual(suggest(result), result)

    def test_single_repeated_line_vocables_and_unrelated_text_are_uncertain(self):
        for data in (
            rows('记起海风', '我在街角', '记起海风'),
            rows('啦啦', '喔喔', '啦啦', '喔喔'),
            rows('走吧', '走吧', '走吧', '走吧'),
            rows('只有一句'),
            [],
        ):
            self.assertEqual(suggest(data), data)

    def test_explicit_section_is_preserved_and_matching_chorus_is_extended(self):
        data = rows('Fly away', 'Hold my hand', 'New story', 'FLY away!', 'Hold my hand.')
        data[0]['section'] = '副歌'
        data[2]['section'] = '桥段'
        self.assertEqual([r['section'] for r in suggest(data)], ['副歌', '副歌', '桥段', '副歌', '副歌'])
        data[0]['section'] = '主歌'
        self.assertEqual(suggest(data), data)


if __name__ == '__main__':
    unittest.main()
