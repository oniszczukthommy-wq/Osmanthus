"""Independent stereo stems with an optional original-triggered music envelope.

Track gain is applied before summing. Only the final mix receives local peak
limiting, so moving a cue cannot change an exported music or original stem.
"""

from __future__ import annotations

from uuid import UUID

import numpy as np

from p2_foley import KINDS, MAX_BYTES, _num, _size, effect

CEILING = 0.98
MAX_EVENTS = 256
CHUNK = 65536


def _check_audio(audio, count):
    if (
        not isinstance(audio, np.ndarray)
        or audio.ndim not in (1, 2)
        or (audio.ndim == 2 and audio.shape[1] not in (1, 2))
        or audio.dtype.kind != 'f'
        or audio.size == 0
    ):
        raise ValueError('请使用单声道或双声道浮点音频')
    for start in range(0, count, CHUNK):
        block = audio[start : min(count, start + CHUNK)]
        if not np.isfinite(block).all() or np.max(abs(block)) > 16:
            raise ValueError('音轨含无效采样')
    return audio[:, None] if audio.ndim == 1 else audio


def _stem(data, gain, n):
    count = 0 if data is None else min(n, len(data)) if isinstance(data, np.ndarray) and data.ndim else 0
    if data is not None:
        data = _check_audio(data, count)
    out = np.zeros((n, 2), 'float32')
    if count and gain:
        np.multiply(data[:count], gain, out=out[:count])
    return out


def _levels(track, width, rms):
    """Measure block energy or stereo peak with bounded temporary storage."""
    n = len(track)
    buf = np.empty((n + width - 1) // width, dtype='float32')
    for first in range(0, len(buf), 512):
        src = track[first * width : (first + 512) * width]
        if len(src) % width:
            src = np.pad(src, ((0, width - len(src) % width), (0, 0)))
        blocks = src.reshape(-1, width, 2)
        if rms:
            val = np.sqrt(np.mean(blocks**2, axis=(1, 2)))
        else:
            val = np.max(np.abs(blocks), axis=(1, 2))
        buf[first : first + len(val)] = val
    return buf


def _apply_curve(track, required, width, lookahead, release):
    """Both endpoints of every linear gain segment stay below its block limit."""
    if np.min(required) >= 1.0:
        return 1.0
    gain = np.minimum(np.r_[1.0, required], np.r_[required, 1.0])
    base = gain.copy()
    # Finite attack and release make all samples outside the window bit-identical.
    for steps, before in [(lookahead, True), (release, False)]:
        for k in range(1, min(steps + 1, len(base))):
            weight = (1 + np.cos(np.pi * k / (steps + 1))) * 0.5
            target, origin = (gain[:-k], base[k:]) if before else (gain[k:], base[:-k])
            np.minimum(target, 1.0 - (1.0 - origin) * weight, out=target)
    points = np.arange(len(gain)) * width
    for a in range(0, len(track), CHUNK):
        b = min(len(track), a + CHUNK)
        local = np.interp(np.arange(a, b), points, gain).astype('float32')
        track[a:b] *= local[:, None]
    return float(np.min(required))


def _place(out, events, sr, duration):
    if not isinstance(events, list) or len(events) > MAX_EVENTS:
        raise ValueError('音效事件格式无效或过多')
    hits, seen = {}, set()
    for event in events:
        if not isinstance(event, dict):
            raise ValueError('音效事件格式无效')
        try:
            ident = UUID(str(event.get('id')))
        except ValueError:
            raise ValueError('无效的音效编号') from None
        if ident in seen:
            raise ValueError('音效编号重复')
        seen.add(ident)
        kind = event.get('kind')
        if kind not in KINDS or type(event.get('mute', False)) is not bool:
            raise ValueError('请检查音效类型和静音设置')
        t = _num(event.get('time'), 0, duration)
        start = round(t * sr)
        if t >= duration or start >= len(out):
            raise ValueError('音效起点超出视频时长')
        gain = _num(event.get('gain', 1.0), 0, 1.5)
        if not gain or event.get('mute', False):
            continue
        data = event.get('samples')
        if data is None:
            if kind not in hits:
                hits[kind] = effect(kind, sr)
            data = hits[kind]
        if not isinstance(data, np.ndarray) or data.ndim not in (1, 2):
            raise ValueError('导入音效无效')
        count = min(len(data), len(out) - start)
        samples = _check_audio(data, count)
        for left in range(0, count, CHUNK):
            right = min(count, left + CHUNK)
            out[start + left : start + right] += samples[left:right] * gain


def mix(original, music, events, sr, duration, original_gain=1.0, music_gain=0.35, fx_gain=0.75, duck=False):
    """Return floating-point stems, final output peak and minimum linear master gain."""
    n = _size(sr, duration)
    if 4 * n * 2 * 4 > MAX_BYTES:
        raise ValueError('四轨混合超过 512 MB，请先分段')
    if type(duck) is not bool:
        raise ValueError('配乐避让选项无效')
    original_gain, music_gain, fx_gain = (_num(g, 0, 2) for g in (original_gain, music_gain, fx_gain))
    voice = _stem(original, original_gain, n)
    score = _stem(music, music_gain, n)
    effects = np.zeros_like(voice)
    _place(effects, events, sr, duration)
    effects *= fx_gain
    if duck and original is not None and music is not None and original_gain and music_gain:
        width = round(sr * 0.01)
        level = _levels(voice, width, True)
        # Activity-triggered attenuation, not speech recognition. Up to about 9 dB.
        required = 1 - 0.65 * np.clip((level - 0.012) / 0.07, 0, 1)
        _apply_curve(score, required, width, 3, 24)
    result = voice + score
    result += effects
    width = round(sr * 0.0025)
    peak = _levels(result, width, False)
    required = CEILING / np.maximum(peak, CEILING)
    attenuation = _apply_curve(result, required, width, 3, 32)
    return dict(
        original=voice,
        music=score,
        effects=effects,
        mix=result,
        peak=max(float(result.max()), -float(result.min())),
        attenuation=attenuation,
    )
