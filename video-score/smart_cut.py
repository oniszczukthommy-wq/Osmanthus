"""Offline music fitting for short video. Keep the source, render a new version."""
from math import ceil
from uuid import uuid4

import mixing
from mixing import RATE

# Keep a little extra source for the real ending when a long import is trimmed.
MAX_SOURCE = 180
HOP = RATE // 100
FADE = int(.08 * RATE)


def options(meta, params):
    duration = params.get("duration", meta["duration"])
    if (type(duration) not in (float, int) or duration not in (15, 30, 60, meta["duration"])
            or duration > meta["duration"]):
        raise ValueError("请选不超过原片的目标时长。")
    marks = params.get("marks", [])
    if not isinstance(marks, list) or len(marks) > 8 or any(
            type(t) not in (float, int) or not .6 <= t <= duration - .6 for t in marks):
        raise ValueError("最多设置 8 个卡点，每个点距片头、片尾至少 0.6 秒。")
    marks = sorted(round(t, 3) for t in marks)
    if any(b - a < .8999 for a, b in zip(marks, marks[1:])):
        raise ValueError("相邻卡点请至少间隔 0.9 秒。")
    return duration, marks


def _levels(audio):
    """Stereo RMS at 10 ms resolution, including anti-phase stereo sources."""
    import numpy as np
    windows = audio[:len(audio)//HOP*HOP].reshape(-1, HOP * 2)
    return np.sqrt(np.mean(windows**2, axis=1))


def _accents(audio):
    """Onset strength, insensitive to constant pitched notes and channel polarity."""
    import numpy as np
    frames = audio[:len(audio)//HOP*HOP].reshape(-1, HOP, 2)
    # A short Hann spectrum plus positive energy change, 100 frames per second.
    spec = np.abs(np.fft.rfft(frames[:, ::4] * np.hanning(HOP//4)[None,:,None], axis=1))
    spec[:, :4] *= 1.6
    flux = np.maximum(0, np.diff(spec, axis=0)).sum(axis=(1, 2))
    flux = np.r_[0, flux]
    energy = spec.sum(axis=(1, 2))
    floor = max(.005, np.median(energy) * .09, np.percentile(flux, 70) * 1.5, flux.max() * .06)
    peaks = (flux > floor) & (flux >= np.roll(flux, 1)) & (flux > np.roll(flux, -1))
    return np.where(peaks, flux, 0)


def _bar(peaks):
    """Estimate a four-beat editing grid only when onsets recur consistently."""
    import numpy as np
    if np.count_nonzero(peaks) < 4:
        return 0
    x = np.convolve(peaks, [.25, .75, 1, .75, .25], "same")
    lags = range(32, 86)
    score = [float(x[:-d] @ x[d:]) for d in lags]
    best = int(np.argmax(score))
    return lags[best] * 4 * HOP if score[best] > .2 * float(x @ x) else 0


def _join(out, src, levels, a, b, left, right):
    """Switch from src[t+a] to src[t+b] at a quiet overlap between two attacks."""
    import numpy as np
    starts = np.arange(left, max(left + 1, right - FADE + 1), HOP)
    energy = np.r_[0, np.cumsum(levels, dtype=float)]
    def cost(offset):
        index = np.clip((starts + offset)//HOP, 0, len(levels) - FADE//HOP)
        return energy[index + FADE//HOP] - energy[index]
    i = int(starts[np.argmin(cost(a) + cost(b))])
    ramp = np.linspace(0, 1, FADE, dtype=np.float32)[:, None]
    out[i:i+FADE] = src[i+a:i+a+FADE] * (1-ramp) + src[i+b:i+b+FADE] * ramp
    return i


def _fit(src, wanted, bar):
    """Repeat whole bars or drop an interior passage while keeping the ending."""
    import numpy as np
    n = len(src)
    if abs(wanted - n) <= RATE//10:
        return np.pad(src[:wanted], ((0, max(0,wanted-n)), (0,0)))
    if n < wanted:
        # Repeat the central phrase. Reuse the same seam on every pass.
        step = bar if bar and bar < n - RATE//3 else n - RATE//3
        repeat = min((n - RATE//3) // step, ceil((wanted-n)/step)) * step
        pass_count = ceil((wanted-n)/repeat)
        head = src.copy()
        seam = _join(head, src, _levels(src), 0, -repeat, repeat + FADE, n - FADE)
        loop = np.concatenate((head[seam:seam+FADE], src[seam+FADE-repeat:seam]))
        src = np.concatenate([src[:seam]] + [loop] * pass_count + [src[seam:]])
        return src[-wanted:].copy()
    skip = n - wanted
    if bar:
        # Absorb the fractional bar at the start, never truncate the cadence.
        src = src[skip % bar:]
        skip -= skip % bar
    out = src[:wanted].copy()
    if skip:
        i = _join(out, src, _levels(src), 0, skip, wanted*2//5, wanted*3//4)
        out[i+FADE:] = src[i+FADE+skip:]
    return out


def _align(audio, marks):
    """Keep the attacks intact. Only splice between independent anchor windows."""
    import numpy as np
    peaks, levels = _accents(audio), _levels(audio)
    anchors = [(0, 0)]
    aligned, missed = [], []
    found = np.flatnonzero(peaks)
    for mark in marks:
        candidates = found[np.abs(found/100 - mark) <= .32]
        if not len(candidates):
            missed.append(mark)
            continue
        strength = peaks[candidates] / (1 + 6 * np.abs(candidates/100 - mark))
        attack = int(candidates[np.argmax(strength)]) * HOP
        frame = round(mark * RATE)
        offset = attack - frame if abs(attack-frame) > HOP else 0
        anchors.append((frame, offset))
        aligned.append(mark)
    anchors.append((len(audio), 0))
    out = audio.copy()
    cursor = 0
    for (lo, a), (hi, b) in zip(anchors, anchors[1:]):
        if a == b:
            continue
        # At the edges keep both source windows in range even for +/-320 ms shifts.
        left = max(lo + RATE//8, -a, -b)
        right = min(hi - RATE//8, len(audio)-a, len(audio)-b)
        i = _join(out, audio, levels, a, b, left, right)
        out[cursor:i] = audio[cursor+a:i+a]
        cursor = i + FADE
    return out, aligned, missed


def render(ffmpeg, folder, track, duration, marks):
    import numpy as np
    extended = track.with_name("source-" + track.name)
    signal = mixing.read(ffmpeg, extended if extended.is_file() else track, MAX_SOURCE)
    if len(signal) < RATE*2:
        raise ValueError("请换一段至少两秒的配乐。")
    levels = _levels(signal)
    active = np.flatnonzero(levels > max(.0002, float(levels.max())*.006))
    if not len(active) or active[-1]-active[0] < 150:
        raise ValueError("没有足够的有效音乐，请选择至少两秒的有声配乐。")
    if len(levels)-active[-1] > 25:
        signal = signal[:(active[-1]+12)*HOP]
    wanted = round(duration*RATE)
    bar = _bar(_accents(signal))
    shape = "匹配原长" if abs(len(signal)-wanted)<=RATE//10 else "循环补足" if len(signal)<wanted else "保留尾段"
    output = _fit(signal, wanted, bar)
    output, aligned, missed = _align(output, marks)
    output[:HOP*3] *= np.linspace(0, 1, HOP*3)[:, None]
    output[-HOP*38:] *= np.linspace(1, 0, HOP*38)[:, None]
    name = "track-" + uuid4().hex + ".m4a"
    mixing.save(ffmpeg, folder/name, output)
    bpm = round(240*RATE/bar) if bar else None
    note = (f"约 {bpm} BPM · 按四拍估算乐句" if bpm else "节拍不明显，按音量找接缝") + f" · {shape}，结尾淡出。"
    if marks:
        note += f" 已匹配 {len(aligned)}/{len(marks)} 个卡点。"
    if missed:
        note += " " + "、".join(f"{t:g}" for t in missed) + " 秒附近无明显重音，保留原节奏。"
    return dict(id=folder.name, audio=f"/media/{folder.name}/{name}",
                providerLabel=f"智能卡点 · {duration:g} 秒", note=note,
                smart=dict(marks=marks, aligned=aligned, missed=missed, bpm=bpm))
