"""Write a synchronized MusicXML, MIDI and printable A4 score, without a GUI."""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
import io
import math
import os
from pathlib import Path
import re
from statistics import median
from xml.etree import ElementTree as ET

import mido
from PIL import Image, ImageDraw, ImageFont


# All three outputs use this same sixteen-step 4/4 grid.
DIVISIONS = 4
TYPES = {16: "whole", 12: "half", 8: "half", 6: "quarter", 4: "quarter",
         3: "eighth", 2: "eighth", 1: "16th"}
KEYS = ("Cb Gb Db Ab Eb Bb F C G D A E B F# C#".split(),
        "Abm Ebm Bbm Fm Cm Gm Dm Am Em Bm F#m C#m G#m D#m A#m".split())
PAGE_W, PAGE_H = 2100, 2970  # 0.1 mm
MARGIN_X, MARGIN_TOP, MARGIN_BOTTOM = 148, 356, 213
MODE_LABEL = {"piano": "钢琴", "vocal": "人声", "melody": "主旋律"}


@dataclass(frozen=True)
class _Note:
    pitch: int
    start: int
    end: int
    velocity: int


def _grid(notes, bpm, piano, duration):
    # Keep the strongest attack when multiple detected candidates occupy one
    # slot. In a piano score simultaneous *different* keys are kept as chords.
    slots = {}
    rate = bpm * DIVISIONS / 60
    limit = max(1, math.ceil(duration * rate - 1e-7))
    for n in notes:
        start, end = max(0., float(n["start"])), min(duration, float(n["end"]))
        pitch = int(n["pitch"])
        if not 0 <= pitch <= 127 or not end > start:
            continue
        onset = min(limit - 1, round(start * rate))
        end_tick = min(limit, max(onset + 1, round(end * rate)))
        velocity = min(127, max(1, int(n.get("velocity", 80))))
        key = onset, pitch if piano else None
        prior = slots.get(key)
        if not prior or (velocity, end_tick) > (prior.velocity, prior.end):
            slots[key] = _Note(pitch, onset, end_tick, velocity)
    if not slots:
        raise ValueError("没有找到清晰的音符，请换用人声或单乐器录音")
    # End a repeated key before re-attacking it. In melody mode only one
    # note can sound at a time, even if the detector's release tails overlap.
    following = {}
    out = []
    for note in sorted(slots.values(), key=lambda n: (-n.start, -n.pitch)):
        track = note.pitch if piano else 0
        end = min(note.end, following.get(track, note.end))
        following[track] = note.start
        out.append(_Note(note.pitch, note.start, end, note.velocity))
    return out[::-1]


def _write_midi(path, notes, bpm, beats, unit, key):
    song = mido.MidiFile(type=0, ticks_per_beat=480)
    track = song.add_track()
    track.append(mido.MetaMessage("time_signature", numerator=beats, denominator=unit,
                                  clocks_per_click=36 if unit == 8 else 24))
    track.append(mido.MetaMessage("key_signature", key=key))
    track.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(bpm)))
    track.append(mido.Message("program_change", program=0))
    ticks = song.ticks_per_beat // DIVISIONS
    events = []
    for note in notes:
        events.append((note.start * ticks, 1, note.pitch, note.velocity))
        events.append((note.end * ticks, 0, note.pitch, 0))
    previous = 0
    # Same-tick offs must be sent before ons, including repeated piano notes.
    for at, on, pitch, vel in sorted(events):
        track.append(mido.Message("note_on" if on else "note_off", note=pitch, velocity=vel, time=at - previous))
        previous = at
    song.save(filename=str(path))


def _accidentals(fifths):
    letters = "FCGDAEB" if fifths >= 0 else "BEADGCF"
    return {letter: 1 if fifths > 0 else -1 for letter in letters[:abs(fifths)]}


