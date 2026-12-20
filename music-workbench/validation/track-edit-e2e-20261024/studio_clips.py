"""Non-destructive clip edits. All offsets are integer frames on the original song."""
import math

import numpy as np


def base_clip(track, frames):
    return dict(source=track, offset=0, start=0, length=frames, curve=[])


def _index(value, limit):
    if type(value) is not int or not 0 <= value < limit:
        raise ValueError('片段或时间超出范围，请重新选择')
    return value


def _cut_curve(curve, start, length):
    if not curve:
        return []
    end = start + length - 1
    x, y = zip(*curve)
    return ([[0, float(np.interp(start, x, y))]] +
            [[k - start, g] for k, g in curve if start < k < end] +
            [[length - 1, float(np.interp(end, x, y))]])


def _curve(points, length):
    if not isinstance(points, list) or len(points) > 128:
        raise ValueError('每个片段最多可设 128 个音量点')
    last = -1
    for pair in points:
        if not isinstance(pair, list) or len(pair) != 2:
            raise ValueError('无效的音量点')
        frame, level = pair
        if _index(frame, length) <= last:
            raise ValueError('音量点需要按时间顺序排列')
        if type(level) not in (int, float) or not 0 <= level <= 1 or not math.isfinite(level):
            raise ValueError('音量应在 0% 至 100% 之间')
        last = frame
    if points and (points[0][0] != 0 or last != length - 1):
        raise ValueError('请保留片段首尾的音量点')
    return [list(p) for p in points]


def _fade(clip, incoming, count):
    last = clip['length'] - 1
    if type(count) is not int or not 2 <= count <= clip['length']:
        raise ValueError('淡化时长应为正数，且不能超过当前片段')
    points = clip['curve'] or [[0, 1], [last, 1]]
    stop = count - 1 if incoming else last - count + 1
    new = [[0, 0], [stop, 1]] + [p for p in points if p[0] > stop] if incoming else (
        [p for p in points if p[0] < stop] + [[stop, 1], [last, 0]])
    clip['curve'] = _curve(new, clip['length'])


def edit(tracks, name, cmd, frames, rate):
    """Change the candidate copy, never the live state. Reject ambiguous edits."""
    def lane(track):
        if track not in tracks or tracks[track].get('removed'):
            raise ValueError('请选择已有轨道')
        return tracks[track].setdefault('clips', [base_clip(track, frames)])

    current = lane(name)
    i = _index(cmd.get('index'), len(current))
    clip = current[i]
    at, length = clip['start'], clip['length']
    op = cmd['type']
    if op == 'clip_split':
        k = _index(cmd.get('frame'), frames) - at
        if min(k, length - k) < max(2, round(rate * .01)):
            raise ValueError('请在片段内切分，两侧各保留至少 0.01 秒')
        if len(current) >= 256:
            raise ValueError('每轨最多 256 个片段')
        current[i:i+1] = [
            dict(clip, length=k, curve=_cut_curve(clip['curve'], 0, k)),
            dict(clip, start=at+k, offset=clip['offset']+k, length=length-k,
                 curve=_cut_curve(clip['curve'], k, length-k))]
        return f'切分片段 · {(at+k)/rate:.3f} 秒'
    if op == 'clip_move':
        to = cmd.get('target')
        target = lane(to)
        start = _index(cmd.get('frame'), frames)
        if start + length > frames:
            raise ValueError('片段超出歌曲结尾，请提前起点或先切分')
        if to != name:
            if len(target) >= 256:
                raise ValueError('目标轨道片段过多')
            target.append(current.pop(i))
        clip['start'] = start
        return f'移动片段 · {at/rate:.3f} → {start/rate:.3f} 秒'
    if op == 'clip_curve':
        clip['curve'] = _curve(cmd.get('points'), length)
        return '调整片段音量曲线' if clip['curve'] else '复原片段音量曲线'
    if op == 'clip_fade':
        side = cmd.get('side')
        if side not in ('in', 'out'):
            raise ValueError('请选择淡入或淡出')
        _fade(clip, side == 'in', cmd.get('count'))
        return '片段淡入' if side == 'in' else '片段淡出'
    if op == 'clip_crossfade':
        other = current[_index(cmd.get('other'), len(current))]
        left, right = sorted([clip, other], key=lambda c: c['start'])
        end = left['start'] + left['length']
        if not left['start'] < right['start'] < end < right['start'] + right['length']:
            raise ValueError('请让同轨两个片段的首尾部分重叠')
        overlap = end - right['start']
        _fade(left, False, overlap)
        _fade(right, True, overlap)
        return f'交叉淡化 · {overlap/rate:.3f} 秒'
    if op == 'clip_delete':
        current.pop(i)
        return '移除片段，保留空位'
    raise ValueError('未知的片段操作')


def arrange(clips, read, shape):
    """Source ids always read unarranged stems, even for reciprocal lane moves."""
    out = np.zeros(shape, dtype='float32')
    for name in dict.fromkeys(c['source'] for c in clips):
        source = read(name)
        for c in clips:
            if c['source'] != name:
                continue
            start, pos, n = c['start'], c['offset'], c['length']
            piece = source[pos:pos+n]
            if c['curve']:
                # Avoid a song-sized float64 position array for volume automation.
                piece = piece.copy()
                for (a, left), (b, right) in zip(c['curve'], c['curve'][1:]):
                    piece[a:b] *= np.linspace(left, right, b-a, endpoint=False, dtype='float32')[:, None]
                piece[-1] *= c['curve'][-1][1]
            out[start:start+n] += piece
    return out
