"""Local arrangement edits, lyric timing and read-only director shot mapping.

All intervals are half open, in seconds. Audio boundaries are snapped to samples
once, then reused for the returned mapping. No model, disk access or MV mutation.
"""

from __future__ import annotations

from bisect import bisect_left
import math

import numpy as np

MAX_DURATION = 1200
MAX_AUDIO_BYTES = 512 * 1024 * 1024
MAX_PARTS = 1024
MAX_SHOTS = 1200
MAX_SHOT_FRAGMENTS = 4096
MAX_LINES = 400
MAX_TEXT = 12000
# Refine persists lyric timestamps and displayed durations to 4 decimals.
# Mapping timestamps use the original sample grid, even across several edits.
HALF_TICK = 0.00005 + 1e-10


def _number(value):
    if (
        isinstance(value, bool)
        or not isinstance(value, (float, int))
        or not -1e8 < value < 1e8
        or not math.isfinite(value)
    ):
        raise ValueError('段落时间须为有限数字')
    return float(value)


def _saved_parts(previous, duration, rows, sr):
    from refine import SECTIONS

    parts = []
    cuts = [0.0]
    for i, item in enumerate(previous):
        start, end = _range(item)
        label = item.get('label')
        if label not in SECTIONS:
            raise ValueError('时间映射的段落标签无效')
        # Both sides of an internal join were saved from the same sample.
        # Only the outer song duration may have been rounded separately.
        if abs(start - cuts[-1]) > 1e-10 or end > duration + HALF_TICK:
            raise ValueError('时间映射须从零开始、连续且在歌曲范围内')
        if i == len(previous) - 1:
            if abs(end - duration) > HALF_TICK:
                raise ValueError('时间映射未覆盖整首歌曲，请重新载入')
            end = duration
        start = cuts[-1]
        if end <= start or (sr and round(end * sr) <= round(start * sr)):
            raise ValueError('某段短于一个采样点，请先调整时间')
        parts.append(dict(index=i, start=start, end=end, label=label, line_count=0))
        cuts.append(end)

    def snap(t):
        # A rounded onset just before a cut must not leak a few samples of
        # the next caption into the previous chorus on the second pass.
        pos = bisect_left(cuts, t)
        nearest = min(cuts[max(0, pos - 1) : pos + 1], key=lambda value: abs(value - t))
        return nearest if abs(t - nearest) <= HALF_TICK else t

    for row in rows:
        a, b = snap(row['start']), snap(row['end'])
        if a >= b:
            raise ValueError('歌词在段落边界处过短，请调整歌词时间')
        row.update(start=a, end=b)
        for part in parts:
            if part['start'] >= b:
                break
            if part['end'] > a:
                part['line_count'] += 1
    return parts, rows


def _timeline(lines, duration, previous=None, sr=None):
    # Lazy import allows the HTTP handler to import the pure module at startup.
    from refine import checked_lines

    duration = _number(duration)
    if not 0 < duration <= MAX_DURATION:
        raise ValueError('请使用 20 分钟以内的歌曲')
    if not isinstance(lines, list) or len(lines) > MAX_LINES:
        raise ValueError('歌词最多 400 行')
    if previous is not None and (not isinstance(previous, list) or len(previous) > MAX_PARTS):
        raise ValueError('时间映射无效或超过 1024 段')
    # Some imported clocks let a previous caption linger into the next section.
    # End it at the actual next lyric onset without shifting that onset.
    copied = []
    for item in lines:
        if not isinstance(item, dict):
            raise ValueError('无效的歌词行')
        row = dict(item)
        a, b = _number(row.get('start')), _number(row.get('end'))
        if not 0 <= a < b <= duration + 0.001:
            raise ValueError('歌词时间超出歌曲范围')
        if copied and a < copied[-1]['end'] and row.get('section') != copied[-1].get('section'):
            copied[-1]['end'] = a
        copied.append(row)
    rows = checked_lines(copied, duration)
    if previous:
        return _saved_parts(previous, duration, rows, sr)
    if not rows:
        return [dict(index=0, start=0.0, end=duration, label='未分段', line_count=0)], rows

    parts = []

    def append(start, end, label, count):
        if end <= start:
            return
        if parts and parts[-1]['label'] == label:
            parts[-1]['end'] = end
            parts[-1]['line_count'] += count
        else:
            parts.append(dict(index=len(parts), start=start, end=end, label=label, line_count=count))

    cursor = 0.0
    for index, row in enumerate(rows):
        start, end = row['start'], row['end']
        # Separate a meaningful instrumental gap. Keep short breaths with
        # the preceding line, so normal pauses don't create tiny sections.
        if start - cursor >= (2 if index else 0.5):
            append(cursor, start, '间奏' if index else '前奏', 0)
        elif parts:
            parts[-1]['end'] = start
        else:
            start = 0.0
        append(start, end, row['section'], 1)
        cursor = end
    if duration - cursor >= 0.5:
        append(cursor, duration, '尾奏', 0)
    else:
        parts[-1]['end'] = duration
    return parts, rows


