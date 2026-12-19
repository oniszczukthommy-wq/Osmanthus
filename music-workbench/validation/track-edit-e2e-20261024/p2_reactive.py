"""Offline stem analysis and per-frame controls shared by preview and export.

Audio starts at the beginning of the requested selection. Missing inputs return
empty curves. No separation, inference, media I/O or model downloads here.
The motion and light limits constrain only these effects, not the source footage.
"""
from functools import lru_cache
import math
import numpy as np
from PIL import Image

METHOD = 'stem-envelope-v2'
_MAX_SECONDS = 1200
_TRACKS = ('mix', 'drums', 'vocals')


def _number(value, lo, hi, label):
    if (isinstance(value, (bool, np.bool_)) or
            not isinstance(value, (int, float, np.floating, np.integer))
            or not lo <= value <= hi):
        raise ValueError(f'{label}应在 {lo} 至 {hi} 之间')
    return float(value)


def _settings(duration, fps):
    duration = _number(duration, .001, _MAX_SECONDS, '视频时长')
    fps = _number(fps, 1, 120, '帧率')
    return duration, fps, math.ceil(duration * fps)


def _channels(samples, limit):
    if samples is None:
        return None
    x = np.asarray(samples)
    if x.ndim == 2 and x.shape[0] in (1, 2) and x.shape[1] > 2:
        x = x.T
    if (x.ndim not in (1, 2) or (x.ndim == 2 and x.shape[1] not in (1, 2))
            or x.dtype.kind not in 'fiu'):
        raise ValueError('分轨应为单声道或双声道音频')
    if not len(x):
        return None
    x = x[:limit]
    kind = x.dtype.kind
    if kind in 'iu':
        x = x.astype(np.float32) / (2 ** (8 * x.itemsize - 1)) - (1 if kind == 'u' else 0)
    if not np.isfinite(x).all() or x.max() > 32 or x.min() < -32:
        raise ValueError('分轨含无效采样，请检查原文件')
    return x.astype(np.float32, copy=False)


