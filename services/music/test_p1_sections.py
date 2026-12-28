"""Offline timeline and synthetic audio tests for local song arrangement."""

from copy import deepcopy
import unittest
from unittest.mock import patch

import numpy as np

import p1_sections as music


SR = 8000


def lyric(start, end, text, section):
    return dict(start=start, end=end, text=text, section=section)


class ArrangementTests(unittest.TestCase):
    def setUp(self):
        self.lines = [
            lyric(1, 2.5, '我走到江边', '主歌'),
            lyric(2.8, 4, '晚风吹过', '主歌'),
            lyric(4, 6, '春天会再来', '副歌'),
            lyric(8, 9, '回家的船', '桥段'),
        ]
        self.samples = np.repeat(
            np.array([0.05, 0.10, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5], dtype='float32'), SR
        )

    def test_partition_has_no_holes_and_respects_actual_timestamps(self):
        parts = music.sections(self.lines, 10)
        self.assertEqual(
            [(p['start'], p['end'], p['label'], p['line_count']) for p in parts],
            [
                (0, 1, '前奏', 0),
                (1, 4, '主歌', 2),
                (4, 6, '副歌', 1),
                (6, 8, '间奏', 0),
                (8, 9, '桥段', 1),
                (9, 10, '尾奏', 0),
            ],
        )
        self.assertEqual([p['index'] for p in parts], list(range(6)))
        self.assertEqual(
            music.sections([], 10), [dict(index=0, start=0, end=10, label='未分段', line_count=0)]
        )
        breath = [lyric(0.1, 1.8, '甲', '主歌'), lyric(2.0, 2.8, '乙', '副歌')]
        self.assertEqual([(p['start'], p['end']) for p in music.sections(breath, 3)], [(0, 2), (2, 3)])

    def test_identity_preserves_every_sample_and_all_channels(self):
        for audio in (self.samples, self.samples[:, None], np.stack([self.samples, -self.samples], axis=1)):
            before = audio.copy()
            output, lyrics, mapping = music.reorder(audio, SR, self.lines, list(range(6)))
            self.assertFalse(np.shares_memory(output, audio))
            np.testing.assert_array_equal(output, before)
            np.testing.assert_array_equal(audio, before)
            self.assertEqual(lyrics, self.lines)
            self.assertTrue(
                all(
                    row['source_start'] == row['start'] and row['source_end'] == row['end'] for row in mapping
                )
            )

    def test_repeat_remove_and_move_is_non_destructive(self):
        before = deepcopy(self.lines)
        output, rows, mapping = music.reorder(self.samples, SR, self.lines, [2, 1, 2, 5])
        self.assertEqual(len(output), SR * 8)
        self.assertEqual(
            [(row['start'], row['end'], row['text']) for row in rows],
            [(0, 2, '春天会再来'), (2, 3.5, '我走到江边'), (3.8, 5, '晚风吹过'), (5, 7, '春天会再来')],
        )
        self.assertEqual([r['source_start'] for r in mapping], [4, 1, 4, 9])
        self.assertEqual([r['source_end'] for r in mapping], [6, 4, 6, 10])
        self.assertEqual(self.lines, before)
        np.testing.assert_array_equal(output[100 : 2 * SR - 100], self.samples[4 * SR + 100 : 6 * SR - 100])
        np.testing.assert_array_equal(
            output[2 * SR + 100 : 7 * SR - 100], self.samples[SR + 100 : 6 * SR - 100]
        )
        self.assertEqual(output[2 * SR - 1], 0)
        self.assertEqual(output[2 * SR], 0)
        self.assertEqual(output[7 * SR], 0)
        self.assertEqual(output[5 * SR], self.samples[4 * SR])

    def test_insert_has_no_lyrics_no_peaking_and_no_flat_silence(self):
        t = np.arange(10 * SR) / SR
        stereo = np.column_stack((0.18 * np.sin(2 * np.pi * 220 * t), 0.15 * np.sin(2 * np.pi * 330 * t)))
        output, rows, mapping = music.reorder(stereo, SR, self.lines, [1, {'bridge': 4}, 2])
        self.assertEqual(output.shape, (9 * SR, 2))
        self.assertEqual(output.dtype, np.float32)
        self.assertEqual(mapping[1], dict(start=3, end=7, source_start=None, source_end=None, label='间奏'))
        self.assertTrue(all(r['end'] <= 3 or r['start'] >= 7 for r in rows))
        self.assertEqual(rows[-1]['start'], 7)
        self.assertTrue(np.isfinite(output).all())
        self.assertLessEqual(np.max(np.abs(output)), 1)
        for start in range(3 * SR, 7 * SR, SR // 2):
            self.assertGreater(np.std(output[start : start + SR // 2]), 0.001)
        for boundary in [3 * SR, 7 * SR]:
            np.testing.assert_array_equal(output[boundary - 1 : boundary + 1], 0)
        alternate, _, _ = music.reorder(stereo, SR, self.lines, [1, {'bridge': 4}, 2])
        np.testing.assert_array_equal(alternate, output)

    def test_silent_source_still_has_a_musical_insert_and_pcm_is_scaled(self):
        output, _, _ = music.reorder(np.zeros(SR, dtype='int16'), SR, [], [0, {'bridge': 1.5}])
        self.assertEqual(len(output), int(2.5 * SR))
        self.assertGreater(np.max(np.abs(output)), 0.01)
        pcm = np.full(SR, 16384, dtype='int16')
        audio, _, _ = music.reorder(pcm, SR, [], [0])
        np.testing.assert_array_equal(audio, 0.5)

    def test_crossing_caption_is_clipped_not_duplicated_or_retimed_across_join(self):
        lines = [lyric(0, 3.2, '长尾', '主歌'), lyric(3, 6, '新段落', '副歌')]
        output, rows, _ = music.reorder(self.samples[: 6 * SR], SR, lines, [1, 0, 1])
        self.assertEqual(len(output), 9 * SR)
        self.assertEqual(
            [(r['start'], r['end'], r['text']) for r in rows],
            [(0, 3, '新段落'), (3, 6, '长尾'), (6, 9, '新段落')],
        )
        self.assertEqual(lines[0]['end'], 3.2)

    def test_fractional_boundaries_are_quantized_once_without_accumulated_drift(self):
        sr = 44100
        rows = [lyric(0, 1.2345, '起', '主歌'), lyric(1.2345, 2.5, '承', '副歌')]
        audio = np.zeros(round(2.5 * sr), dtype='float32')
        output, lyrics, mapping = music.reorder(audio, sr, rows, [0, 1] * 10)
        self.assertEqual(len(output), len(audio) * 10)
        self.assertEqual(mapping[-1]['end'], 25)
        self.assertTrue(all(a['end'] == b['start'] for a, b in zip(mapping, mapping[1:])))
        self.assertEqual(lyrics[-1]['end'], 25)
        self.assertTrue(all(a['end'] <= b['start'] for a, b in zip(lyrics, lyrics[1:])))

    def test_invalid_order_and_size_limits_fail_before_allocation(self):
        for order in (
            [],
            [-1],
            [True],
            [99],
            [1.5],
            [None],
            [dict(bridge=True)],
            [dict(bridge=0)],
            [dict(bridge=31)],
            [dict(bridge=4, other=True)],
            [dict(bridge=float('nan'))],
            [1] * 1025,
            [1] * 201,
            [2] * 401,
        ):
            with self.subTest(order=str(order)[:30]), self.assertRaises(ValueError):
                music.reorder(self.samples, SR, self.lines, order)
        with (
            patch.object(music, 'MAX_AUDIO_BYTES', 1000),
            patch.object(music.np, 'empty', side_effect=AssertionError('should reject before allocating')),
        ):
            with self.assertRaisesRegex(ValueError, '512 MB'):
                music.reorder(self.samples, SR, self.lines, [0, 1])
        with self.assertRaises(ValueError):
            music.reorder(np.zeros(SR * 8), SR, [], [0] * 151)
        for audio in (
            np.array([np.nan]),
            np.array([np.inf]),
            np.empty((1, 3)),
            np.array([], dtype='float32'),
        ):
            with self.assertRaises(ValueError):
                music.reorder(audio, SR, [], [0])

    def test_adjacent_choruses_and_adjacent_inserts_remain_independent(self):
        audio, rows, saved = music.reorder(self.samples, SR, self.lines, [2, 2, {'bridge': 1}, 3, 1])
        rows[1]['text'] = '第二遍改词'
        before = deepcopy((rows, saved))
        parts = music.sections(rows, len(audio) / SR, previous=saved)
        self.assertEqual(
            [(p['index'], p['label'], p['start'], p['end'], p['line_count']) for p in parts],
            [
                (0, '副歌', 0, 2, 1),
                (1, '副歌', 2, 4, 1),
                (2, '间奏', 4, 5, 0),
                (3, '间奏', 5, 7, 0),
                (4, '主歌', 7, 10, 2),
            ],
        )
        # Keep only chorus 2, move the inserted bridge before it and drop the original interlude.
        final, lyrics, mapping = music.reorder(audio, SR, rows, [2, 1, 4], previous=saved)
        self.assertEqual([(m['source_start'], m['source_end']) for m in mapping], [(4, 5), (2, 4), (7, 10)])
        self.assertEqual([r['text'] for r in lyrics], ['第二遍改词', '我走到江边', '晚风吹过'])
        self.assertEqual([r['start'] for r in lyrics], [1, 3, 4.8])
        np.testing.assert_array_equal(final[100 : SR - 100], audio[4 * SR + 100 : 5 * SR - 100])
        self.assertEqual((rows, saved), before)
        self.assertEqual([p['line_count'] for p in music.sections([], 10, saved)], [0] * 5)
        self.assertEqual(music.sections(self.lines, 10, []), music.sections(self.lines, 10))

    def test_retimed_lyrics_count_in_each_saved_part_and_clip_only_at_new_joins(self):
        saved = [dict(start=0, end=4, label='副歌'), dict(start=4, end=10, label='副歌')]
        rows = [lyric(3, 5, '跨段的新歌词', '主歌'), lyric(6, 8, '新歌词', '主歌')]
        self.assertEqual([p['line_count'] for p in music.sections(rows, 10, saved)], [1, 2])
        audio, reread, _ = music.reorder(self.samples, SR, rows, [0, 1], saved)
        np.testing.assert_array_equal(audio, self.samples)
        self.assertEqual(reread, rows)
        _, moved, _ = music.reorder(self.samples, SR, rows, [1, 0], saved)
        self.assertEqual([(r['start'], r['end']) for r in moved], [(0, 1), (2, 4), (9, 10)])
        self.assertEqual([r['section'] for r in moved], ['主歌'] * 3)

    def test_repeated_edits_keep_sample_boundaries_despite_four_decimal_lyrics(self):
        sr = 44100
        # The 1.2345 s insert cannot be represented exactly at this sample rate.
        audio, rows, saved = music.reorder(
            np.zeros(2 * sr, dtype='float32'),
            sr,
            [lyric(0, 2, '副歌', '副歌')],
            [{'bridge': 1.2345}, 0, 0, {'bridge': 1.2345}],
        )
        self.assertNotEqual(saved[0]['end'], rows[0]['start'])
        parts = music.sections(rows, round(len(audio) / sr, 4), saved)
        self.assertEqual([p['line_count'] for p in parts], [0, 1, 1, 0])
        for _ in range(5):
            output, lyrics, mapping = music.reorder(audio, sr, rows, [0, 1, 2, 3], saved)
            np.testing.assert_array_equal(output, audio)
            self.assertEqual(lyrics, rows)
            self.assertEqual(
                [(m['start'], m['end']) for m in mapping], [(m['start'], m['end']) for m in saved]
            )
            saved = mapping
        _, lyrics, mapping = music.reorder(audio, sr, rows, [2, 0], saved)
        self.assertEqual(lyrics, [lyric(0, 2, '副歌', '副歌')])
        self.assertEqual(mapping[0]['source_start'], saved[2]['start'])

    def test_bad_saved_map_fails_closed_before_allocation(self):
        first, last = dict(start=0, end=4, label='主歌'), dict(start=4, end=10, label='副歌')
        for saved in (
            {},
            False,
            '',
            [None],
            [first] * 1025,
            [last],
            [first],
            [last, first],
            [first, dict(last, start=4.0001)],
            [first, dict(last, start=3.9999)],
            [first, dict(last, end=10.0001)],
            [first, dict(last, end=9.9999)],
            [first, dict(last, start=True)],
            [first, dict(last, end=float('inf'))],
            [first, dict(last, label='未知')],
            [first, dict(last, label=None)],
            [first, dict(last, end=4)],
            [first, dict(last, start=float('nan'))],
        ):
            with self.subTest(saved=str(saved)[:120]):
                with self.assertRaises(ValueError):
                    music.sections([], 10, saved)
                with self.assertRaises(ValueError):
                    music.reorder(self.samples, SR, [], [0], saved)
        tiny = [dict(first, end=0.00001), dict(last, start=0.00001)]
        with self.assertRaisesRegex(ValueError, '采样点'):
            music.reorder(self.samples, SR, [], [1], tiny)

    def test_remap_real_director_shots_keeps_provenance_and_clips_caption_edges(self):
        shots = [
            dict(
                id='shot-7',
                name='江边',
                sceneId='scene-2',
                description='远景',
                characterIds=['character-1'],
                musicStructure='主歌',
                start=3,
                end=5,
                duration=2,
                lyrics=[dict(start=3.5, end=4.5, text='穿过交界')],
            ),
            dict(id='shot-8', name='春天', start=5, end=6, duration=1, lyrics=[]),
            dict(id='shot-9', name='归舟', start=8, end=9, duration=1, lyrics=[]),
        ]
        before = deepcopy(shots)
        _, _, mapping = music.reorder(self.samples, SR, self.lines, [2, {'bridge': 2}, 1, 2])
        edited = music.remap_shots(shots, mapping)
        self.assertEqual(
            [(s['source_id'], s['start'], s['end']) for s in edited],
            [
                ('shot-7', 0, 1),
                ('shot-8', 1, 2),
                (None, 2, 4),
                ('shot-7', 6, 7),
                ('shot-7', 7, 8),
                ('shot-8', 8, 9),
            ],
        )
        self.assertEqual(edited[0]['lyrics'], [dict(start=0, end=0.5, text='穿过交界')])
        self.assertEqual(edited[3]['lyrics'], [dict(start=6.5, end=7, text='穿过交界')])
        self.assertEqual(edited[0]['sceneId'], 'scene-2')
        self.assertEqual(edited[0]['source_start'], 4)
        self.assertEqual(edited[2]['lyrics'], [])
        self.assertTrue(edited[2]['needs_review'])
        self.assertEqual(len({s['id'] for s in edited}), len(edited))
        edited[0]['characterIds'].append('x')
        self.assertEqual(shots, before)

    def test_invalid_shot_or_untrusted_mapping_is_rejected(self):
        mapping = [dict(start=0, end=2, source_start=1, source_end=3, label='主歌')]
        for item in (dict(start=0, end=0), dict(start='0', end=1), dict(start=0, end=float('inf'))):
            with self.assertRaises(ValueError):
                music.remap_shots([item], mapping)
        for overrides in (dict(start=1), dict(source_end=4), dict(source_start=None), dict(end=-4)):
            with self.assertRaises(ValueError):
                music.remap_shots([], [dict(mapping[0], **overrides)])


if __name__ == '__main__':
    unittest.main()
