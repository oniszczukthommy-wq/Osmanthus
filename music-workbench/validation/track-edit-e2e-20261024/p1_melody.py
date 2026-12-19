"""Local monophonic humming, deterministic accompaniment and Standard MIDI files.

Pitch estimates are a starting point for editing. They do not separate singing
from backing tracks. All public note times are seconds relative to the selection.
MIDI preserves note events, not pitch bends, lyrics, controller lanes or timbre.
"""
from __future__ import annotations

from collections import defaultdict, deque
import io
import math
import struct

import numpy as np

MAX_SECONDS = 1200
MAX_SAMPLES = 32_000_000
MAX_NOTES = 4096
MAX_MIDI_BYTES = 512 * 1024
_RATE = 16000
_HOP = 160  # 10 ms


def _number(value):
    if isinstance(value, (bool, np.bool_)) or not isinstance(value, (int, float, np.integer, np.floating)):
        raise ValueError('音符参数须为有限数值')
    try:
        out = float(value)
    except OverflowError:
        raise ValueError('音符参数超出范围') from None
    if not math.isfinite(out):
        raise ValueError('音符参数须为有限数值')
    return out


def _integer(value, lo, hi):
    v = _number(value)
    if not v.is_integer() or not lo <= v <= hi:
        raise ValueError(f'请填写 {lo} 至 {hi} 之间的整数')
    return int(v)


def _duration(value):
    value = _number(value)
    if not 0 < value <= MAX_SECONDS:
        raise ValueError('时长须大于零且不超过 20 分钟')
    return value


def _notes(notes):
    if not isinstance(notes, (list, tuple)) or len(notes) > MAX_NOTES:
        raise ValueError(f'音符数量不能超过 {MAX_NOTES}')
    result = []
    for row in notes:
        if not isinstance(row, dict) or not {'start', 'end', 'pitch'}.issubset(row):
            raise ValueError('音符缺少起止时间或音高')
        a, b = _number(row['start']), _number(row['end'])
        if not 0 <= a < b <= MAX_SECONDS:
            raise ValueError('音符时间超出范围或起止倒置')
        result.append(dict(start=a, end=b, pitch=_integer(row['pitch'], 0, 127),
                           velocity=_integer(row.get('velocity', 84), 1, 127)))
    return sorted(result, key=lambda x: (x['start'], x['pitch'], x['end']))


def _audio(samples, sr):
    sr = _integer(sr, 8000, 96000)
    x = np.asarray(samples)
    if (x.dtype.kind not in 'fiu' or x.ndim not in (1, 2)
            or (x.ndim == 2 and x.shape[1] not in (1, 2))
            or len(x) > min(sr * MAX_SECONDS, MAX_SAMPLES)):
        raise ValueError('请提供有效的单声道或双声道录音，并缩短过长的选区')
    if not np.isfinite(x).all():
        raise ValueError('录音含无效采样')
    duration = len(x) / sr
    if duration < .08:
        return np.empty(0), duration
    kind, bits = x.dtype.kind, x.dtype.itemsize * 8
    x = x.astype(np.float64, copy=False)
    if kind in 'iu':
        x = x / (2 ** (bits - 1)) - (1 if kind == 'u' else 0)
    elif np.max(np.abs(x)) > 16.:
        raise ValueError('浮点录音电平超出有效范围')
    if x.ndim == 2:
        mono = np.mean(x, axis=1)
        # With reversed polarity the usual sum can erase a clear vocal.
        # Use the difference only if the sum is over 20 dB below both inputs.
        if x.shape[1] == 2 and mono.var() < .01 * min(x[:, 0].var(), x[:, 1].var()):
            mono = (x[:, 0] - x[:, 1]) * .5
        x = mono
    x = x - np.mean(x)
    if sr != _RATE:
        if sr > _RATE:
            # Low pass before decimation so high harmonics do not alias into F0.
            taps = np.arange(-24, 25)
            kernel = np.hamming(len(taps)) * np.sinc(.90 * _RATE / sr * taps)
            x = np.convolve(x, kernel / kernel.sum(), mode='same')
        x = np.interp(np.arange(round(duration * _RATE)) * (sr / _RATE), np.arange(len(x)), x)
    return x, duration


