"""Conservative lyric structure hints and LRC import. No audio timing inference."""

from __future__ import annotations

from collections import Counter, defaultdict
import math
import re
import unicodedata

UNKNOWN = '未分段'
SECTIONS = {
    '前奏': ('前奏', 'intro'),
    '主歌': ('主歌', 'verse'),
    '预副歌': ('预副歌', '导歌', 'prechorus'),
    '副歌': ('副歌', 'chorus', 'refrain', 'hook'),
    '间奏': ('间奏', 'interlude', 'instrumental', 'inst', 'break', 'solo'),
    '桥段': ('桥段', '桥', 'bridge'),
    '尾奏': ('尾奏', '尾声', 'outro', 'ending'),
    UNKNOWN: (UNKNOWN,),
}
ALIASES = {alias: name for name, aliases in SECTIONS.items() for alias in aliases}
TAG = re.compile(r'^(?:\[([^\]]+)\]|【([^】]+)】)\s*')
STAMP = re.compile(r'(\d{1,4}):([0-5]\d)(?:[.:,](\d{1,3}))?')
METADATA = re.compile(r'(?:ar|ti|al|by|au|re|ve|length|id|tool|language|kana|la|artist|title|album):.*', re.I)


def _section(raw):
    tag = unicodedata.normalize('NFKC', raw).casefold().strip()
    tag = re.sub(r'[\s_\-:]+', '', tag)
    return ALIASES.get(re.sub(r'[0-9一二三四五六七八九十]+$', '', tag))


def parse_lrc(text, duration):
    """Use the next timestamp (or song end) as a display boundary, not word alignment.

    Timed empty lines stop the previous caption. Pure text is left for manual
    tapping. Ambiguous coincident rows and partially timed files are rejected
    instead of silently deleting words or inventing timecodes.
    """
    if not isinstance(text, str) or len(text) > 250_000 or '\x00' in text:
        raise ValueError('请使用有效的 LRC 歌词文本')
    if (
        isinstance(duration, bool)
        or not isinstance(duration, (int, float))
        or not math.isfinite(duration)
        or duration <= 0
    ):
        raise ValueError('请提供有效的歌曲时长')
    label, offset, events, untimed = UNKNOWN, 0, {}, []
    for line_no, raw in enumerate(text.lstrip('\ufeff').splitlines(), 1):
        line = raw.strip()
        stamps = []
        while match := TAG.match(line):
            value = (match.group(1) or match.group(2)).strip()
            tag = unicodedata.normalize('NFKC', value)
            if stamp := STAMP.fullmatch(tag):
                minutes, seconds, fraction = stamp.groups()
                stamps.append((int(minutes) * 60 + int(seconds)) * 1000 + int((fraction or '').ljust(3, '0')))
            elif section := _section(tag):
                label = section
            elif shift := re.fullmatch(r'offset:\s*([+-]?\d{1,8})', tag, re.I):
                offset = int(shift.group(1))
            elif METADATA.fullmatch(tag):
                pass
            elif re.match(r'[-+]?\d+:', tag):
                raise ValueError(f'第 {line_no} 行时间戳无效，请使用 [分:秒.毫秒]')
            else:
                break  # A bracketed word may be part of the actual lyric.
            line = line[match.end() :].strip()
        if not stamps:
            if line:
                untimed.append(line_no)
            continue
        if len(line) > 300:
            raise ValueError(f'第 {line_no} 行歌词超过 300 字')
        for ms in stamps:
            old = events.get(ms)
            if old and old[0] and line and old[0] != line:
                raise ValueError(f'第 {line_no} 行时间戳与另一句歌词冲突')
            if old is None or not old[0]:
                events[ms] = (line, label)
            if len(events) > 1200:
                raise ValueError('歌词时间戳过多')
    if not events:
        return []
    if untimed:
        raise ValueError(f'第 {untimed[0]} 行缺少时间戳，请补齐后再导入')
    rows = []
    times = sorted(events)
    for i, ms in enumerate(times):
        lyric, section = events[ms]
        start = (ms + offset) / 1000
        if start < 0 or start > duration + 0.001 or (lyric and start >= duration):
            raise ValueError('歌词时间戳超出歌曲范围，请检查时间与偏移量')
        if lyric:
            end = min((times[i + 1] + offset) / 1000, duration) if i + 1 < len(times) else duration
            rows.append(dict(start=start, end=end, text=lyric, section=section))
    if len(rows) > 400 or sum(len(r['text']) + 1 for r in rows) > 12000:
        raise ValueError('歌词最多 400 行，总长不超过 12000 字')
    return rows


def _key(text):
    clean = unicodedata.normalize('NFKC', text).casefold()
    return ''.join(c for c in clean if c.isalnum())


def _meaningful(key):
    return len(key) >= 2 and not re.fullmatch(
        r'(?:啊|喔|哦|哈|啦|哎|嘿|哟|呜|嗯|la|na|oh|ooh|ah|yeah|hey)+', key
    )


def suggest(lines):
    """Mark repeated adjacent lyric pairs, then comparable stanzas before them.

    Preserve explicit structure and all original timestamps. A lone repeated
    line or a single nonrepeating stanza provides no reliable verse boundary.
    """
    rows = [dict(row, section=row.get('section') or UNKNOWN) for row in lines]
    keys = [_key(row['text']) for row in rows]
    pairs = defaultdict(list)
    for i, pair in enumerate(zip(keys, keys[1:])):
        if pair[0] != pair[1] and all(map(_meaningful, pair)):
            pairs[pair].append(i)
    explicit_chorus = any(r['section'] == '副歌' for r in rows)
    chorus = set()
    for positions in pairs.values():
        if len(positions) < 2:
            continue
        indices = {j for i in positions for j in (i, i + 1)}
        known = {rows[i]['section'] for i in indices} - {UNKNOWN}
        if known - {'副歌'} or (explicit_chorus and not known):
            continue
        chorus.update(indices)
    for i in chorus:
        rows[i]['section'] = '副歌'

    # Verse hints need two comparable, non-repeated blocks before matching
    # refrains. Never label the remainder after the last refrain by exclusion.
    counts = Counter(keys)
    verses = defaultdict(list)
    for i in range(len(rows) - 1):
        if rows[i]['section'] != '副歌' or rows[i + 1]['section'] != '副歌':
            continue
        if i and rows[i - 1]['section'] == '副歌':
            continue
        first = i
        while first > 0 and rows[first - 1]['section'] in (UNKNOWN, '主歌'):
            first -= 1
        if 2 <= i - first <= 12 and all(_meaningful(k) and counts[k] == 1 for k in keys[first:i]):
            verses[tuple(keys[i : i + 2])].append(range(first, i))
    for groups in verses.values():
        for group in groups:
            if any(other != group and abs(len(other) - len(group)) <= 1 for other in groups):
                for index in group:
                    if rows[index]['section'] == UNKNOWN:
                        rows[index]['section'] = '主歌'
    return rows
