"""Local video timing suggestions, instrumental score and separate Foley waveforms.

The detector only sees luminance and transients. A suggested sound is an editable
creative choice, never a claim that an object or action has been recognized.
"""

from __future__ import annotations

from bisect import bisect_left
import math

import numpy as np

KINDS = ('door', 'swoosh', 'impact', 'chime', 'step')
MAX_CUES = 24
MAX_SECONDS = 1200
MAX_BYTES = 512 * 1024 * 1024


def _num(v, lo, hi):
    if isinstance(v, bool) or not isinstance(v, (int, float, np.integer, np.floating)) or not lo <= v <= hi:
        raise ValueError('时间、速度或采样参数无效')
    return float(v)


def _size(sr, duration):
    if not isinstance(sr, (int, np.integer)) or not 8000 <= sr <= 96000:
        raise ValueError('采样率需为 8 至 96 kHz')
    n = round(int(sr) * _num(duration, 0.05, MAX_SECONDS))
    if 8 * n > MAX_BYTES:
        raise ValueError('配乐超出 512 MB，请分段处理')
    return n


def _visual(frames, fps):
    """Detect large persistent frame changes separately from local activity."""
    n = len(frames)
    delta, coverage, local = np.zeros((3, n))
    for i in range(1, n, 128):
        block = frames[i - 1 : i + 128].astype('float32')
        diff = np.abs(np.diff(block, axis=0)) / 255
        j = i + len(diff)
        delta[i:j] = diff.mean(axis=(1, 2))
        coverage[i:j] = (diff > 0.095).mean(axis=(1, 2))
        tiles = diff.reshape(-1, 6, 9, 8, 12).mean(axis=(2, 4)).reshape(-1, 48)
        local[i:j] = np.partition(tiles, -3, axis=1)[:, -3:].mean(axis=1)
    # A one-frame flash produces two large deltas, but the scene before and after agrees.
    ignore = set()
    for i in np.flatnonzero((delta[:-1] > 0.095) & (delta[1:] > 0.095)):
        recovery = np.abs(frames[i - 1].astype('float32') - frames[i + 1]).mean() / 255
        if recovery < min(delta[i], delta[i + 1]) * 0.24:
            ignore.update((i, i + 1))

    cuts, movement = [], []
    for i in np.flatnonzero((delta >= 0.108) | (local >= 0.055)):
        if i in ignore:
            continue
        near = np.concatenate((delta[max(0, i - 3) : i], delta[i + 1 : i + 4]))
        baseline = float(np.median(near)) if len(near) else 0
        if coverage[i] >= 0.4 and delta[i] >= max(0.108, 2.75 * baseline):
            cuts.append((i, min(1.0, 0.5 + delta[i])))
        elif local[i] >= 0.055 and coverage[i] < 0.4:
            # A fixed-speed pan or a continuously moving texture should not
            # produce a stream of one-shot effects.
            prior = local[max(0, i - round(fps * 0.45)) : i]
            if local[i] >= 1.55 * np.median(prior) and local[i] >= max(local[i : i + 3]):
                movement.append((i, min(1.0, 0.3 + local[i] * 1.7)))
    motion = []
    blocked = {idx + diff for idx, _ in cuts for diff in range(-2, 3)}
    for i, strength in movement:
        if i in blocked:
            continue
        if motion and i - motion[-1][0] < 0.35 * fps:
            if strength > motion[-1][1]:
                motion[-1] = (i, strength)
        else:
            motion.append((i, strength))
    return [[(int(i) / fps, float(v)) for i, v in rows] for rows in (cuts, motion)]