def _pitch_frames(x):
    """YIN cumulative normalized difference with a fixed aperture, 70–900 Hz."""
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(x, (512, 511)), 1024)[::_HOP]
    center = frames[:, 352:672]
    level = np.sqrt(np.einsum('ij,ij->i', center, center) / center.shape[1])
    gate = max(.00035, .035 * np.percentile(level, 90))
    pitch = np.zeros(len(frames))
    lag = np.arange(1, 232)
    for begin in range(0, len(frames), 128):
        f = frames[begin:begin + 128]
        energy = np.c_[np.zeros(len(f)), np.cumsum(f * f, axis=1)]
        corr = np.fft.irfft(np.fft.rfft(f, n=2048) * np.fft.rfft(f[:, :768], n=2048).conj(), axis=1)
        diff = np.maximum(0., energy[:, 768, None] + energy[:, 768 + lag] - energy[:, lag] - 2 * corr[:, lag])
        norm = diff * lag / np.maximum(1e-10, np.cumsum(diff, axis=1))
        peaks = ((norm[:, 1:-1] < norm[:, :-2]) & (norm[:, 1:-1] <= norm[:, 2:])
                 & (norm[:, 1:-1] < .17))
        peaks[:, :16] = False
        i = np.arange(len(f))
        k = np.argmax(peaks, axis=1) + 1
        a, b, c = (norm[i, k + j] for j in (-1, 0, 1))
        offset = np.clip(.5 * (a - c) / np.maximum(1e-9, a - 2 * b + c), -.5, .5)
        hz = _RATE / (k + 1 + offset)
        good = peaks.any(axis=1) & (level[begin:begin + len(f)] >= gate) & (hz >= 70) & (hz <= 900)
        pitch[begin:begin + len(f)] = np.where(good, 69 + 12 * np.log2(hz / 440), 0.)
    return pitch, level


def _runs(mask):
    edges = np.diff(np.r_[False, mask, False].astype(int))
    return zip(np.where(edges == 1)[0].tolist(), np.where(edges == -1)[0].tolist())


