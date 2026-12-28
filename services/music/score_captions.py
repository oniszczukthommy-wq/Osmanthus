"""Validated, versioned plain-text cues. Preview and export use the same rasterizer."""

from __future__ import annotations

import html
import io
import math
import re
import unicodedata

from PIL import Image, ImageDraw, ImageFont

from p0_shorts import _font_path


def milliseconds(value):
    if type(value) not in (int, float) or not math.isfinite(value) or value < 0 or value > 60:
        raise ValueError('字幕时间须在 0 到 60 秒之间')
    return math.floor(value * 1000 + 0.5)


def validate(raw, duration):
    if (
        not isinstance(raw, dict)
        or not isinstance(raw.get('rows'), list)
        or len(raw['rows']) > 200
        or type(raw.get('burn')) is not bool
        or raw.get('position') not in ('top', 'bottom')
        or raw.get('style') not in ('plain', 'box')
    ):
        raise ValueError('字幕设置有误，最多可保留 200 句')
    rows = []
    last = 0
    for n, row in enumerate(raw['rows'], 1):
        if not isinstance(row, dict) or not isinstance(row.get('text'), str):
            raise ValueError(f'第 {n} 句字幕格式有误')
        a, b = milliseconds(row.get('start')), milliseconds(row.get('end'))
        text = row['text'].replace('\r\n', '\n').strip()
        if (
            not 1 <= len(text) <= 120
            or text.count('\n') > 1
            or any(unicodedata.category(c) in ('Cc', 'Cs') and c != '\n' for c in text)
            or any('\u2028' <= c <= '\u202e' or '\u2066' <= c <= '\u2069' for c in text)
        ):
            raise ValueError(f'第 {n} 句请保留 1 至 120 个字符，最多两行')
        if a < last or b - a < 40 or b > milliseconds(duration):
            raise ValueError(f'第 {n} 句时间重叠、短于 0.04 秒或超出视频')
        last = b
        rows.append(dict(start=a / 1000, end=b / 1000, text=text))
    return dict(rows=rows, position=raw['position'], style=raw['style'], burn=raw['burn'])


def stamp(sec, vtt=False):
    full, ms = divmod(milliseconds(sec), 1000)
    return f'00:{full // 60:02d}:{full % 60:02d}{"." if vtt else ","}{ms:03d}'


def sidecars(rows):
    srt, vtt, lrc = [], ['WEBVTT\n'], []

    def tag(t):
        return '[' + stamp(t, True)[3:] + ']'

    for i, row in enumerate(rows):
        a, b, text = row['start'], row['end'], row['text']
        srt.append(f'{i + 1}\n{stamp(a)} --> {stamp(b)}\n{text}\n')
        vtt.append(f'{stamp(a, True)} --> {stamp(b, True)}\n{html.escape(text, quote=False)}\n')
        safe = ' ' if re.match(r'^\[\d{1,6}:[0-5]\d(?:[.:]\d{1,3})?\]', text) else ''
        lrc.append(tag(a) + safe + text.replace('\n', ' '))
        if i + 1 == len(rows) or b < rows[i + 1]['start']:
            lrc.append(tag(b))
    return {
        'srt': '\n'.join(srt),
        'vtt': '\n'.join(vtt),
        'lrc': '\n'.join(lrc) + '\n',
        'txt': '\n'.join(r['text'] for r in rows) + '\n',
    }


def wrap(text, font, width):
    """Try balanced breaks, preferring punctuation and whole words. Preserve authored newlines."""
    if '\n' in text:
        lines = text.split('\n')
        return lines if max(map(font.getlength, lines)) <= width else None
    advance = font.getlength(text)
    if advance <= width:
        return [text]
    if advance > 2.12 * width:
        return None
    options = []
    for k in range(1, len(text)):
        if unicodedata.combining(text[k]) or text[k] in '\ufe0f\u200d' or text[k - 1] == '\u200d':
            continue
        first, second = text[:k].rstrip(), text[k:].lstrip()
        if not first or not second:
            continue
        a, b = font.getlength(first), font.getlength(second)
        if max(a, b) > width:
            continue
        weight = abs(a - b) / width
        if (
            second[0] in '，。、！？；：,.?!;:》」”）'
            or first[-1] in '《「“（'
            or re.fullmatch('[A-Za-z0-9]{2}', text[k - 1 : k + 1])
        ):
            weight += 8
        if first[-1] in '，。！？,.;；!?':
            weight -= 0.8
        if text[k].isspace() or text[k - 1].isspace():
            weight -= 0.3
        options.append((weight, k, [first, second]))
    return min(options)[2] if options else None


def sprite(size, track, index):
    """Return an RGBA strip and its destination. Never interpret subtitle markup as commands."""
    width, height = size
    text = track['rows'][index]['text']
    face, face_index = _font_path(not text.isascii())
    target = max(7, round(min(width * 0.057, height * 0.056)))
    minimum = max(6, round(0.64 * target))
    for pixels in range(target, minimum - 1, -1):
        font = ImageFont.truetype(face, pixels, index=face_index) if face else ImageFont.load_default(pixels)
        lines = wrap(text, font, width * 0.84)
        if not lines:
            continue
        stroke = max(1, round(pixels * 0.056))
        bounds = [font.getbbox(line, stroke_width=stroke) for line in lines]
        gap = max(1, round(pixels * 0.22))
        pad = max(2, round(pixels * 0.24))
        w = max(right - left for left, _, right, _ in bounds) + 2 * pad
        h = sum(b - t for _, t, _, b in bounds) + (len(lines) - 1) * gap + 2 * pad
        if w > width or h > height * 0.6:
            continue
        strip = Image.new('RGBA', (w, h))
        draw = ImageDraw.Draw(strip)
        if track['style'] == 'box':
            draw.rounded_rectangle((0, 0, w - 1, h - 1), radius=pad, fill=(10, 10, 12, 187))
        y = pad
        for line, (left, top, right, bottom) in zip(lines, bounds):
            draw.text(
                ((w - right + left) // 2 - left, y - top),
                line,
                font=font,
                fill='white',
                stroke_width=stroke,
                stroke_fill=(8, 8, 10, 235),
            )
            y += bottom - top + gap
        safe = round(height * 0.10)
        return strip, ((width - w) // 2, safe if track['position'] == 'top' else height - safe - h)
    raise ValueError(f'第 {index + 1} 句在当前画幅内放不下，请拆句或关闭字幕写入后导出')


def preview(size, track, index):
    if not 0 <= index < len(track['rows']):
        raise ValueError('字幕已更新')
    layer, pos = sprite(size, track, index)
    overlay = Image.new('RGBA', size)
    overlay.paste(layer, pos)
    buf = io.BytesIO()
    overlay.save(buf, format='PNG', compress_level=2)
    return buf.getvalue()


class Painter:
    """Consume frames in order. Store only the currently visible caption bitmap."""

    def __init__(self, size, track, fps):
        self.size, self.track, self.fps = size, track, fps
        self.ranges = [(milliseconds(r['start']) * fps, milliseconds(r['end']) * fps) for r in track['rows']]
        self.index = 0
        self.current = None

    def overlay(self, frame):
        t = frame * 1000
        while self.index < len(self.ranges) and self.ranges[self.index][1] <= t:
            self.index += 1
            self.current = None
        if self.index == len(self.ranges) or t < self.ranges[self.index][0]:
            return None
        if self.current is None:
            self.current = sprite(self.size, self.track, self.index)
        return self.current
