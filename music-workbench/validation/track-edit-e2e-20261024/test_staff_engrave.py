"""Offline synchronization and layout tests for the independent score workspace."""
import importlib.util
import math
from pathlib import Path
import tempfile
import unittest
from xml.etree import ElementTree as ET

import mido
from PIL import Image

import staff_engrave as staff


def note(pitch=60, start=0., end=1., velocity=80):
    return dict(pitch=pitch, start=start, end=end, velocity=velocity)


def xml_for(notes, *, meter="4/4", count=2, fifths=0, mode="melody"):
    beats, unit = map(int, meter.split("/"))
    grid = staff._grid(notes, 120, mode == "piano", count * 2.)
    raw = staff._musicxml(grid, "A <新歌> & B", mode, 120, beats, unit, fifths, False, count)
    return ET.fromstring(raw)


class MusicEncodingTest(unittest.TestCase):
    def test_pitch_is_invariant_in_every_key(self):
        for fifths in range(-7, 8):
            key = staff._accidentals(fifths)
            for midi in range(21, 109):
                step, alter, octave = staff._spell(midi, key, fifths < 0)
                pc = dict(zip("CDEFGAB", (0, 2, 4, 5, 7, 9, 11)))[step]
                self.assertEqual(12 * (octave + 1) + pc + alter, midi)
        self.assertEqual(staff._spell(59, staff._accidentals(-7), True), ("C", -1, 4))
        self.assertEqual(staff._spell(60, staff._accidentals(7), False), ("B", 1, 3))

    def test_chords_are_preserved_without_duplicate_or_overlapping_keys(self):
        notes = [note(64), note(64, 0, 3, 42), note(52), note(64, .75, 2.5)]
        grid = staff._grid(notes, 120, True, 3)
        self.assertEqual([(n.pitch, n.start, n.end) for n in grid], [(52, 0, 8), (64, 0, 6), (64, 6, 20)])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "song.mid"
            staff._write_midi(path, grid, 120, 6, 8, "Cm")
            track = mido.MidiFile(path).tracks[0]
            self.assertEqual((track[0].numerator, track[0].denominator, track[1].key), (6, 8, "Cm"))
            events, tick = [], 0
            for item in track:
                tick += item.time
                if item.type in ("note_off", "note_on") and item.note == 64:
                    events.append((item.type, tick))
            self.assertEqual(events, [("note_on", 0), ("note_off", 720), ("note_on", 720), ("note_off", 2400)])

    def test_single_voice_has_no_chords_and_no_missing_time(self):
        for meter, ticks in [("3/4", 12), ("4/4", 16), ("6/8", 12)]:
            root = xml_for([note(64), note(67, 0, 1, 60), note(70, .25, .625)], meter=meter)
            self.assertEqual(root.findtext("work/work-title"), "A <新歌> & B")
            self.assertFalse(root.findall(".//chord"))
            for bar in root.findall("part/measure"):
                self.assertEqual(sum(int(d.text) for d in bar.findall("note/duration")), ticks)
            self.assertIsNotNone(root.find("part/measure[2]/note/rest[@measure='yes']"))

    def test_beams_dots_ties_and_accidental_cancellation(self):
        root = xml_for([note(61, 0, .25), note(60, .25, .5), note(64, 1, 1.75), note(65, 1.75, 2.25)])
        self.assertEqual([a.text for a in root.findall(".//accidental")], ["sharp", "natural"])
        self.assertEqual([a.text for a in root.findall(".//beam")], ["begin", "end"])
        self.assertEqual(len(root.findall(".//note[pitch]/dot")), 1)
        self.assertEqual([e.get("type") for e in root.findall(".//tie")], ["start", "stop"])
        self.assertEqual([e.get("type") for e in root.findall(".//tied")], ["start", "stop"])

    def test_each_hand_fills_a_bar_with_independent_rhythm(self):
        root = xml_for([note(44, 0, 2.5), note(60, 0, 1), note(64, .5, 1.75)], mode="piano")
        self.assertIsNotNone(root.find(".//chord"))
        self.assertEqual([c.text for c in root.findall(".//clef/sign")], ["G", "F"])
        for bar in root.findall("part/measure"):
            self.assertEqual(bar.findtext("backup/duration"), "16")
            for hand in ("1", "2"):
                time = sum(int(n.findtext("duration")) for n in bar.findall("note")
                           if n.findtext("staff") == hand and n.find("chord") is None)
                self.assertEqual(time, 16)

    def test_keep_close_chord_together_above_bass(self):
        root = xml_for([note(p) for p in (43,59,62,67)],mode='piano')
        hands = {n.findtext('pitch/step'):n.findtext('staff') for n in root.findall('.//note[pitch]')}
        self.assertEqual(hands['B'],'1')
        self.assertEqual([n.findtext('pitch/octave') for n in root.findall('.//note[pitch]')
                          if n.findtext('staff')=='2'],['2'])

    def test_no_notes_does_not_create_placeholder_music(self):
        with self.assertRaises(ValueError):
            staff._grid([], 120, False, 3)
        with self.assertRaises(ValueError):
            staff._grid([note(60, 2, 3)], 120, False, 1)


@unittest.skipUnless(all(importlib.util.find_spec(pkg) for pkg in ("verovio", "resvg_py")),
                     "optional notation engine not installed")
class RenderedScoreTest(unittest.TestCase):
    def test_a4_multisheet_score_and_measure_targets(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            notes = [note(p+12*(i % 2), i/4, (i+1)/4)
                     for i in range(200) for p in (40, 60, 64)]
            args = dict(bpm=120., mode="piano", meter="6/8", title='曲名 & <音乐>',
                        duration=50.1, fifths=-3, minor=True)
            pages = staff.engrave(folder, notes, **args)
            self.assertGreaterEqual(len(pages), 2)
            self.assertTrue((folder / "score.pdf").read_bytes().startswith(b"%PDF"))
            self.assertEqual(ET.parse(folder / "score.musicxml").findtext("work/work-title"), args["title"])
            self.assertAlmostEqual(mido.MidiFile(folder / "score.mid").length, 50.)
            number = 1
            for i, page in enumerate(pages):
                self.assertEqual(page["file"], f"page-{i+1}.png")
                self.assertEqual(page["start"], page["measures"][0]["start"])
                self.assertEqual(page["end"], page["measures"][-1]["end"])
                with Image.open(folder / page["file"]) as image:
                    self.assertAlmostEqual(image.height/image.width, 297/210, delta=.003)
                    for bar in page["measures"]:
                        self.assertEqual(bar["number"], number)
                        self.assertGreater(bar["end"], bar["start"])
                        self.assertEqual(bar["start"], (number - 1) * 1.5)
                        number += 1
                        x, y, w, h = (bar[k] for k in ("x", "y", "w", "h"))
                        self.assertTrue(0 <= x < x+w <= 1 and 0 <= y < y+h <= 1)
                        box = tuple(round(d * v) for d, v in zip((image.width, image.height)*2, (x,y,x+w,y+h)))
                        self.assertLess(image.crop(box).getextrema()[0], 32)
            self.assertEqual(number - 1, math.ceil(args["duration"]/1.5))
            self.assertEqual(pages[-1]["end"], args["duration"])


if __name__ == "__main__":
    unittest.main()