def sections(lines, duration, previous=None):
    """Keep each saved occurrence distinct. Infer from lyrics only for a fresh timeline."""
    return _timeline(lines, duration, previous)[0]


def _audio(samples, sr):
    if (
        not isinstance(samples, np.ndarray)
        or samples.ndim not in (1, 2)
        or (samples.ndim == 2 and samples.shape[1] not in (1, 2))
        or samples.dtype.kind not in 'fi'
    ):
        raise ValueError('请提供单声道或双声道音频')
    if isinstance(sr, bool) or not isinstance(sr, (int, np.integer)) or not 8000 <= sr <= 96000:
        raise ValueError('采样率需为 8 至 96 kHz')
    if not 0 < len(samples) <= int(sr) * MAX_DURATION:
        raise ValueError('请使用 20 分钟以内的音频')
    for i in range(0, len(samples), 65536):
        if not np.isfinite(samples[i : i + 65536]).all():
            raise ValueError('音频含有无效样本')
    return float(2 ** (samples.dtype.itemsize * 8 - 1)) if samples.dtype.kind == 'i' else 1.0


def _plan(parts, order, sr, channels):
    if not isinstance(order, list) or not 1 <= len(order) <= MAX_PARTS:
        raise ValueError('请提供非空的段落顺序，最多 1024 段')
    plan, offset = [], 0
    for item in order:
        if type(item) is int and 0 <= item < len(parts):
            row = parts[item]
            a, b = (round(row[k] * sr) for k in ('start', 'end'))
            size, label = b - a, row['label']
        elif isinstance(item, dict) and set(item) == {'bridge'}:
            length = _number(item['bridge'])
            if not 1 <= length <= 30:
                raise ValueError('器乐过门应为 1 至 30 秒')
            a = b = None
            size, label = round(length * sr), '间奏'
        else:
            raise ValueError('段落编号或插入内容无效，请刷新后重试')
        if size <= 0:
            raise ValueError('某段短于一个采样点，请先调整时间')
        if offset + size > sr * MAX_DURATION or (offset + size) * channels * 4 > MAX_AUDIO_BYTES:
            raise ValueError('编排结果超过 20 分钟或 512 MB，请减少重复段落')
        plan.append((offset, offset + size, a, b, label))
        offset += size
    return plan


def _map_rows(rows, plan, sr):
    from refine import checked_lines

    result, mapping, total = [], [], 0
    intervals = [(round(r['start'] * sr), round(r['end'] * sr), r) for r in rows]
    spans = []
    for start, end, a, b, label in plan:
        mapping.append(
            dict(
                start=start / sr,
                end=end / sr,
                label=label,
                source_start=None if a is None else a / sr,
                source_end=None if b is None else b / sr,
            )
        )
        if a is None:
            continue
        # Keep a newly edited caption intact across an unchanged join. If
        # the two pieces move apart, each keeps only its own intersection.
        if spans and spans[-1][1] == start and spans[-1][3] == a:
            spans[-1] = (spans[-1][0], end, spans[-1][2], b)
        else:
            spans.append((start, end, a, b))
    for start, _, a, b in spans:
        for left, right, row in intervals:
            x, y = max(left, a), min(right, b)
            if x >= y:
                continue
            total += len(row['text']) + 1
            if len(result) >= MAX_LINES or total > MAX_TEXT:
                raise ValueError('编排后歌词超过 400 行或 12000 字，请减少重复段落')
            result.append(dict(row, start=(start + x - a) / sr, end=(start + y - a) / sr))
    return checked_lines(result, plan[-1][1] / sr), mapping