def _phrase(pitch, left, right):
    """Only settled pitches establish a new note. Ignore intermediate slide tones."""
    if right - left < 8:
        return
    y = pitch[left:right]
    smooth = np.median(np.lib.stride_tricks.sliding_window_view(np.pad(y, 2, mode='edge'), 5), axis=1)
    labels = np.rint(smooth).astype(int)
    bounds = np.r_[0, np.flatnonzero(np.diff(labels)) + 1, len(labels)]
    plateaus = []
    for a, b in zip(bounds, bounds[1:]):
        if b - a < 12:
            continue
        # A brief monotonic crossing can stay inside one semitone for
        # several frames. Keep its motion attached to the destination note.
        if b - a < 22 and abs(np.median(smooth[a:a + 3]) - np.median(smooth[b - 3:b])) > .50:
            continue
        n = int(labels[a])
        if plateaus and plateaus[-1][2] == n:
            plateaus[-1] = (plateaus[-1][0], b, n)
        else:
            plateaus.append((a, b, n))
    if not plateaus:
        yield left, right, int(np.rint(np.median(smooth)))
        return
    a = left
    for (_, prev_end, note), (next_start, _, _) in zip(plateaus, plateaus[1:]):
        b = left + int((prev_end + next_start) // 2)
        yield a, b, note
        a = b
    yield a, right, plateaus[-1][2]


def detect(samples, sr):
    """Return an editable monophonic note draft. Silence produces an empty list."""
    x, duration = _audio(samples, sr)
    if not len(x) or np.max(abs(x)) < .0005:
        return []
    pitch, level = _pitch_frames(x)
    # An energy valley permits a second attack of the same note. A legato
    # glissando without a valley is split only at a new stable pitch.
    local = np.lib.stride_tricks.sliding_window_view(np.pad(level, 6, mode='edge'), 13)
    threshold = .3 * np.minimum(local[:, :5].max(axis=1), local[:, -5:].max(axis=1))
    valleys = (level < threshold) & (level == local.min(axis=1))
    for a, b in _runs(pitch == 0):
        if 0 < a < b < len(pitch) and b - a <= 2 and not valleys[a:b].any() and abs(pitch[a - 1] - pitch[b]) < 1:
            pitch[a:b] = (pitch[a - 1] + pitch[b]) / 2
    scale = max(.0001, np.percentile(level, 95))
    result = []
    for a, b in _runs(pitch > 0):
        boundaries = [a, *(np.flatnonzero(valleys[a + 8:max(a + 8, b - 7)]) + a + 8).tolist(), b]
        for first, last in zip(boundaries, boundaries[1:]):
            for left, right, n in _phrase(pitch, first, last):
                velocity = int(np.clip(round(36 + 66 * np.sqrt(np.median(level[left:right]) / scale)), 25, 115))
                result.append(dict(start=left / 100, end=min(duration, right / 100), pitch=n, velocity=velocity))
                if len(result) > MAX_NOTES:
                    raise ValueError('音符过多，请缩短选区或使用清晰的单人干声')
    return result


def arrange(notes, style, duration):
    """Write only accompaniment. The caller retains the exact melody events.

    A fixed pulse is used for the pattern, not claimed as detected tempo. Fit
    diatonic triads to the duration-weighted melody within each bar.
    """
    if style not in ('pop', 'folk', 'waltz'):
        raise ValueError('请选择流行、民谣或圆舞曲伴奏')
    melody = _notes(notes)
    duration = _duration(duration)
    if not melody:
        return []
    profile = np.zeros(12)
    for item in melody:
        profile[item['pitch'] % 12] += max(0., min(duration, item['end']) - item['start'])
    if not profile.any():
        return []
    # Relative minor and major share a diatonic collection. Use the most
    # supported pitch classes plus a small preference for tonic and dominant.
    scale = np.array([0, 2, 4, 5, 7, 9, 11])
    key = max(range(12), key=lambda k: profile[(scale + k) % 12].sum()
              + .16 * profile[k] + .09 * profile[(k + 7) % 12])
    chords = [tuple(int((key + scale[(i + step) % 7]) % 12) for step in (0, 2, 4)) for i in (0, 3, 4, 5, 1, 2)]
    beat, count = {'pop': (.5, 4), 'folk': (.6, 4), 'waltz': (.5, 3)}[style]
    bar = beat * count
    result = []
    previous = None
    def add(a, length, pitch, velocity):
        b = min(duration, a + length)
        if b - a >= .015:
            result.append(dict(start=round(a, 6), end=round(b, 6), pitch=pitch, velocity=velocity))
            if len(result) > MAX_NOTES:
                raise ValueError('伴奏过长，请缩短选区')
    for i in range(math.ceil(duration / bar)):
        a, b = i * bar, min(duration, (i + 1) * bar)
        weights = np.zeros(12)
        for item in melody:
            if item['start'] >= b:
                break
            weights[item['pitch'] % 12] += max(0., min(b, item['end']) - max(a, item['start']))
        if not weights.any():
            continue
        chord = max(chords, key=lambda c: sum(weights[k] for k in c)
                    + .12 * weights[c[0]] + (.025 if c == previous else 0.))
        previous = chord
        root = 36 + chord[0]
        triad = sorted(48 + pc for pc in chord)
        if style == 'pop':
            add(a, .95 * bar, root, 60)
            for j in (0, 2):
                for pitch in triad:
                    add(a + beat * j, beat * 1.7, pitch, 48 if j == 0 else 40)
        elif style == 'folk':
            for j, pitch in enumerate((root, triad[1], triad[2], triad[0], root + 7, triad[1], triad[2], triad[1])):
                add(a + j * beat / 2, beat * .47, pitch, 58 if j % 4 == 0 else 46)
        else:
            add(a, .89 * beat, root, 60)
            for j in (1, 2):
                for pitch in triad:
                    add(a + j * beat, .74 * beat, pitch, 44)
    return sorted(result, key=lambda row: (row['start'], row['pitch']))


def render(notes, sr, duration, instrument):
    """Synthesize a band-limited preview; no external sample bank is needed."""
    voices = {'piano': ((1., .48, .22, .12, .078, .04), .006, 2.2),
              'guitar': ((1., .56, .21, .32, .09, .12), .012, 3.3),
              'bass': ((1., .30, .095, .04), .008, 1.1),
              'lead': ((1., .19, .08, .05), .026, .27)}
    if instrument not in voices:
        raise ValueError('不支持该试听音色')
    sr = _integer(sr, 8000, 96000)
    duration = _duration(duration)
    count = round(sr * duration)
    if count < 1 or count > MAX_SAMPLES:
        raise ValueError('试听过长，请缩短选区或降低采样率')
    events = _notes(notes)
    if sum(max(0., min(duration, n['end']) - n['start']) for n in events) * sr > MAX_SAMPLES * 5:
        raise ValueError('重叠音符过多，请简化乐谱')
    audio = np.zeros(count, dtype=np.float32)
    partials, attack, decay = voices[instrument]
    for note in events:
        a = round(note['start'] * sr)
        b = min(count, round(note['end'] * sr))
        if b <= a:
            continue
        frequency = 440 * 2 ** ((note['pitch'] - 69) / 12)
        for pos in range(a, b, 65536):
            end = min(pos + 65536, b)
            t = np.arange(pos - a, end - a) / sr
            envelope = np.minimum(1., t / attack) * np.clip(((b - a - 1) / sr - t) / .042, 0., 1.)
            y = np.zeros(len(t))
            for harmonic, gain in enumerate(partials, 1):
                if harmonic * frequency >= sr * .49:
                    break
                y += gain * np.exp(-decay * math.sqrt(harmonic) * t) * np.sin(2 * np.pi * frequency * harmonic * t)
            audio[pos:end] += .37 * (note['velocity'] / 100) * envelope * y
    if count:
        audio *= min(1., .94 / max(1e-9, float(np.max(np.abs(audio)))))
    return audio


def _mido():
    try:
        import mido
        return mido
    except ImportError as exc:
        raise ValueError('请安装 MIDI 依赖 mido==1.3.3') from exc


def to_midi(notes):
    """Encode absolute seconds at 0.5 ms resolution, separating any same-pitch overlaps."""
    mido = _mido()
    source = _notes(notes)
    if not source:
        raise ValueError('还没有可导出的音符')
    midi = mido.MidiFile(type=0, ticks_per_beat=1000)
    track = midi.add_track('Melody')
    track.append(mido.MetaMessage('set_tempo', tempo=500000))
    events = []
    available = defaultdict(lambda: [0] * 16)
    for item in source:
        a = round(item['start'] * 2000)
        b = max(a + 1, round(item['end'] * 2000))
        pitch = item['pitch']
        channel = next((i for i, stop in enumerate(available[pitch]) if i != 9 and stop <= a), None)
        if channel is None:
            raise ValueError('同一音高同时重叠超过 15 次')
        available[pitch][channel] = b
        events.extend([(a, 1, channel, pitch, item['velocity']), (b, 0, channel, pitch, 0)])
    last = 0
    for tick, on, channel, pitch, velocity in sorted(events):
        track.append(mido.Message('note_on' if on else 'note_off', time=tick - last,
                                  channel=channel, note=pitch, velocity=velocity))
        last = tick
    stream = io.BytesIO()
    midi.save(file=stream)
    return stream.getvalue()


def _check_track(track):
    # Mido accepts arbitrarily long variable-length integers. Bound all delta
    # and length fields to the SMF limit before passing an uploaded file to it.
    pos = 0
    def variable():
        nonlocal pos
        result = 0
        for _ in range(4):
            if pos >= len(track):
                break
            byte = track[pos]
            pos += 1
            result = result * 128 + (byte & 127)
            if byte < 128:
                return result
        raise ValueError('MIDI 事件长度无效')
    count = 0
    running = None
    while pos < len(track):
        variable()
        if pos >= len(track):
            raise ValueError('MIDI 事件不完整')
        status = track[pos]
        if status >= 128:
            pos += 1
            if status != 255:
                running = status if status < 240 else None
        else:
            status = running
        if status == 255:
            pos += 1
            length = variable()
        elif status in (240, 247):
            length = variable()
        elif status is not None and 128 <= status < 240:
            length = 1 if status >> 4 in (12, 13) else 2
        else:
            raise ValueError('不支持的 MIDI 事件')
        pos += length
        count += 1
        if pos > len(track):
            raise ValueError('MIDI 事件超出音轨范围')
    return count


def _check_chunks(data):
    if not isinstance(data, (bytes, bytearray)) or not 22 <= len(data) <= MAX_MIDI_BYTES:
        raise ValueError('请导入不超过 512 KB 的标准 MIDI 文件')
    magic, size, kind, tracks, division = struct.unpack('>4sIHHH', data[:14])
    if (magic != b'MThd' or size != 6 or kind not in (0, 1) or not 1 <= tracks <= 64
            or (kind == 0 and tracks != 1) or not 1 <= division < 32768):
        raise ValueError('仅支持标准 MIDI 0/1 型文件和以节拍计时的音轨')
    position = 14
    count = 0
    for _ in range(tracks):
        if data[position:position + 4] != b'MTrk':
            raise ValueError('MIDI 音轨不完整')
        length = int.from_bytes(data[position + 4:position + 8], 'big')
        position += 8 + length
        if length < 4 or position > len(data):
            raise ValueError('MIDI 音轨长度无效')
        count += _check_track(memoryview(data)[position - length:position])
        if count > 40000:
            raise ValueError('MIDI 事件过多')
    if position != len(data):
        raise ValueError('MIDI 文件包含额外数据')


def from_midi(data):
    """Merge format 0/1 with tempo changes. Omit percussion and non-note messages."""
    _check_chunks(data)
    mido = _mido()
    try:
        midi = mido.MidiFile(file=io.BytesIO(data))
        notes, held, seconds, started = [], defaultdict(deque), 0., 0
        for message in midi:
            seconds += message.time
            if not 0 <= seconds <= MAX_SECONDS + 1e-6:
                raise ValueError('MIDI 时长超出限制')
            if message.type == 'set_tempo' and message.tempo <= 0:
                raise ValueError('MIDI 速度无效')
            if message.type not in ('note_on', 'note_off') or message.channel == 9:
                continue
            key = (message.channel, message.note)
            if message.type == 'note_on' and message.velocity:
                started += 1
                if started > MAX_NOTES:
                    raise ValueError('音符过多')
                held[key].append((seconds, message.velocity))
            elif held[key]:
                start, velocity = held[key].popleft()
                end = min(MAX_SECONDS, seconds)
                if round(end, 6) > round(start, 6):
                    notes.append(dict(start=round(start, 6), end=round(end, 6),
                                      pitch=message.note, velocity=velocity))
        if any(held.values()):
            raise ValueError('存在未结束音符')
    except (EOFError, OSError, IndexError, KeyError, OverflowError, ValueError, TypeError, struct.error) as exc:
        raise ValueError('MIDI 文件损坏、时长超出 20 分钟或音符过多') from exc
    if not notes:
        raise ValueError('未找到可导入的旋律音符，请检查是否仅含打击乐')
    return _notes(notes)