def _features(x, sr, name):
    # Combine channel power, never raw waveforms. Wide stereo can have equal
    # and opposite samples even though both speakers carry a strong signal.
    if x.ndim == 2:
        times, left = _features(x[:, 0], sr, name)
        if x.shape[1] == 1 or np.array_equal(x[:, 0], x[:, 1]):
            return times, left
        _, right = _features(x[:, 1], sr, name)
        return times, np.hypot(left, right) / math.sqrt(2)
    # Center every analysis window on the source time. Use the actual hop in
    # seconds, including at 22.05 kHz, so long clips never drift against video.
    hop = max(1, round(sr * .01))
    width = 2 * round(sr * (.02 if name == 'mix' else .032))
    frames = np.lib.stride_tricks.sliding_window_view(
        np.pad(x, (width // 2, width // 2 - 1)), width)[::hop]
    times = np.arange(len(frames)) * (hop / sr)
    if name == 'mix':
        return times, [np.sqrt(np.einsum('ij,ij->i', frames, frames) / width)]
    bands = [(34, 135), (135, 650), (650, 7600)] if name == 'drums' else [(135, 3800)]
    nfft = 1 << (width - 1).bit_length()
    window = np.hanning(width)
    hz = np.fft.rfftfreq(nfft, 1 / sr)
    ranges = [slice(*np.searchsorted(hz, [a, b])) for a, b in bands]
    norm = 2. / (nfft * np.dot(window, window))
    levels = np.empty((len(bands), len(frames)))
    for pos in range(0, len(frames), 128):
        power = np.abs(np.fft.rfft(frames[pos:pos + 128] * window, n=nfft, axis=1)) ** 2
        for j, region in enumerate(ranges):
            levels[j, pos:pos + len(power)] = np.sqrt(power[:, region].sum(axis=1) * norm)
    return times, levels


def _drums(times, levels, frames, fps):
    low, mid, high = levels
    attack = np.maximum(0., low - np.pad(low, (3, 0))[:len(low)])
    floor = max(.003, .20 * np.percentile(attack, 99.6))
    local = np.lib.stride_tricks.sliding_window_view(np.pad(attack, 3), 7).max(axis=1)
    events = []
    for i in np.flatnonzero((attack >= local) & (attack > floor)):
        # Broadband snare/hats must not become a kick simply because they
        # contain a little bass. A low floor tom can still look like a kick.
        after = slice(i, i + 5)
        sub = low[after] ** 2
        share = sub.sum() / max(1e-10, float((sub + mid[after] ** 2 + high[after] ** 2).sum()))
        if share < .44:
            continue
        # Compensate the 10 ms peak delay of the 30 ms energy difference.
        at = max(0., float(times[i]) - .010)
        event = (at, float(attack[i]))
        if events and at - events[-1][0] < .11:
            if event[1] > events[-1][1]:
                events[-1] = event
        else:
            events.append(event)
    scale = max(.001, np.percentile([e[1] for e in events], 90)) if events else 1.
    pulse = np.zeros(len(frames))
    for at, strength in events:
        a = max(0, math.floor((at - .16) * fps))
        b = min(len(pulse), math.ceil((at + .39) * fps))
        dt = frames[a:b] - at
        # Slight anticipation and a slower return, no single-frame jumps.
        curve = np.exp(-.5 * (dt / np.where(dt < 0, .054, .118)) ** 2)
        pulse[a:b] = np.maximum(pulse[a:b], min(1., .42 + .58 * strength / scale) * curve)
    return pulse, [round(e[0], 4) for e in events]


def _smooth(values, sigma):
    # An explicit pad before valid convolution keeps very short clips exact.
    radius = max(1, math.ceil(3 * sigma))
    kernel = np.exp(-.5 * (np.arange(-radius, radius + 1) / sigma) ** 2)
    return np.convolve(np.pad(values, radius, mode='edge'), kernel / kernel.sum(), mode='valid')


def analyze(mix, drums, vocals, sr, duration, fps=30):
    """Return JSON-safe activity curves at t = frame / fps. Absent tracks stay absent."""
    sr = _number(sr, 8000, 96000, '采样率')
    if not sr.is_integer():
        raise ValueError('采样率应为整数')
    duration, fps, count = _settings(duration, fps)
    frames = np.arange(count) / fps
    result = dict(duration=duration, fps=fps, frame_count=count, kick_times=[], available=[],
                  method=METHOD)
    for name, samples in zip(_TRACKS, (mix, drums, vocals)):
        x = _channels(samples, math.ceil(duration * sr))
        if x is None:
            result[name] = []
            continue
        result['available'].append(name)
        if np.max(np.abs(x)) < .0003:
            result[name] = [0.] * count
            continue
        times, levels = _features(x, sr, name)
        if name == 'drums':
            values, result['kick_times'] = _drums(times, levels, frames, fps)
        else:
            level = levels[0]
            ref = max(float(np.percentile(level, 95)), float(level.max()) * .23)
            floor = max(.001, ref * .12)
            envelope = np.clip((level - floor) / max(.001, ref - floor), 0., 1.) ** .68
            smoothed = _smooth(envelope, 6 if name == 'vocals' else 3.5)
            values = np.interp(frames, times, smoothed, right=smoothed[-1])
            values[frames >= len(x) / sr] = 0.
        result[name] = np.clip(values, 0., 1.).round(5).tolist()
    return result


def _limited(values, step):
    # Two-sided slew limiting spreads an isolated peak over adjacent frames
    # while preserving its timestamp. The signal is computed once, offline.
    out = values.copy()
    for i in range(1, len(out)):
        out[i] = max(out[i], out[i - 1] - step)
    for i in range(len(out) - 2, -1, -1):
        out[i] = max(out[i], out[i + 1] - step)
    return out


def controls(analysis, mode, zoom, light, reduced=False):
    """Select independent motion and brightness drivers. No implicit mix fallback."""
    if not isinstance(analysis, dict) or mode not in ('off', 'mix', 'stems'):
        raise ValueError('请选择关闭、混音或分轨模式')
    if not isinstance(reduced, bool):
        raise ValueError('低动效设置应为布尔值')
    _, fps, count = _settings(analysis.get('duration'), analysis.get('fps'))
    zoom = _number(zoom, 0, 1, '缩放强度')
    light = _number(light, 0, 1, '亮度强度')

    def track(name):
        values = analysis.get(name, [])
        if not isinstance(values, list):
            raise ValueError('分轨曲线格式无效')
        if not values:
            return np.zeros(count)
        if len(values) != count:
            raise ValueError('分轨曲线与视频时长不一致')
        values = np.asarray(values, dtype=float)
        if values.ndim != 1 or not np.isfinite(values).all() or values.min() < 0 or values.max() > 1:
            raise ValueError('分轨曲线超出有效范围')
        return values

    output = {'zoom': [1.] * count, 'brightness': [1.] * count}
    if mode == 'off':
        return output
    if zoom and not reduced:
        motion = track('mix' if mode == 'mix' else 'drums')
        output['zoom'] = (1 + _limited(motion * .06 * zoom, .18 / fps)).round(6).tolist()
    if light:
        voice = track('mix' if mode == 'mix' else 'vocals')
        # Low-motion mode completely disables zoom and limits lighting to 1.2%.
        gain = (.012 if reduced else .12) * light
        light_curve = _smooth(voice, max(.6, fps * .065))
        output['brightness'] = (1 + _limited(light_curve * gain, (.05 if reduced else .18) / fps)).round(6).tolist()
    return output


@lru_cache(maxsize=256)
def _lut(scale):
    return [min(255, round(i * scale)) for i in range(256)] * 3


def process_frame(image, zoom, brightness):
    """Center-crop like CSS scale (overflow hidden), then multiply encoded RGB."""
    if not isinstance(image, Image.Image) or image.mode != 'RGB':
        raise ValueError('请提供 RGB 视频帧')
    zoom = _number(zoom, 1., 1.06, '缩放倍率')
    brightness = _number(brightness, 1., 1.12, '亮度倍率')
    if zoom > 1.:
        w, h = image.size
        x, y = .5 * w * (1 - 1 / zoom), .5 * h * (1 - 1 / zoom)
        image = image.resize((w, h), Image.Resampling.BILINEAR, box=(x, y, w - x, h - y))
    if brightness > 1.:
        image = image.point(_lut(brightness))
    return image