def _harmony(context, sr, scale):
    """Estimate a simple major/minor triad from short windows either side of the insert."""
    chroma, levels = np.zeros(12), []
    for signal in context:
        if len(signal) < 0.05 * sr:
            continue
        samples = signal.astype(np.float64, copy=True) / scale
        if samples.ndim == 2:
            samples = samples.mean(axis=1)
        levels.append(float(np.sqrt(np.mean(samples**2))))
        spectrum = np.abs(np.fft.rfft((samples - samples.mean()) * np.hanning(len(samples))))
        frequency = np.fft.rfftfreq(len(samples), 1 / sr)
        usable = (frequency >= 55) & (frequency <= 1200)
        classes = np.rint(69 + 12 * np.log2(frequency[usable] / 440)).astype(int) % 12
        chroma += np.bincount(classes, weights=spectrum[usable], minlength=12)
    # A neutral C-major voicing is deterministic when neither side supplies pitch.
    _, root, third = max(
        (
            (chroma[r] + 0.74 * chroma[(r + t) % 12] + 0.82 * chroma[(r + 7) % 12], r, t)
            for r in range(12)
            for t in (3, 4)
        ),
        key=lambda c: c[0],
        default=(0, 0, 4),
    )
    if chroma.max() < 1e-7:
        root, third = 0, 4
    level = float(np.clip(2.6 * (sum(levels) / len(levels) if levels else 0.06), 0.055, 0.5))
    return 48 + root, third, level


def _instrumental(target, sr, context, scale):
    """Synthesize a quiet broken chord in short note buffers, entirely locally."""
    root, third, level = _harmony(context, sr, scale)
    target.fill(0)
    beats = max(2, 2 * round(len(target) / sr))
    step = len(target) / beats
    pattern = (0, 7, third + 12, 7, 12, 7, third, 7)
    for i in range(beats):
        offset = round(i * step)
        n = min(len(target) - offset, round(step * 1.9))
        t = np.arange(n, dtype='float64') / sr
        hz = 440 * 2 ** ((root + pattern[i % len(pattern)] - 69) / 12)
        phase = 2 * np.pi * hz * t
        note = 0.65 * np.sin(phase) + 0.12 * np.sin(2 * phase) + 0.05 * np.sin(3 * phase)
        if i % 2 == 0:
            note += 0.18 * np.sin(2 * np.pi * 440 * 2 ** ((root - 12 - 69) / 12) * t)
        envelope = np.minimum(t / 0.012, 1.0) * np.exp(-3.7 * t)
        envelope *= np.minimum((n - 1 - np.arange(n)) / (0.02 * sr), 1.0)
        block = (level * note * envelope).astype('float32')
        target[offset : offset + n] += block if target.ndim == 1 else block[:, None]


def _fade(block, sr, incoming):
    size = min(round(sr * 0.008), len(block) // 2)
    if size == 0:
        return
    ramp = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, size))
    if block.ndim == 2:
        ramp = ramp[:, None]
    if incoming:
        block[:size] *= ramp
    else:
        block[-size:] *= ramp[::-1]


