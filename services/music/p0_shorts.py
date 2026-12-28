"""Local music highlights and vertical edits. No provider or network calls.

Paths are selected by the caller from trusted project files. Times in both
sections and lyric rows are absolute seconds in the *original* song. We never
invent lyric positions from plain text or alter the source song.
"""

from __future__ import annotations

from bisect import bisect_right
from collections import Counter
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import math
import os
import re
import subprocess
import uuid

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

from runtime_support import media_binary

_RATE = 8000
_HZ = 100  # 10 ms per energy sample
_MAX_SECONDS = 1800
_LOCAL = [
    '-protocol_whitelist',
    'file,pipe',
    '-format_whitelist',
    'wav,mp3,flac,mov,mp4,m4a,3gp,3g2,mj2,ogg,aac,matroska,webm,avi,aiff,asf,amr,mpegts,mpeg,opus,caf',
]
_STILLS = {'.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tiff', '.tif'}
_FFMPEG = [str(media_binary('ffmpeg')), '-nostdin', '-hide_banner', '-loglevel', 'error']


def _number(value):
    try:
        if not isinstance(value, bool) and math.isfinite(float(value)):
            return float(value)
    except (TypeError, ValueError, OverflowError):
        pass
    raise ValueError('时间和速度须为有限数字')


def _local(path):
    path = Path(path).expanduser().resolve()
    if not path.is_file():
        raise ValueError('本地音频或画面文件不存在')
    return path


