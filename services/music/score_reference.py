"""Describe the original recording without recognizing voices or copying melodies."""

import numpy as np


def timbre(audio, sr, onsets, duration):
    """Measure active 50 ms windows, preserving out-of-phase stereo energy."""
    size = round(sr * 0.05)
    count = len(audio) // size if audio is not None else 0
    if not count:
        return None
    windows = audio[: count * size].reshape(count, size, -1)
    windows = windows[:: max(1, (count + 239) // 240)]
    taper = np.hanning(size)
    spec = np.abs(np.fft.rfft(windows * taper[None, :, None], axis=1)) ** 2
    power = spec.sum(axis=2)
    bins = np.fft.rfftfreq(size, 1 / sr)
    power[:, bins < 40] = 0
    level = power.sum(axis=1)
    audible = level > max(size**2 * 1e-7, 0.003 * level.max())
    if not audible.any():
        return None
    energy = power[audible].sum(axis=0)
    bass = float(energy[bins < 180].sum() / energy.sum())
    bright = float(energy[bins >= 2200].sum() / energy.sum())
    density = len(onsets) / duration
    if density >= 1.4 and (bass >= 0.30 or bright >= 0.09):
        style, label = 'pulse', '起音密集，低频或高频突出'
    elif density < 0.8 and bright < 0.08:
        style, label = 'calm', '延音为主，音色柔和'
    else:
        style, label = 'warm', '中频旋律或短音为主'
    return dict(
        style=style, label=label, bass=round(bass, 4), bright=round(bright, 4), attacks=round(density, 2)
    )


def reference(original, sr, analysis, duration):
    import p2_foley

    events = sorted([(t, 1.0) for t in analysis['cuts'] + analysis['motion']])
    fit = p2_foley._tempo(events)
    if fit:
        period, phase, _ = fit
    else:
        period = 60 / 96
        phase = events[0][0] % period if events else 0
    return dict(
        timbre=timbre(original, sr, analysis['audio_onsets'], duration),
        visual=dict(
            bpm=round(60 / period, 3),
            beat_offset=round(phase, 5),
            beat_source='visual' if fit else 'fallback',
        ),
    )
