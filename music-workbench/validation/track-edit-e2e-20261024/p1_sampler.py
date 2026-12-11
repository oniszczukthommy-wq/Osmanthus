"""A local, deterministic single-sample instrument for a sustained vowel.

The caller resolves and rechecks the singer's authorization. No sample is
retained between calls. The selected waveform does not depend on the score.
This is pitched sample playback, without phonemes, training or a voice model.
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import soundfile as sf

import p1_melody as melody

_RATE = 16000
_WINDOW = 32  # 320 ms of periodic sound
_UNSTABLE = '未找到稳定元音，请在安静处用一个音高持续唱“啊”或“呜”约 1 秒，避免伴奏、滑音和强颤音。'


def _read_voice(voice_path):
    path = Path(voice_path)
    if path.is_symlink() or not path.is_file():
        raise ValueError('已绑定的人声素材无法读取，请重新检查歌手授权。')
    try:
        with sf.SoundFile(path) as src:
            sr = src.samplerate
            if (src.format not in ('WAV', 'WAVEX') or src.channels not in (1, 2)
                    or not 8000 <= sr <= 96000 or len(src) > sr * 120):
                raise ValueError('请使用 120 秒以内的单声道或双声道 WAV 人声。')
            if len(src) < sr * .36:
                raise ValueError(_UNSTABLE)
            data = src.read(dtype='float32')
    except (RuntimeError, OSError) as exc:
        raise ValueError('人声参考无法解码，请重新导入清晰的元音录音。') from exc
    if not np.isfinite(data).all():
        raise ValueError('人声参考含有无效采样。')
    if np.mean(np.abs(data) >= .999) > .012:
        raise ValueError('人声参考削波失真，请降低录音电平后重新录制。')
    return melody._audio(data, sr)[0]


def _stable_window(x):
    # Pick the most stable voiced window. Very quiet passages, wild pitch
    # movement, rests and percussive transients cannot be sustained cleanly.
    pitch, level = melody._pitch_frames(x)
    if len(pitch) < _WINDOW + 4:
        raise ValueError(_UNSTABLE)
    def windows(v):
        return np.lib.stride_tricks.sliding_window_view(v[2:-2], _WINDOW)[::2]
    p = windows(pitch)
    rms = windows(level)
    low, center, high = np.percentile(p, [5, 50, 95], axis=1)
    quiet, typical, loud = np.percentile(rms, [10, 50, 90], axis=1)
    slope = high - low
    variation = loud / np.maximum(quiet, .00001)
    eligible = ((p.min(axis=1) > 0) & (center >= 39) & (center <= 77)
                & (slope < .90) & (variation < 2.25)
                & (quiet >= max(.0015, np.percentile(level, 90) * .16)))
    if not eligible.any():
        raise ValueError(_UNSTABLE)
    penalty = slope + .33 * np.log(np.maximum(variation, 1)) - .025 * np.log(np.maximum(typical, 1e-5))
    best = int(np.argmin(np.where(eligible, penalty, np.inf)))
    start = (2 + 2 * best) * melody._HOP
    return x[start:start + _WINDOW * melody._HOP], float(center[best])


def _loop(x, base_pitch):
    """Match cycle phase at a 32 ms crossfade, then wrap without a discontinuity."""
    period = _RATE / (440 * 2 ** ((base_pitch - 69) / 12))
    fade = round(_RATE * .032)
    # Try multiple loop lengths near a whole number of cycles. Choose by
    # normalized waveform error rather than only relying on a rounded F0.
    cycles = int(.255 * _RATE / period)
    length = round(cycles * period)
    radius = int(2.5 * period)
    offsets = np.arange(length - radius, min(length + radius, len(x) - fade) + 1)
    windows = np.lib.stride_tricks.sliding_window_view(x, fade)[offsets]
    target = x[:fade]
    score = np.sum((windows - target) ** 2, axis=1) / (
        np.sum(windows ** 2, axis=1) + float(target @ target) + 1e-12)
    best = int(np.argmin(score))
    if score[best] > .50:
        raise ValueError(_UNSTABLE)
    length = int(offsets[best])
    result = x[:length].copy()
    weight = .5 - .5 * np.cos(np.linspace(0, np.pi, fade))
    result[:fade] = (1 - weight) * x[length:length + fade] + weight * target
    result -= result.mean()
    result *= .67 / max(1e-8, float(abs(result).max()))
    # Match the integer count of waveform cycles in the loop; a fractional
    # sample-rate error otherwise accumulates over long sustained notes.
    source_hz = round(length / period) * _RATE / length
    return result, source_hz


def _note_name(midi):
    return ('C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B')[midi % 12] + str(midi // 12 - 1)


def render_sample(voice_path, notes, sr, duration):
    """Return exactly round(sr * duration) mono float32 samples. Never retune the score."""
    sr = melody._integer(sr, 8000, 96000)
    duration = melody._duration(duration)
    count = round(duration * sr)
    if not 0 < count <= melody.MAX_SAMPLES:
        raise ValueError('采样试听过长，请缩短选区或降低采样率。')
    events = [n for n in melody._notes(notes) if n['start'] < duration]
    if sum(min(n['end'], duration) - n['start'] for n in events) * sr > melody.MAX_SAMPLES * 5:
        raise ValueError('重叠音符过多，请简化乐谱。')
    if not events:
        raise ValueError('所选时间内没有可演奏的音符。')
    sample, pitch = _stable_window(_read_voice(voice_path))
    wave, base_hz = _loop(sample, pitch)
    center = round(69 + 12 * math.log2(base_hz / 440))
    low, high = center - 12, center + 12
    if not all(low <= n['pitch'] <= high for n in events):
        raise ValueError(f'当前元音采样适合 {_note_name(low)} 至 {_note_name(high)}。'
                         '请调整超出音域的音符，或改用更接近旋律音高的录音。')
    result = np.zeros(count, dtype=np.float32)
    cache = {}
    for note in events:
        a, b = round(note['start'] * sr), min(count, round(note['end'] * sr))
        if b - a < 3:
            continue
        midi = note['pitch']
        ratio = (440 * 2 ** ((midi - 69) / 12)) / base_hz
        if midi not in cache:
            # Band-limit in the loop's periodic domain before speeding up.
            spectrum = np.fft.rfft(wave)
            spectrum[np.fft.rfftfreq(len(wave), 1 / _RATE) * ratio >= .47 * sr] = 0
            base = np.fft.irfft(spectrum, n=len(wave))
            cache[midi] = np.r_[base, base[0]]
        source = cache[midi]
        per_frame = ratio * _RATE / sr
        attack = min(.012 * sr, (b - a - 1) / 3)
        release = min(.044 * sr, (b - a - 1) / 3)
        for pos in range(a, b, 65536):
            stop = min(b, pos + 65536)
            frame = np.arange(pos - a, stop - a)
            where = (frame * per_frame) % len(wave)
            idx = where.astype(int)
            mix = where - idx
            audio = source[idx] * (1 - mix) + source[idx + 1] * mix
            gate = np.minimum(1., np.minimum(frame / attack, (b - a - 1 - frame) / release))
            envelope = .5 - .5 * np.cos(np.pi * gate)
            result[pos:stop] += audio * envelope * (note['velocity'] / 127.)
    peak = float(np.max(abs(result)))
    if peak > .94:
        result *= .94 / peak
    return result