def reorder(samples, sr, lines, order, previous=None):
    """Arrange current audio using the last mapping's output cuts, never its old source offsets."""
    scale = _audio(samples, sr)
    sr = int(sr)
    parts, rows = _timeline(lines, len(samples) / sr, previous, sr)
    channels = 1 if samples.ndim == 1 else samples.shape[1]
    plan = _plan(parts, order, sr, channels)
    result, mapping = _map_rows(rows, plan, sr)
    # Both audio size and all expanded lyric limits are checked before allocating output.
    output = np.empty((plan[-1][1], *samples.shape[1:]), dtype=np.float32)
    for i, (start, end, a, b, _) in enumerate(plan):
        block = output[start:end]
        preceding = plan[i - 1][3] if i else 0
        following = plan[i + 1][2] if i + 1 < len(plan) else len(samples)
        if a is None:
            context = []
            if preceding:
                context.append(samples[max(0, preceding - sr // 2) : preceding])
            if following is not None and following < len(samples):
                context.append(samples[following : following + sr // 2])
            _instrumental(block, sr, context, scale)
        elif scale == 1:
            block[:] = samples[a:b]
        else:
            np.divide(samples[a:b], scale, out=block)
        # No crossfade overlap: the song length and every lyric clock stay sample-accurate.
        if a is None or preceding != a:
            _fade(block, sr, True)
        if b is None or following != b:
            _fade(block, sr, False)
    maximum, minimum = float(output.max()), float(output.min())
    if not math.isfinite(maximum) or not math.isfinite(minimum):
        raise ValueError('音频超出可处理范围')
    peak = max(maximum, -minimum)
    if peak > 1:
        output /= peak
    return output, result, mapping


def _range(row):
    if not isinstance(row, dict):
        raise ValueError('镜头或时间映射无效')
    a, b = _number(row.get('start')), _number(row.get('end'))
    if not 0 <= a < b <= MAX_DURATION + 0.001:
        raise ValueError('镜头或映射时间超出歌曲范围')
    return a, b


def remap_shots(shots, mapping):
    """Map director plan.shots into a new review list, without blessing old renders.

    source_id points into the original shotVideos/importedShots tables. Source
    times are absolute song times. A split shot gets a distinct new id per piece.
    """
    if not isinstance(shots, list) or len(shots) > MAX_SHOTS:
        raise ValueError('原分镜列表无效或超过 1200 个镜头')
    if not isinstance(mapping, list) or len(mapping) > MAX_PARTS:
        raise ValueError('时间映射无效或过长')
    source, caption_count = [], 0
    for index, shot in enumerate(shots):
        a, b = _range(shot)
        source_id = shot.get('id', f'shot-{index + 1}')
        if not isinstance(source_id, str) or not 1 <= len(source_id) <= 150:
            raise ValueError('镜头编号无效')
        captions = shot.get('lyrics') or []
        if not isinstance(captions, list) or len(captions) > MAX_LINES:
            raise ValueError('镜头歌词无效')
        caption_count += len(captions)
        if caption_count > 16000:
            raise ValueError('原镜头字幕过多')
        people = shot.get('characterIds') or []
        if (
            not isinstance(people, list)
            or len(people) > 16
            or any(not isinstance(person, str) or len(person) > 150 for person in people)
        ):
            raise ValueError('镜头人物信息无效')
        for caption in captions:
            _range(caption)
            if not isinstance(caption.get('text'), str) or len(caption['text']) > 1000:
                raise ValueError('镜头字幕内容无效')
        source.append((a, b, source_id, shot))
    source.sort(key=lambda item: item[0])
    result, cursor, lyric_count = [], 0.0, 0
    for row in mapping:
        start, end = _range(row)
        if abs(start - cursor) > 0.001:
            raise ValueError('时间映射须从零开始且连续')
        cursor = end
        if not isinstance(row.get('label'), str) or len(row['label']) > 100:
            raise ValueError('时间映射缺少段落标签')
        if len(result) >= MAX_SHOT_FRAGMENTS:
            raise ValueError('重排后的镜头片段过多')
        if 'source_start' not in row or 'source_end' not in row:
            raise ValueError('缺少镜头来源时间')
        if row['source_start'] is None and row['source_end'] is None:
            result.append(
                dict(
                    id=f'shot-{len(result) + 1}',
                    source_id=None,
                    name='器乐过门',
                    label=row['label'],
                    start=start,
                    end=end,
                    duration=end - start,
                    source_start=None,
                    source_end=None,
                    lyrics=[],
                    musicStructure='间奏',
                    needs_review=True,
                )
            )
            continue
        a, b = _number(row['source_start']), _number(row['source_end'])
        if not (0 <= a < b <= MAX_DURATION + 0.001) or abs((b - a) - (end - start)) > 0.001:
            raise ValueError('来源与目标区间时长不一致')
        for left, right, source_id, shot in source:
            x, y = max(a, left), min(b, right)
            if y <= x:
                continue
            if len(result) >= MAX_SHOT_FRAGMENTS:
                raise ValueError('重排后的镜头片段过多')
            item = {
                k: shot[k]
                for k in ('name', 'title', 'description', 'sceneId', 'musicStructure', 'prompt')
                if k in shot
            }
            item['characterIds'] = list(shot.get('characterIds') or [])
            item.update(
                id=f'shot-{len(result) + 1}',
                source_id=source_id,
                start=start + (x - a),
                end=start + (y - a),
                duration=y - x,
                source_start=x,
                source_end=y,
                label=row['label'],
                needs_review=(x != left or y != right or x != start + (x - a)),
            )
            item['lyrics'] = []
            for lyric in shot.get('lyrics') or []:
                la, lb = _range(lyric)
                p, q = max(x, la), min(y, lb)
                if p < q:
                    lyric_count += 1
                    if lyric_count > 16000:
                        raise ValueError('重排后的镜头字幕过多')
                    item['lyrics'].append(
                        dict(start=start + (p - a), end=start + (q - a), text=str(lyric.get('text', '')))
                    )
            result.append(item)
    return result