def _audio(path):
    """Decode once at speech-band resolution and bound memory even on malformed files."""
    cmd = (
        _FFMPEG
        + _LOCAL
        + [
            '-i',
            str(path),
            '-map',
            '0:a:0',
            '-vn',
            '-t',
            str(_MAX_SECONDS + 1),
            '-ac',
            '1',
            '-ar',
            str(_RATE),
            '-f',
            'f32le',
            'pipe:1',
        ]
    )
    try:
        raw = subprocess.run(cmd, capture_output=True, check=True, timeout=100).stdout
    except (subprocess.SubprocessError, OSError) as exc:
        raise ValueError('无法解码原曲，请检查本地音频和 FFmpeg 安装') from exc
    signal = np.frombuffer(raw, dtype='<f4')
    seconds = len(signal) / _RATE
    if seconds < 0.1 or seconds > _MAX_SECONDS or not np.isfinite(signal).all():
        raise ValueError('仅支持 0.1 秒至 30 分钟的有效音频')
    step = _RATE // _HZ
    blocks = signal[: len(signal) // step * step].reshape(-1, step)
    power = np.mean(blocks * blocks, axis=1)
    # A second band keeps hi-hats and plosives visible under a sustained bass note.
    high = np.mean(np.diff(blocks, axis=1) ** 2, axis=1)
    onset = sum(np.maximum(0, np.diff(np.log(band + 1e-7), prepend=0)) for band in (power, high))
    return seconds, np.sqrt(power), onset


def _tempo(onset, manual):
    """Estimate a constant grid, never claim a detected downbeat or time signature."""
    if manual is not None:
        bpm = _number(manual)
        if not 30 <= bpm <= 300:
            raise ValueError('手动速度须在 30 至 300 BPM 之间')
    # Emphasize transient peaks over the local noise floor.
    peaks = np.maximum(0, onset - np.percentile(onset, 75))
    peaks = np.convolve(peaks, [0.2, 0.6, 1.0, 0.6, 0.2], mode='same')
    strength = float(peaks @ peaks)
    source = 'manual' if manual is not None else 'estimated'
    if manual is None:
        if len(peaks) < 200 or strength < 1e-8:
            return 120.0, 0.0, 'fallback'
        # FFT autocorrelation avoids quadratic work for full albums and long takes.
        fft = np.fft.rfft(peaks, n=1 << (2 * len(peaks) - 1).bit_length())
        corr = np.fft.irfft(fft * fft.conj())[: min(802, len(peaks))] / strength
        # Several multiples of a fractional lag disambiguate fast eighth notes
        # from a half-time estimate caused by rounding one beat to 10 ms.
        lags = np.linspace(60 * _HZ / 180, _HZ, 4001)
        indices = np.arange(len(corr))
        support = sum(np.interp(lags * n, indices, corr, right=0) / math.sqrt(n) for n in range(1, 9))
        weighted = support * (1 - 0.10 * np.abs(np.log2(lags / 50)))
        lag = lags[np.argmax(weighted)]
        if np.interp(lag, indices, corr) < 0.14:
            return 120.0, 0.0, 'fallback'
        bpm = round(float(60 * _HZ / lag), 2)
    period = 60 * _HZ / bpm
    # Fold all onsets onto one beat, so a silent intro does not move later cuts.
    phase = np.rint(np.arange(len(peaks)) % period).astype(int) % round(period)
    offset = int(np.argmax(np.bincount(phase, weights=peaks))) / _HZ
    return bpm, offset, source


def _timed(lyrics, total):
    """Accept both the alignment job's rows and sections.py output."""
    rows = lyrics.get('lines') if isinstance(lyrics, dict) else lyrics
    groups = lyrics.get('sections') if isinstance(lyrics, dict) else None
    lines, labels = [], []
    for items, section_only in ((rows, False), (groups, True)):
        if not isinstance(items, (list, tuple)):
            continue
        for row in items:
            if not isinstance(row, dict):
                continue
            start = row.get('start', row.get('start_seconds'))
            end = row.get('end', row.get('end_seconds'))
            if start is None or end is None:
                continue
            left, right = max(0.0, _number(start)), min(total, _number(end))
            if right <= left:
                continue
            label = (
                row.get('tag')
                or row.get('section')
                or row.get('section_id')
                or row.get('section_label')
                or ''
            )
            if label:
                labels.append((left, str(label).strip(' []').lower(), section_only))
            text = ' '.join(str(row.get('text') or '').split())
            if len(text) > 500:
                raise ValueError('单行歌词过长，请先拆分同步行')
            if text and not section_only:
                lines.append((left, right, text))
    starts = {}
    last = None
    for left, label, explicit in sorted(labels):
        if explicit or label != last:
            starts[left] = bool(
                re.fullmatch(r'(?:副歌|chorus|hook)(?:[ _-]*[\d一二三四五六七八九十]+)?', label)
            )
        last = label
    return sorted(lines), starts


def _highlights(total, length, energy, lines, sections):
    """Score relative loudness, repeated lyrics and section starts, then de-duplicate."""
    limit = max(0.0, total - length)
    candidates = {0.0, limit, *np.arange(0.0, limit, max(0.5, length / 6)).tolist()}
    candidates.update(min(limit, row[0]) for row in lines)
    anchors = {}
    for left, chorus in sections.items():
        t = min(limit, left)
        anchors[t] = chorus or anchors.get(t, False)
    candidates.update(anchors)
    counts = Counter(text for _, _, text in lines)
    strength = np.minimum(1.0, energy / max(0.0001, float(np.percentile(energy, 95))))
    phrases = np.zeros_like(energy)
    for a, b, text in lines:
        phrases[round(a * _HZ) : round(b * _HZ)] = 1.0 if counts[text] > 1 else 0.44

    def prefix(array):
        return np.r_[0.0, np.cumsum(array, dtype=float)]

    volume, words = prefix(strength), prefix(phrases)
    ranked = []
    for start in sorted(candidates):
        a, b = round(start * _HZ), min(len(energy), round((start + length) * _HZ))
        power = (volume[b] - volume[a]) / max(1, b - a)
        density = (words[b] - words[a]) / max(1, b - a)
        chorus = anchors.get(start, False)
        points = 52 * chorus + 8 * (start in anchors) + 28 * power + 12 * density
        reasons = ['已标记副歌'] if chorus else (['段落起点'] if start in anchors else [])
        if power >= 0.55:
            reasons.append('响度突出')
        if density >= 0.45:
            reasons.append('重复歌词集中')
        elif density >= 0.2:
            reasons.append('演唱密集')
        ranked.append(
            dict(
                start=round(start, 3),
                end=round(min(total, start + length), 3),
                score=round(float(points), 1),
                reason=' · '.join(reasons) or '按原曲时长选取',
            )
        )
    chosen = []
    for candidate in sorted(ranked, key=lambda row: -row['score']):
        if all(abs(row['start'] - candidate['start']) >= length * 0.65 for row in chosen):
            chosen.append(candidate)
            if len(chosen) == 3:
                break
    return chosen


def _analysis(path, lyrics, duration, bpm):
    length = _number(duration)
    if length < 0.001:
        raise ValueError('推荐片段时长须至少为一毫秒')
    total, energy, onset = _audio(path)
    speed, phase, source = _tempo(onset, bpm)
    lines, sections = _timed(lyrics, total)
    summary = dict(
        duration=total,
        bpm=speed,
        beat_offset=phase,
        bpm_source=source,
        beats=np.arange(phase, total, 60 / speed).round(3).tolist(),
        highlights=_highlights(total, min(length, total), energy, lines, sections),
    )
    return summary, lines, energy


def analyze_song(audio_path, lyrics=None, *, duration=30, bpm=None):
    """Return a constant-tempo estimate and up to three distinct highlight candidates."""
    return _analysis(_local(audio_path), lyrics, duration, bpm)[0]


def _cuts(start, end, bpm, offset, step, fps):
    """Keep the chosen endpoints, snap internal cuts to the original beat grid."""
    period = 60 / bpm
    first = round((start - offset) / period)
    stop = math.ceil((end - offset) / period)
    frames = math.ceil((end - start) * fps - 1e-7)
    interior = [round((offset + beat * period - start) * fps) for beat in range(first + step, stop, step)]
    return [0, *(f for f in interior if 0 < f < frames - max(1, fps // 8)), frames]


def pin_frames(pin, count, duration, fps=24):
    """Translate one short-relative interval to the same half-open frames for both edits."""
    if pin is None:
        return None
    if not isinstance(pin, dict) or set(pin) != {'index', 'start', 'end'}:
        raise ValueError('固定镜头缺少素材或起止时间')
    index = pin['index']
    if type(index) is not int or not 0 <= index < count:
        raise ValueError('请先勾选需要固定的素材')
    if any(isinstance(pin[k], bool) or not isinstance(pin[k], (int, float)) for k in ('start', 'end')):
        raise ValueError('请填写固定镜头的起止秒数')
    a, b = _number(pin['start']), _number(pin['end'])
    if not 0 <= a < b <= duration + 1e-7:
        raise ValueError('固定镜头须在短片范围内，请从短片开头的 0 秒算起')
    left = round(a * fps)
    right = math.ceil(duration * fps - 1e-7) if abs(b - duration) < 1e-7 else round(b * fps)
    if right <= left:
        raise ValueError('固定镜头不足一帧，请延长时间')
    return index, left, right


def _shot_plan(cuts, count, pin):
    """Rotate in selection order, reserving a pinned asset for one uninterrupted shot."""
    order = list(range(count))
    if pin:
        fixed, left, right = pin
        cuts = sorted({c for c in cuts if not left < c < right} | {left, right})
        if count > 1:
            order.remove(fixed)
    sources = []
    cursor = 0
    for start in cuts[:-1]:
        if pin and start == left:
            # The same source frame and still-image pan in both variants.
            sources.append((fixed, 0))
        else:
            sources.append((order[cursor % len(order)], cursor))
            cursor += 1
    return cuts, sources


def _source_info(path):
    if path.suffix.lower() in _STILLS:
        try:
            with Image.open(path) as image:
                image.verify()
        except (ValueError, OSError, Image.DecompressionBombError) as exc:
            raise ValueError('无法读取所选图片') from exc
        return 0.0
    try:
        data = subprocess.run(
            [
                str(media_binary('ffprobe')),
                '-v',
                'error',
                *_LOCAL,
                '-select_streams',
                'v:0',
                '-show_entries',
                'stream=width,height,duration:format=duration',
                '-of',
                'json',
                str(path),
            ],
            capture_output=True,
            check=True,
            timeout=15,
        )
        info = json.loads(data.stdout)
        stream = info['streams'][0]
        seconds = _number(stream.get('duration') or info['format']['duration'])
        if seconds > 0 and stream['width'] * stream['height'] <= 4096 * 4096:
            return seconds
    except (OSError, KeyError, IndexError, ValueError, subprocess.SubprocessError):
        pass
    raise ValueError('所选视频无法解码，或画面超过 4096 × 4096 像素')


def _video(path, seconds, index, frames, w, h, fps):
    """Seek each shot separately. Loop short clips to fill the assigned beats."""
    seek = (index * 0.61803398875 % 1) * max(0.0, seconds - frames / fps - 0.05)
    vf = f'fps={fps},scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1'
    command = _FFMPEG + [
        *_LOCAL,
        '-ss',
        str(seek),
        '-stream_loop',
        '-1',
        '-i',
        str(path),
        '-an',
        '-vf',
        vf,
        '-frames:v',
        str(frames),
        '-pix_fmt',
        'rgb24',
        '-f',
        'rawvideo',
        'pipe:1',
    ]
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
        try:
            for _ in range(frames):
                pixels = proc.stdout.read(w * h * 3)
                if len(pixels) != w * h * 3:
                    raise ValueError('视频镜头读取中断，请检查素材格式')
                yield Image.frombytes('RGB', (w, h), pixels)
        finally:
            if proc.poll() is None:
                proc.kill()


def _still(path, index, frames, w, h):
    with Image.open(path) as image:
        photo = ImageOps.fit(
            ImageOps.exif_transpose(image).convert('RGB'),
            (round(w * 1.15), round(h * 1.15)),
            method=Image.Resampling.LANCZOS,
        )
    for frame in range(frames):
        t = frame / max(frames - 1, 1)
        if index % 2:
            t = 1 - t
        x, y = round(t * (photo.width - w)), round((1 - t) * (photo.height - h))
        yield photo.crop((x, y, x + w, y + h))


def _font_path(chinese):
    windows = Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts'
    paths = [
        (os.environ.get('OSMANTHUS_LYRIC_FONT'), 0),
        ('/System/Library/Fonts/STHeiti Medium.ttc', 1),
        ('/System/Library/Fonts/Hiragino Sans GB.ttc', 0),
        (windows / 'msyhbd.ttc', 0),
        (windows / 'simhei.ttf', 0),
        ('/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', 2),
        ('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', 2),
        ('/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', 0),
    ]
    for path, index in paths:
        if path and Path(path).is_file():
            return str(path), index
    if chinese:
        raise ValueError('未找到中文字体，请安装思源黑体或设置 OSMANTHUS_LYRIC_FONT')
    return None, 0


def _caption(text, width, font_file, index):
    """Rasterize once per line. Wrap by measured glyph widths, including CJK."""
    for size in range(max(10, round(width * 0.068)), 6, -1):
        font = ImageFont.truetype(font_file, size, index=index) if font_file else ImageFont.load_default(size)
        rows, row = [], ''
        for char in text:
            if row and font.getlength(row + char) > width * 0.83:
                rows.append(row.strip())
                row = ''
            row += char
        rows.append(row.strip())
        if len(rows) <= 4:
            break
    if len(rows) > 5:
        raise ValueError('单行歌词过长，请先将歌词拆成较短的同步行')
    line_height = round(size * 1.38)
    layer = Image.new('RGBA', (width, line_height * len(rows) + 12))
    draw = ImageDraw.Draw(layer)
    for i, row in enumerate(rows):
        xy = (width // 2, 6 + round((i + 0.5) * line_height))
        draw.text(
            xy,
            row,
            font=font,
            fill=(255, 251, 237, 255),
            anchor='mm',
            stroke_width=max(1, width // 480),
            stroke_fill=(15, 16, 23, 138),
        )
    return layer


def _art(w, h, variant):
    """A twilight gradient with fine grain, rendered once per edit."""
    palettes = {
        'fast': ((17, 20, 36), (234, 101, 55), (231, 174, 90)),
        'slow': ((7, 26, 31), (20, 127, 126), (171, 218, 183)),
        'lyrics': ((24, 19, 37), (166, 70, 83), (242, 174, 106)),
    }
    base, glow, accent = palettes[variant]
    y, x = np.ogrid[:h, :w]
    distance = (x / w - 0.50) ** 2 + ((y / h - 0.345) * h / w) ** 2
    light = np.exp(-distance * 6.7)[:, :, None]
    noise = np.random.default_rng(47).normal(0.0, 1.7, (h, w, 1))
    field = np.array(base) + (np.array(glow) - np.array(base)) * light + noise
    return Image.fromarray(np.clip(field, 0, 255).astype(np.uint8)), accent


def _orbit(image, t, pulse, accent, fast):
    # A moving stack of luminous rings. The amplitude comes from the actual mix.
    w, h = image.size
    cx, cy = w * 0.5, h * 0.345
    draw = ImageDraw.Draw(image, 'RGBA')
    angle = t * (0.9 if fast else 0.42)
    for i in range(27):
        phase = i * math.pi / 26
        radius = w * (0.213 + 0.047 * pulse + 0.01 * math.sin(phase + angle))
        dx, dy = w * 0.066 * math.sin(phase * 2 + angle), w * 0.043 * math.cos(phase * 2 - angle)
        rx = radius * (0.63 + 0.34 * math.cos(phase + angle))
        ry = radius * (0.79 + 0.2 * math.sin(phase - angle))
        draw.ellipse(
            (cx + dx - rx, cy + dy - ry, cx + dx + rx, cy + dy + ry),
            outline=(*accent, 113 + round(69 * math.sin(phase))),
            width=max(1, w // 460),
        )


def _frames(variant, clips, cuts, start, energy, lines, w, h, fps, sources):
    use_clips = bool(clips) and variant != 'lyrics'
    fast = variant == 'fast'
    if not use_clips:
        base, accent = _art(w, h, variant)
    mid = 0.685 if use_clips else 0.63
    shade = Image.new('RGB', (w, h), (7, 9, 14))
    gradient = (165 * np.exp(-(((np.arange(h) / h - mid) / 0.18) ** 2))).astype('uint8')
    mask = Image.fromarray(gradient[:, None]).resize((w, h))
    font, font_index = _font_path(any(not text.isascii() for _, _, text in lines))
    positions = [left for left, _, _ in lines]
    loud = max(float(np.percentile(energy, 95)), 1e-5)

    @lru_cache(maxsize=8)
    def caption(text):
        return _caption(text, w, font, font_index)

    for shot, (left, right) in enumerate(zip(cuts, cuts[1:])):
        count = right - left
        if use_clips:
            asset, index = sources[shot]
            path, seconds = clips[asset]
            source = (
                _video(path, seconds, index, count, w, h, fps)
                if seconds
                else _still(path, index, count, w, h)
            )
        else:
            source = (base.copy() for _ in range(count))
        try:
            for n, image in enumerate(source, left):
                sec = start + n / fps
                sample = int(sec * _HZ)
                if not use_clips:
                    peak = energy[max(0, sample - 8) : sample + 2]
                    pulse = min(1.0, float(peak.mean()) / loud) if len(peak) else 0.0
                    _orbit(image, n / fps, pulse, accent, fast)
                row = bisect_right(positions, sec) - 1
                if row >= 0 and sec < lines[row][1]:
                    first, last, text = lines[row]
                    layer = caption(text)
                    if use_clips:
                        image.paste(shade, mask=mask)
                    # A brief rise on the measured onset, no invented word timings.
                    shift = round(h * 0.018 * max(0.0, 1 - (sec - first) * 5) ** 2)
                    image.paste(layer, (0, round(mid * h - layer.height / 2) + shift), layer)
                if not use_clips:
                    # Progress through the song's actual waveform, including silence.
                    draw = ImageDraw.Draw(image)
                    for j in range(63):
                        point = max(0.0, (start + cuts[-1] / fps * j / 63) * _HZ)
                        k = min(len(energy) - 1, int(point))
                        amp = min(1.0, float(energy[k]) / loud)
                        size = max(1, round(h * (0.002 + 0.017 * amp)))
                        x, y = round(w * (0.15 + 0.7 * j / 62)), round(h * 0.799)
                        draw.line(
                            (x, y - size, x, y + size),
                            fill=accent if j / 63 <= n / cuts[-1] else (99, 99, 108),
                            width=max(1, w // 250),
                        )
                yield image
        finally:
            source.close()


def _mux(path, output, start, duration, frames, w, h, fps, on_frame):
    cmd = _FFMPEG + [
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        f'{w}x{h}',
        '-r',
        str(fps),
        '-i',
        'pipe:0',
        '-ss',
        str(start),
        *_LOCAL,
        '-i',
        str(path),
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-t',
        str(duration),
        '-map_metadata',
        '-1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'veryfast',
        '-crf',
        '19',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        str(output),
    ]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
        try:
            for i, frame in enumerate(frames):
                proc.stdin.write(frame.tobytes())
                if i % fps == 0:
                    on_frame(i)
            proc.stdin.close()
            if proc.wait(timeout=60):
                raise RuntimeError('短片合成失败，请检查本地 FFmpeg 和可用磁盘空间')
        except BrokenPipeError as exc:
            raise RuntimeError('FFmpeg 编码中断，请检查 H.264、AAC 支持和可用磁盘空间') from exc
        finally:
            frames.close()
            if proc.poll() is None:
                proc.kill()


def render_shorts(
    audio_path,
    start,
    end,
    lyrics,
    media_paths,
    output_dir,
    *,
    bpm=None,
    pin=None,
    variants=('fast', 'slow'),
    progress=None,
    width=720,
    height=1280,
    fps=24,
):
    """Generate MP4s as one batch. On failure, expose no incomplete files.

    fast/slow switch visuals every two/four beats. With no visual assets they
    produce independent music visualizers. lyrics always renders timed lyrics
    on a motion background. progress(fraction, message) may raise to cancel.
    """
    variants = [variants] if isinstance(variants, str) else list(variants)
    if (
        not variants
        or any(v not in ('fast', 'slow', 'lyrics') for v in variants)
        or len(set(variants)) != len(variants)
    ):
        raise ValueError('请选择不重复的短片版本')
    if any(type(n) is not int for n in (width, height, fps)) or not (
        90 <= width <= 2160 and 160 <= height <= 3840 and width % 2 == height % 2 == 0 and 1 <= fps <= 60
    ):
        raise ValueError('视频画幅须为偶数，帧率为 1 至 60')
    path = _local(audio_path)
    start, end = _number(start), _number(end)
    if not 0 <= start < end or end - start < 1 / fps - 1e-7:
        raise ValueError('片段起止时间无效')
    notify = progress or (lambda fraction, message: None)
    notify(0.0, '正在分析原曲和拍点')
    summary, lines, energy = _analysis(path, lyrics, end - start, bpm)
    if end > summary['duration'] + 0.1 or start + 1 / fps > summary['duration'] + 1e-7:
        raise ValueError('片段超出原曲时长')
    end = min(end, summary['duration'])
    lines = [row for row in lines if row[0] < end and row[1] > start]
    if 'lyrics' in variants and not lines:
        raise ValueError('请先完成歌词同步或选择有歌词的片段')
    media = [_local(p) for p in (media_paths or [])] if variants != ['lyrics'] else []
    fixed = pin_frames(pin, len(media), end - start, fps)
    clips = [(file, _source_info(file)) for file in media]
    folder = Path(output_dir).resolve()
    folder.mkdir(exist_ok=True, parents=True)
    published = []
    result = []
    token = uuid.uuid4().hex[:12]
    with TemporaryDirectory(dir=folder, prefix='.render-') as temp:
        for i, variant in enumerate(variants):
            has_clips = bool(clips) and variant != 'lyrics'
            cuts = _cuts(
                start, end, summary['bpm'], summary['beat_offset'], 2 if variant == 'fast' else 4, fps
            )
            sources = []
            if has_clips:
                cuts, sources = _shot_plan(cuts, len(clips), fixed)
            name = f'{variant}-{token}.mp4'
            frames = _frames(variant, clips, cuts, start, energy, lines, width, height, fps, sources)

            def report(frame):
                notify(
                    0.03 + 0.95 * (i + frame / cuts[-1]) / len(variants),
                    f'正在合成第 {i + 1} / {len(variants)} 版',
                )

            _mux(path, Path(temp) / name, start, end - start, frames, width, height, fps, report)
            result.append(
                dict(
                    variant=variant,
                    filename=name,
                    path=str(folder / name),
                    duration=end - start,
                    bpm=summary['bpm'],
                    bpm_source=summary['bpm_source'],
                    cut_count=len(cuts) - 2 if has_clips else 0,
                    mode='montage' if has_clips else ('lyrics' if lines else 'visualizer'),
                    lyric_count=len(lines),
                )
            )
        try:
            for item in result:
                target = Path(item['path'])
                (Path(temp) / item['filename']).replace(target)
                published.append(target)
            notify(1.0, '短片已导出')
        except BaseException:
            for target in published:
                target.unlink(missing_ok=True)
            raise
    return result