def _onsets(original, sr, n):
    """Windowed positive spectral changes, with half-window timestamp correction."""
    if original is None:
        return []
    if (
        not isinstance(original, np.ndarray)
        or original.ndim not in (1, 2)
        or original.ndim == 2
        and original.shape[1] not in (1, 2)
        or original.dtype.kind != 'f'
        or len(original) > n + sr
    ):
        raise ValueError('原声须为长度匹配的单声道或双声道浮点音频')
    # Average consecutive input samples before the FFT to limit memory on long clips.
    factor = max(1, round(sr / 12000))
    rate = sr / factor
    used = min(n, len(original)) // factor
    hop = round(0.01 * rate)
    win = 4 * hop
    if used < win:
        return []
    audio = np.zeros(used + win, 'float32')
    for left in range(0, used, 65536):
        right = min(used, left + 65536)
        part = original[left * factor : right * factor]
        if not np.isfinite(part).all() or np.max(np.abs(part)) > 16:
            raise ValueError('原声音频含无效采样')
        audio[win // 2 + left : win // 2 + right] = part.reshape(right - left, -1).mean(axis=1)
    frames = np.lib.stride_tricks.sliding_window_view(audio, win)[::hop]
    flux = np.zeros(len(frames))
    taper = np.hanning(win)
    last = np.zeros(win // 2 + 1)
    for i in range(0, len(frames), 384):
        spec = np.abs(np.fft.rfft(frames[i : i + 384] * taper))
        rise = np.maximum(0, np.diff(spec, axis=0, prepend=last[None, :]))
        flux[i : i + len(spec)] = rise.sum(axis=1) / win
        last = spec[-1]
    max_flux = float(flux.max())
    if max_flux < 0.002:
        return []
    floor = max(0.002, np.percentile(flux, 95) * 0.15, max_flux * 0.032)
    indexes = np.flatnonzero((flux[1:-1] > flux[:-2]) & (flux[1:-1] >= flux[2:]) & (flux[1:-1] >= floor)) + 1
    if flux[0] >= max(floor, flux[1]):
        indexes = np.r_[0, indexes]
    keep = []
    for i in indexes:
        ambient = flux[max(0, i - 24) : i + 25]
        if flux[i] < 2.5 * np.median(ambient) + 0.0005:
            continue
        if keep and i - keep[-1] < 8:
            if flux[i] > flux[keep[-1]]:
                keep[-1] = i
        else:
            keep.append(i)
    return [(float(min((i + 0.5) * hop / rate, (n - 1) / sr)), float(flux[i] / max_flux)) for i in keep]


def _tempo(peaks):
    """Fit a periodic grid only if many onsets agree and enough expected beats exist."""
    if len(peaks) < 5:
        return None
    # Estimate from an early window, then refine the period over the whole clip.
    first = peaks[0][0]
    window = [(t, s) for t, s in peaks[:512] if t - first <= 45]
    if len(window) < 5 or window[-1][0] - first < 1.25:
        return None
    t = np.array([x for x, _ in window])
    w = np.sqrt([s for _, s in window])
    best = None
    for bpm in np.arange(60.0, 180.01, 0.25):
        period = 60 / bpm
        phase = np.angle(np.sum(w * np.exp(2j * np.pi * t / period))) / (2 * np.pi) * period
        error = np.abs((t - phase + period * 0.5) % period - period * 0.5)
        fit = np.maximum(0, 1 - (error / min(0.075, period * 0.15)) ** 2)
        precision = np.sum(fit * w) / w.sum()
        coverage = min(1.0, fit.sum() / (1 + (t[-1] - t[0]) / period))
        quality = math.sqrt(precision * coverage)
        if best is None or quality > best[0]:
            best = (quality, period, phase)
    quality, period, phase = best
    if quality < 0.66:
        return None
    x = np.array([t for t, _ in peaks])
    for _ in range(2):
        grid = np.rint((x - phase) / period)
        valid = np.abs(x - (phase + grid * period)) <= 0.065
        if valid.sum() < 5:
            return None
        selected = grid[valid]
        if np.ptp(selected) < 3:
            return None
        period, phase = np.polyfit(selected, x[valid], 1)
    if not 59.5 <= 60 / period <= 180.5:
        return None
    residual = np.abs((x - phase + period * 0.5) % period - period * 0.5)
    fits = int((residual <= 0.065).sum())
    quality = min(quality, 2 * fits / (len(x) + 1 + np.ptp(x) / period))
    if quality < 0.63:
        return None
    return float(period), float(phase % period), float(quality)


def _suggest(cuts, moves, sounds, period, phase, source, duration):
    events = []
    audio_times = np.array([t for t, _ in sounds])
    for origin, pairs in [('cut', cuts), ('motion', moves)]:
        for t, strength in pairs:
            pos = np.searchsorted(audio_times, t)
            nearest = min(sounds[max(0, pos - 1) : pos + 1], key=lambda v: abs(v[0] - t), default=None)
            matched = nearest is not None and abs(t - nearest[0]) <= 0.11
            kind = (
                ('impact' if matched else 'swoosh') if origin == 'cut' else ('step' if matched else 'swoosh')
            )
            events.append(
                (2 + (origin == 'cut') + strength + 0.25 * matched, t, kind, origin, strength, matched)
            )
    baseline = np.median([v for _, v in sounds]) if sounds else 0
    for t, strength in sounds:
        if t < 0.025:
            # Decoding an already sounding track can itself create a false attack.
            continue
        distance = abs((t - phase + period * 0.25) % (period * 0.5) - period * 0.25)
        if source == 'audio' and distance < 0.065 and strength < 2.5 * baseline:
            continue
        if strength < max(0.28, min(0.82, 1.5 * baseline) if len(sounds) > 5 else 0.28):
            continue
        events.append((strength, t, 'impact' if strength >= 0.7 else 'step', 'audio', strength, False))
    output = []
    # Rank first, then space suggestions. The per-window quota prevents one
    # highly active scene from taking every slot in a long film.
    slots = {}
    for rank, t, kind, origin, strength, matched in sorted(events, key=lambda v: (-v[0], v[1])):
        slot = int(t / max(duration / 8, 2))
        if slots.get(slot, 0) >= 3 or t >= duration - 0.025:
            continue
        spacing = 1.0 if origin == 'audio' else 0.34
        if any(abs(row['time'] - t) < spacing for row in output):
            continue
        output.append(
            dict(
                time=round(t, 5),
                kind=kind,
                source=origin,
                suggested=True,
                strength=round(float(strength), 3),
                audio_match=bool(matched),
            )
        )
        slots[slot] = slots.get(slot, 0) + 1
        if len(output) >= MAX_CUES:
            break
    return sorted(output, key=lambda row: row['time'])


def analyze(frames, fps, original, sr, duration):
    """Estimate the musical pulse and suggest a sparse list of editable Foley cues."""
    n = _size(sr, duration)
    fps = _num(fps, 1, 60)
    duration = float(duration)
    if (
        not isinstance(frames, np.ndarray)
        or frames.dtype != np.uint8
        or frames.ndim != 3
        or frames.shape[1:] != (54, 96)
        or len(frames) > math.ceil(duration * fps) + 1
    ):
        raise ValueError('请提供按时间顺序解码的 96×54 灰度视频帧')
    cuts, moves = _visual(frames[: math.ceil(duration * fps)], fps)
    sounds = _onsets(original, int(sr), n)
    fit = _tempo(sounds)
    source = 'audio'
    if not fit:
        fit = _tempo(sorted(cuts + moves))
        source = 'visual'
    if not fit:
        source = 'fallback'
        period, phase, confidence = 60 / 96, (cuts or moves or [(0.0, 0.0)])[0][0] % (60 / 96), 0.0
    else:
        period, phase, confidence = fit
    if period - phase < 0.005:
        phase = 0.0
    beats = [round(float(v), 5) for v in np.arange(phase, duration, period) if round(float(v), 5) < duration]
    return dict(
        bpm=round(60 / period, 3),
        beat_source=source,
        beat_confidence=round(confidence, 3),
        beat_offset=round(phase, 5),
        beats=beats,
        cuts=[round(t, 5) for t, _ in cuts],
        motion=[round(t, 5) for t, _ in moves],
        audio_onsets=[round(t, 5) for t, _ in sounds],
        cues=_suggest(cuts, moves, sounds, period, phase, source, duration),
    )


def _band_noise(t, sr, low, high, seed):
    """Deterministic band-shaped noise; no recorded assets are bundled."""
    white = np.random.default_rng(seed).standard_normal(len(t))
    freq = np.fft.rfftfreq(len(t), 1 / sr)
    shape = (1 - np.exp(-((freq / low) ** 2))) * np.exp(-((freq / high) ** 2))
    noise = np.fft.irfft(np.fft.rfft(white) * shape, n=len(t))
    return noise / max(np.std(noise), 0.00001)


def effect(kind, sr):
    """Return one independent mono hit. The requested time is its attack, not a mid-file peak."""
    if kind not in KINDS:
        raise ValueError('未知的拟音类型')
    lengths = dict(door=0.59, swoosh=0.46, impact=0.5, chime=1.38, step=0.33)
    n = _size(sr, lengths[kind])
    t = np.arange(n) / sr
    w = 2 * np.pi * t
    if kind == 'door':
        # A short latch, followed by the heavier panel resonances.
        x = 0.22 * _band_noise(t, sr, 680, 4300, 22) * np.exp(-95 * t)
        x += 0.23 * np.sin(1420 * w) * np.exp(-85 * t)
        tau = np.maximum(0, t - 0.059)
        x += (
            np.minimum(1, tau / 0.001)
            * np.exp(-12 * tau)
            * (
                0.86 * np.sin(2 * np.pi * 91 * tau)
                + 0.52 * np.sin(2 * np.pi * 156 * tau)
                + 0.29 * np.sin(2 * np.pi * 279 * tau)
                + 0.28 * _band_noise(t, sr, 90, 610, 24) * np.exp(-32 * tau)
            )
        )
    elif kind == 'swoosh':
        env = (0.25 + 0.75 * np.minimum(1, t / 0.091)) * np.exp(-np.maximum(t - 0.091, 0) * 12)
        x = env * (
            0.74 * _band_noise(t, sr, 180, 1150, 13)
            + 0.52 * _band_noise(t, sr, 1050, 5600, 32) * np.exp(-(((t - 0.13) / 0.064) ** 2))
        )
    elif kind == 'impact':
        x = np.sin(2 * np.pi * (51 * t + 2.7 * (1 - np.exp(-55 * t)))) * np.exp(-12 * t)
        x += 0.39 * _band_noise(t, sr, 180, 3700, 5) * np.exp(-56 * t)
        x += 0.18 * np.sin(184 * w) * np.exp(-22 * t)
    elif kind == 'step':
        x = 0.63 * np.sin(128 * w) * np.exp(-34 * t) + 0.69 * _band_noise(t, sr, 170, 760, 7) * np.exp(
            -38 * t
        )
        x += 0.31 * _band_noise(t, sr, 920, 4200, 2) * np.exp(-(((t - 0.083) / 0.042) ** 2))
    else:
        x = sum(
            amp * np.sin(880 * ratio * w) * np.exp(-rate * t)
            for ratio, amp, rate in [(1, 1, 3.3), (2.018, 0.36, 4.9), (2.71, 0.21, 6.8), (3.93, 0.12, 9.1)]
        )
    x *= np.minimum(1, t / 0.0015) * np.minimum(1, (n - 1 - np.arange(n)) / (sr * 0.034))
    return (x * (0.78 / max(np.max(np.abs(x)), 0.0001))).astype('float32')


# Bass and four pitches in close position. Common tones carry between chords.
_PROGRESSIONS = {
    'warm': [
        (38, 57, 61, 64, 66),
        (33, 57, 59, 61, 64),
        (35, 54, 57, 61, 62),
        (31, 55, 59, 62, 66),
        (42, 57, 61, 62, 66),
        (40, 55, 59, 62, 66),
        (31, 55, 59, 62, 64),
        (33, 57, 59, 62, 64),
    ],
    'pulse': [(36, 55, 58, 62, 63), (32, 55, 60, 63, 67), (39, 55, 58, 62, 65), (34, 53, 58, 60, 62)],
    'calm': [(41, 57, 60, 64, 67), (36, 55, 60, 62, 64), (38, 53, 57, 60, 64), (34, 53, 57, 62, 65)],
}


def _note(mix, sr, at, length, pitch, gain, pan, voice):
    start = round(at * sr)
    n = min(round(length * sr), len(mix) - start)
    if n <= 1 or start < 0:
        return
    t = np.arange(n, dtype='float64') / sr
    phase = t * (2 * np.pi * 440 * 2 ** ((pitch - 69) / 12))
    if voice == 'pad':
        wave = 0.55 * np.sin(phase) + 0.3 * np.sin(phase * 1.002) + 0.15 * np.sin(2 * phase)
        attack, decay, release = 0.095, 0.48, 0.45
    elif voice == 'bass':
        wave = 0.88 * np.sin(phase) + 0.23 * np.sin(2 * phase) + 0.06 * np.sin(3 * phase)
        attack, decay, release = 0.009, 1.7, 0.105
    elif voice == 'pluck':
        wave = np.sin(phase) + 0.43 * np.sin(2 * phase) + 0.19 * np.sin(3 * phase)
        attack, decay, release = 0.003, 6.0, 0.07
    else:
        colour = 0.48 * np.exp(-5 * t)
        wave = np.sin(phase + colour * np.sin(2 * phase)) + 0.14 * np.sin(phase * 2.001)
        attack, decay, release = 0.006, 2.8, 0.15
    env = np.minimum(1.0, t / attack) * np.exp(-decay * t)
    tail = np.minimum(1.0, (n - 1 - np.arange(n)) / (release * sr))
    note = (wave * env * tail * gain).astype('float32')
    mix[start : start + n, 0] += note * math.sqrt(1 - pan)
    mix[start : start + n, 1] += note * math.sqrt(1 + pan)


def score(analysis, style, sr, duration):
    """Render instrumental accompaniment only, using the grid and visual accents."""
    n = _size(sr, duration)
    if not isinstance(analysis, dict) or not isinstance(style, str) or style not in _PROGRESSIONS:
        raise ValueError('配乐分析或风格无效')
    period = 60 / _num(analysis.get('bpm', 96), 30, 240)
    times = analysis.get('beats', [])
    if not isinstance(times, list) or len(times) > MAX_SECONDS * 5:
        raise ValueError('节拍列表过长或格式无效')
    beats = [_num(t, 0, duration) for t in times]
    if any(b - a < 0.125 for a, b in zip(beats, beats[1:])):
        raise ValueError('节拍顺序或间距无效')
    if not beats:
        beats = np.arange(0, duration, period).tolist()
    accents = set()
    for name in ('cuts', 'motion'):
        hits = analysis.get(name, [])
        if not isinstance(hits, list) or len(hits) > MAX_SECONDS * 60:
            raise ValueError('画面事件列表无效')
        for value in hits:
            t = _num(value, 0, duration)
            i = bisect_left(beats, t)
            idx = min((j for j in (i - 1, i) if 0 <= j < len(beats)), key=lambda j: abs(beats[j] - t))
            if abs(beats[idx] - t) <= period * 0.42:
                accents.add(idx)
    mix = np.zeros((n, 2), dtype='float32')
    harmony = _PROGRESSIONS[style]
    pattern = (1, 2, 3, 2, 1, 3, 2, 0) if style != 'calm' else (3, 2, 1, 2, 3, 1, 0, 1)
    impulse = style == 'pulse'
    sparse = style == 'calm'
    # The first audible beat may be offset. A soft pickup fills longer lead-ins.
    if beats[0] > 0.12:
        for j, p in enumerate(harmony[0][1:]):
            _note(mix, sr, 0.0, beats[0] + 0.32, p, 0.058, (j - 1.5) * 0.3, 'pad')
    for i, t in enumerate(beats):
        bar, pos = divmod(i, 4)
        bass, *chord = harmony[bar % len(harmony)]
        accent = 1.27 if i in accents else 1.0
        if pos == 0:
            for j, p in enumerate(chord):
                _note(mix, sr, t, 4 * period + 0.28, p, 0.063 if impulse else 0.087, (j - 1.5) * 0.35, 'pad')
        if pos in (0, 2) or impulse:
            _note(mix, sr, t, period * (0.85 if impulse else 1.88), bass, 0.174 * accent, 0.0, 'bass')
        if sparse and pos in (1, 3) and i not in accents:
            continue
        pick = pattern[(i + (bar // 2) * 3) % len(pattern)]
        _note(
            mix,
            sr,
            t,
            period * (2.1 if not impulse else 1.2),
            chord[pick] + (12 if sparse else 0),
            (0.104 if sparse else 0.12) * accent,
            0.18 if i % 2 else -0.18,
            'pluck' if impulse else 'keys',
        )
        if impulse and (pos != 3 or i in accents):
            _note(mix, sr, t + period * 0.5, period * 0.78, chord[(pick + 1) % 4] + 12, 0.053, 0.35, 'pluck')
        if i in accents and i:
            _note(mix, sr, t, period * 1.75, chord[-1] + 12, 0.075, -0.32, 'keys')
    # Avoid an allocation as big as the entire stereo output just to meter it.
    fade = min(n // 2, round(sr * 0.24))
    mix[-fade:] *= np.linspace(1, 0, fade, dtype='float32')[:, None]
    peak = max(float(mix.max()), -float(mix.min()))
    if peak:
        mix *= min(1.6, 0.69 / peak)
    return mix