def _spell(midi, key, flats):
    # Prefer the diatonic spelling, even for C-flat and B-sharp, both of
    # which need an octave adjustment at the MIDI octave boundary.
    candidates = []
    for step, pc in zip("CDEFGAB", (0, 2, 4, 5, 7, 9, 11)):
        alter = (midi - pc + 6) % 12 - 6
        if abs(alter) <= 1:
            cost = (alter != key.get(step, 0), abs(alter), alter == (1 if flats else -1))
            candidates.append((cost, step, alter, (midi - alter - pc) // 12 - 1))
    return min(candidates)[1:]


def _durations(start, length, pulse):
    """Split at strong beats and tie fragments, preserving standard dotted values."""
    while length > 0:
        for size in TYPES:
            if size > length:
                continue
            if size in (12, 16) and start == 0:
                break
            if size >= pulse:
                if not start % pulse and not size % pulse and (size != 8 or not start % 8):
                    break
                if size in (6, 12) and pulse == 4 and not start % (8 if size == 6 else 4):
                    break
            elif start % pulse + size <= pulse and (size == 1 or start % pulse % 2 == 0):
                break
        yield size
        length -= size
        start += size


def _fragments(notes, left, length, pulse):
    # Chord changes divide notes into tied fragments. This avoids overlapping
    # MusicXML voices when the two hands play different rhythms.
    edges = {left, left + length}
    for n in notes:
        edges.update((max(left, n.start), min(left + length, n.end)))
    cuts = sorted(edges)
    for a, b in zip(cuts, cuts[1:]):
        sounding = sorted((n for n in notes if n.start <= a < n.end), key=lambda n: n.pitch)
        for size in _durations(a - left, b - a, pulse):
            yield a, size, sounding
            a += size


def _beams(chunks, i, pulse):
    now, size, sounding = chunks[i]
    if not sounding or size > 3:
        return
    def short(j, max_length):
        if not 0 <= j < len(chunks):
            return False
        at, duration, chord = chunks[j]
        return bool(chord) and at // pulse == now // pulse and duration <= max_length
    for number, limit in ((1, 3), (2, 1)):
        if size > limit:
            break
        prev, nxt = short(i - 1, limit), short(i + 1, limit)
        if not prev and not nxt:
            if number == 1:
                break
            value = "backward hook" if short(i - 1, 3) else "forward hook"
        else:
            value = "continue" if prev and nxt else "begin" if nxt else "end"
        yield number, value


def _tag(parent, kind, text=None, **attributes):
    element = ET.SubElement(parent, kind, attributes)
    if text is not None:
        element.text = str(text)
    return element


def _staff(measure, notes, left, length, pulse, staff, piano, fifths):
    key = _accidentals(fifths)
    prior = {}
    chunks = list(_fragments(notes, left, length, pulse))
    for i, (at, size, chord) in enumerate(chunks):
        for j, note in enumerate(chord or [None]):
            node = _tag(measure, "note")
            ties = []
            mark = None
            if note is None:
                _tag(node, "rest", **({"measure": "yes"} if not notes else {}))
            else:
                if j:
                    _tag(node, "chord")
                if note.start < at:
                    ties.append("stop")
                if note.end > at + size:
                    ties.append("start")
                step, alter, octave = _spell(note.pitch, key, fifths < 0)
                value = _tag(node, "pitch")
                _tag(value, "step", step)
                if alter:
                    _tag(value, "alter", alter)
                _tag(value, "octave", octave)
                if "stop" not in ties:
                    if prior.get((step, octave), key.get(step, 0)) != alter:
                        mark = {-1: "flat", 0: "natural", 1: "sharp"}[alter]
                    prior[step, octave] = alter
            _tag(node, "duration", size)
            for tie in ties:
                _tag(node, "tie", type=tie)
            _tag(node, "voice", staff)
            if notes:
                _tag(node, "type", TYPES[size])
                if size in (3, 6, 12):
                    _tag(node, "dot")
                if mark:
                    _tag(node, "accidental", mark)
            if piano:
                _tag(node, "staff", staff)
            if not j:
                for level, item in _beams(chunks, i, pulse):
                    _tag(node, "beam", item, number=str(level))
            if ties:
                notations = _tag(node, "notations")
                for tie in ties:
                    _tag(notations, "tied", type=tie)


def _piano_splits(notes):
    """Place a compact chord together when a separate bass note leaves a wide gap."""
    attacks = defaultdict(list)
    for n in notes:
        attacks[n.start].append(n.pitch)
    splits = {}
    for time, pitches in attacks.items():
        pitches.sort()
        # A simultaneous low bass and upper chord can straddle middle C.
        candidates = [(hi-lo - .5*abs((hi+lo)/2-60), hi)
                      for lo,hi in zip(pitches,pitches[1:])
                      if hi-lo >= 7 and lo <= 62 and hi >= 55
                      and pitches[-1]-hi <= 12 and lo-pitches[0] <= 12]
        if len(pitches) >= 3 and candidates:
            splits[time] = max(candidates)[1]
    return splits


def _musicxml(notes, title, mode, bpm, beats, unit, fifths, minor, count):
    piano = mode == "piano"
    staves = 2 if piano else 1
    size = beats * 4 * DIVISIONS // unit
    pulse = 6 if unit == 8 else 4
    parts = defaultdict(list)
    splits = _piano_splits(notes) if piano else {}
    for note in notes:
        staff = 2 if piano and note.pitch < splits.get(note.start, 60) else 1
        for bar in range(note.start // size, (note.end - 1) // size + 1):
            parts[bar, staff].append(note)
    root = ET.Element("score-partwise", version="4.0")
    _tag(_tag(root, "work"), "work-title", title)
    _tag(root, "movement-title", title)
    part_info = _tag(_tag(root, "part-list"), "score-part", id="P1")
    _tag(part_info, "part-name", {"piano":"Piano", "melody":"Melody", "vocal":"Voice"}[mode],
         **{"print-object":"no"})
    part = _tag(root, "part", id="P1")
    for bar in range(count):
        measure = _tag(part, "measure", number=str(bar + 1), id=f"b{bar+1}")
        if not bar:
            attrs = _tag(measure, "attributes")
            _tag(attrs, "divisions", DIVISIONS)
            key = _tag(attrs, "key")
            _tag(key, "fifths", fifths)
            _tag(key, "mode", "minor" if minor else "major")
            time = _tag(attrs, "time")
            _tag(time, "beats", beats)
            _tag(time, "beat-type", unit)
            if piano:
                _tag(attrs, "staves", 2)
            bass = not piano and median(n.pitch for n in notes) < 56
            for index in range(1, staves + 1):
                clef = _tag(attrs, "clef", number=str(index))
                low = index == 2 or bass
                _tag(clef, "sign", "F" if low else "G")
                _tag(clef, "line", 4 if low else 2)
            tempo = _tag(measure, "direction", placement="above")
            met = _tag(_tag(tempo, "direction-type"), "metronome")
            _tag(met, "beat-unit", "quarter")
            if unit == 8:
                _tag(met, "beat-unit-dot")
            _tag(met, "per-minute", round(bpm * 4 / pulse))
            if piano:
                _tag(tempo, "staff", 1)
            _tag(tempo, "sound", tempo=f"{bpm:.4f}")
        for index in range(1, staves + 1):
            if index > 1:
                _tag(_tag(measure, "backup"), "duration", size)
            _staff(measure, parts[bar, index], bar * size, size, pulse, index, piano, fifths)
        if bar == count - 1:
            _tag(_tag(measure, "barline", location="right"), "bar-style", "light-heavy")
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def _measures(svg, bar_seconds, duration):
    """Read actual staff rules in the engine's 1/100 mm coordinate space."""
    root = ET.fromstring(svg)
    for measure in root.findall('.//{*}g[@class="measure"]'):
        number = int(measure.attrib['data-n'])
        lines = []
        for rule in measure.findall('./{*}g[@class="staff"]/{*}path'):
            line = re.fullmatch(r"M(-?\d+) (-?\d+) L(-?\d+) \2", rule.get('d', ''))
            if line:
                lines.append(tuple(map(int, line.groups())))
        if not lines:
            raise ValueError("无法读取谱面的实际小节位置")
        x = MARGIN_X * 10 + min(v[0] for v in lines)
        y = MARGIN_TOP * 10 + min(v[1] for v in lines) - 620
        right = MARGIN_X * 10 + max(v[2] for v in lines)
        bottom = MARGIN_TOP * 10 + max(v[1] for v in lines) + 620
        yield dict(number=number, start=round((number - 1) * bar_seconds, 6),
                   end=round(min(duration, number * bar_seconds), 6),
                   x=x / (10 * PAGE_W), y=y / (10 * PAGE_H),
                   w=(right - x) / (10 * PAGE_W), h=(bottom - y) / (10 * PAGE_H))


def _fonts(size, heading=False):
    system = Path(os.environ.get('WINDIR', r'C:\Windows')) / 'Fonts'
    candidates = [(os.environ.get('MUSIC_SCORE_FONT'), 0)]
    if heading:
        candidates.extend([('/System/Library/Fonts/Supplemental/Songti.ttc', 1),
                           (system / 'msyhbd.ttc', 0)])
    candidates.extend([('/System/Library/Fonts/STHeiti Medium.ttc', 1),
                       (system / 'msyh.ttc', 0), (system / 'simhei.ttf', 0),
                       ('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', 2),
                       ('/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', 0)])
    for path, index in candidates:
        if path and Path(path).is_file():
            try:
                return ImageFont.truetype(str(path), size, index=index)
            except OSError:
                continue
    return ImageFont.load_default(size=size)


def _page(image, title, label, page, pages):
    canvas = ImageDraw.Draw(image)
    w, h = image.size
    margin = round(w * MARGIN_X / PAGE_W)
    font = _fonts(round(w * .017))
    heading = _fonts(round(w * (.041 if page == 1 else .031)), True)
    text = title
    while canvas.textlength(text, heading) > w - 2 * margin and heading.size > w * .023:
        heading = heading.font_variant(size=heading.size - 5)
    if canvas.textlength(text, heading) > w - 2 * margin:
        while canvas.textlength(text + '…', heading) > w - 2 * margin:
            text = text[:-1]
        text += '…'
    canvas.text((w // 2, round(h * .059)), text, fill=8, font=heading, anchor='mm')
    canvas.text((w // 2, round(h * .088)), label, fill=75, font=font, anchor='mm')
    y = round(h * .95)
    canvas.line((margin, y, w-margin, y), fill=180, width=max(1, w//1400))
    canvas.text((margin, y + round(h * .015)), '桂花音乐   /   OSMANTHUS', fill=88, font=font, anchor='lm')
    canvas.text((w - margin, y + round(h * .015)), f'{page}  /  {pages}', fill=64, font=font, anchor='rm')


def _render(folder, xml, title, label, count, duration, bar_seconds):
    import verovio
    import resvg_py

    toolkit = verovio.toolkit()
    # Keep a 6.56 mm staff on full sheets. Short excerpts can afford larger
    # symbols, while the maximum bounds vertical density on longer pieces.
    short = count <= 12
    toolkit.setOptions(dict(unit=10 if short else 8.2, minLastJustification=.45,
                            systemMaxPerPage=11, spacingLinear=.32 if short else .25,
                            header='none', footer='none', pageWidth=PAGE_W, pageHeight=PAGE_H,
                            pageMarginLeft=MARGIN_X, pageMarginRight=MARGIN_X,
                            pageMarginTop=MARGIN_TOP, pageMarginBottom=MARGIN_BOTTOM,
                            justifyVertically=True, spacingSystem=8 if short else 5, breaksNoWidow=True,
                            font='Bravura', svgTextAsPaths=True, svgViewBox=True,
                            svgAdditionalAttribute=['measure@n']))
    if not toolkit.loadData(xml.decode('utf-8')) or not toolkit.getPageCount():
        raise ValueError("谱面排版失败，请尝试更短的片段")
    pages = []
    total = toolkit.getPageCount()
    for number in range(1, total + 1):
        svg = toolkit.renderToSVG(number)
        bars = list(_measures(svg, bar_seconds, duration))
        if not bars:
            raise ValueError('排版未能完整覆盖歌曲')
        file = f'page-{number}.png'
        pages.append(dict(file=file, start=bars[0]['start'], end=bars[-1]['end'], measures=bars))
        # Embedded path glyphs keep music symbols independent of system fonts.
        # Stream the printable pages to disk so long songs only cost one page of RAM.
        png = resvg_py.svg_to_bytes(svg_string=svg, width=2480, background='white', skip_system_fonts=True)
        with Image.open(io.BytesIO(png)) as raw:
            sheet = raw.convert("L")
        _page(sheet, title, label, number, total)
        sheet.save(folder/'score.pdf', format="PDF", resolution=300.0, quality=97, title=title, append=number > 1)
        sheet.thumbnail((1480, 2100), resample=Image.Resampling.LANCZOS)
        sheet.save(folder/file)
        sheet.close()
    if [m['number'] for p in pages for m in p['measures']] != list(range(1, count+1)):
        raise ValueError('谱面小节不完整，请重新生成')
    return pages


def engrave(folder: Path, notes: list[dict], *, title: str, bpm: float, meter: str,
            duration: float, mode: str, fifths: int, minor: bool) -> list[dict]:
    """All times are in seconds from the first bar. BPM always counts quarters."""
    if (mode not in MODE_LABEL or meter not in ("4/4", "3/4", "6/8")
            or not -7 <= fifths <= 7 or not math.isfinite(duration) or duration <= 0
            or not 4 <= bpm <= 500):
        raise ValueError("请检查谱面类型、调号、拍号和速度")
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    title = ''.join(ch for ch in title if ch.isprintable())[:160].strip() or "未命名"
    beats, unit = map(int, meter.split('/'))
    bar_seconds = 240 * beats / (unit * bpm)
    grid = _grid(notes, bpm, mode == 'piano', duration)
    bar_ticks = beats * 4 * DIVISIONS // unit
    count = max(math.ceil(max(n.end for n in grid) / bar_ticks), math.ceil(duration / bar_seconds - 1e-8))
    if count > 1600:
        raise ValueError("小节数量过多，请缩短音频或降低速度")
    key = KEYS[int(bool(minor))][fifths + 7]
    xml = _musicxml(grid, title, mode, bpm, beats, unit, fifths, minor, count)
    (folder / 'score.musicxml').write_bytes(xml)
    _write_midi(folder / 'score.mid', grid, bpm, beats, unit, key)
    label = "    ·    ".join((MODE_LABEL[mode], key, meter))
    return _render(folder, xml, title, label, count, duration, bar_seconds)
