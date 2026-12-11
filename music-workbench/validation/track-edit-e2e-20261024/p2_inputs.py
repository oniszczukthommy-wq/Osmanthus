"""Read a bounded excerpt from a local file, a frozen Refine version or an audible project mix.

Music always contains the full mix. Drums and vocals are optional control signals,
not extra layers to sum into it. No source separation or network access is used.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
import subprocess

import numpy as np
import soundfile as sf

from runtime_support import media_binary

SR = 48000
TOLERANCE = round(0.05 * SR)
MAX_SAMPLE = 8 * SR
MIN_SAMPLE = round(0.02 * SR)
MAX_ALLOC = str(128 * 1024 * 1024)
# Restrict both protocols and demuxers. A locally stored m3u8 can contain URLs.
COMPRESSED = ['-protocol_whitelist', 'file', '-format_whitelist', 'mp3,aac,mov,mp4,m4a,3gp,3g2,mj2']


def _window(start, duration):
    if (
        any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in (start, duration))
        or not 0 <= start <= 86400
        or not 0 < duration <= 60
        or round(duration * SR) < 1
    ):
        raise ValueError('请检查音频起点及视频时长，视频最长 60 秒')
    return round(start * SR), round(duration * SR)


def _run(command, data=None):
    try:
        return subprocess.run(
            command,
            input=data,
            stdin=subprocess.DEVNULL if data is None else None,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=45,
        ).stdout
    except FileNotFoundError as exc:
        raise ValueError('本机未找到 FFmpeg 或 ffprobe') from exc
    except subprocess.TimeoutExpired as exc:
        raise ValueError('音频解码超时，请缩短或转换音频') from exc
    except (OSError, subprocess.CalledProcessError) as exc:
        raise ValueError('音频无法完整解码，请检查格式和内容') from exc


def _checked(samples, n, short):
    if not len(samples) or not np.isfinite(samples).all():
        raise ValueError('音频为空或包含无效采样')
    if short:
        if not MIN_SAMPLE <= len(samples) <= MAX_SAMPLE:
            raise ValueError('请使用 0.02 至 8 秒的音效')
    elif len(samples) + TOLERANCE < n:
        raise ValueError('从所选起点开始的音频短于视频，请提前起点或更换音频')
    if samples.shape[1] == 1:
        samples = np.repeat(samples, 2, axis=1)
    if not short and len(samples) < n:
        samples = np.pad(samples, ((0, n - len(samples)), (0, 0)))
    return np.array(samples, dtype='float32', order='C', copy=True)


def _ffmpeg(args, channels, start, n, data=None):
    # Trim on the output sample grid, after resampling. Packet-level seeking
    # alone can be off by a complete AAC frame, particularly with VBR files.
    trim = f'aresample={SR},atrim=start_sample={start}:end_sample={start + n},asetpts=PTS-STARTPTS'
    raw = _run(
        [
            media_binary('ffmpeg'),
            '-nostdin',
            '-v',
            'error',
            '-xerror',
            '-max_alloc',
            MAX_ALLOC,
            *args,
            '-map',
            '0:a:0',
            '-vn',
            '-sn',
            '-dn',
            '-af',
            trim,
            '-ac',
            str(channels),
            '-ar',
            str(SR),
            '-c:a',
            'pcm_f32le',
            '-f',
            'f32le',
            'pipe:1',
        ],
        data,
    )
    return np.frombuffer(raw, dtype='<f4').reshape(-1, channels)


def _excerpt(audio, rate, start, n, short=False):
    if not isinstance(rate, (int, np.integer)) or not 8000 <= rate <= 192000:
        raise ValueError('音频采样率不支持')
    rate = int(rate)
    # Use whole-second pre-roll so all tracks share the exact resampling phase.
    first_second = max(0, start // SR - 1)
    left = first_second * rate
    right = math.ceil((start + n) * rate / SR) + rate // 10
    if isinstance(audio, sf.SoundFile):
        if audio.channels not in (1, 2) or left >= len(audio):
            raise ValueError('音频声道或起点无效')
        audio.seek(left)
        part = audio.read(right - left, dtype='float32', always_2d=True)
    else:
        if not isinstance(audio, np.ndarray) or audio.ndim not in (1, 2):
            raise ValueError('工程音频格式无效')
        part = audio[left:right]
        if part.ndim == 1:
            part = part[:, None]
    if part.shape[1] not in (1, 2) or not len(part) or not np.isfinite(part).all():
        raise ValueError('音频采样无效或起点超出范围')
    offset = start - first_second * SR
    if rate == SR:
        out = part[offset : offset + n]
    else:
        channels = part.shape[1]
        args = [
            '-protocol_whitelist',
            'pipe',
            '-f',
            'f32le',
            '-ar',
            str(rate),
            '-ac',
            str(channels),
            '-i',
            'pipe:0',
        ]
        out = _ffmpeg(args, channels, offset, n, np.asarray(part, dtype='<f4').tobytes())
    return _checked(out, n, short)


def _compressed(path, start, n, short):
    raw = _run(
        [
            media_binary('ffprobe'),
            '-v',
            'error',
            '-max_alloc',
            MAX_ALLOC,
            *COMPRESSED,
            '-show_entries',
            'format=format_name,duration:stream=codec_type,codec_name,channels,sample_rate,duration:stream_disposition=attached_pic',
            '-of',
            'json',
            path,
        ]
    )
    try:
        info = json.loads(raw)
        streams = [s for s in info['streams'] if not s.get('disposition', {}).get('attached_pic')]
        (track,) = streams
        channels = int(track['channels'])
        rate = int(track['sample_rate'])
        codec = track['codec_name']
        container = info['format']['format_name'].split(',')[0]
        seconds = float(track.get('duration') or info['format']['duration'])
        if (
            track['codec_type'] != 'audio'
            or codec not in ('mp3', 'aac', 'alac')
            or channels not in (1, 2)
            or not 8000 <= rate <= 192000
            or not math.isfinite(seconds)
            or seconds <= 0
        ):
            raise ValueError
    except (ValueError, TypeError, KeyError, OverflowError) as exc:
        raise ValueError('请选择有效的单声道或双声道 MP3、AAC 或 M4A 音频') from exc
    # AAC in an M4A may decode one padded final packet. Its edit-list duration
    # describes the audible program. Raw ADTS and VBR MP3 estimates are not exact.
    if container == 'mov':
        n_read = min(n, max(0, round(seconds * SR) - start))
        if not n_read:
            raise ValueError('音频起点超出范围')
    else:
        n_read = n
    audio = _ffmpeg([*COMPRESSED, '-i', path], channels, start, n_read)
    return _checked(audio, n, short)


def decode(path, start, duration, short=False):
    """Return a float32 stereo 48 kHz excerpt. A one-shot keeps its own full length."""
    start, n = _window(start, duration)
    if type(short) is not bool:
        raise ValueError('音效类型无效')
    if short:
        start, n = 0, MAX_SAMPLE + 1
    try:
        path = Path(path)
        if path.is_symlink() or not path.is_file():
            raise ValueError('未找到本地音频文件')
        path = path.resolve()
        with path.open('rb') as f:
            header = f.read(32)
        if (header[:4] in (b'RIFF', b'RF64') and header[8:12] == b'WAVE') or header[:4] == b'fLaC':
            with sf.SoundFile(path) as src:
                if src.format not in ('WAV', 'WAVEX', 'RF64', 'FLAC'):
                    raise ValueError('音频容器无效')
                return _excerpt(src, src.samplerate, start, n, short)
        if (
            header[4:8] == b'ftyp'
            or header.startswith(b'ID3')
            or len(header) >= 2
            and header[0] == 255
            and header[1] & 224 == 224
        ):
            return _compressed(path, start, n, short)
    except (TypeError, OSError, RuntimeError) as exc:
        raise ValueError('本地音频无法读取') from exc
    raise ValueError('仅支持本地 WAV、FLAC、MP3、AAC 或 M4A 音频')


def _stems(snapshot, start, n):
    tracks = snapshot.state['tracks']
    solo = any(t.get('solo') and not t.get('removed') for t in tracks.values())
    result = {}
    for name in ('drums', 'vocals'):
        track = tracks.get(name)
        if not track or track.get('removed') or track.get('muted') or (solo and not track.get('solo')):
            continue
        block = _excerpt(snapshot.render_track(name), snapshot.sr, start, n)
        block *= 10 ** (track['gain_db'] / 20)
        block *= snapshot.meta['master_gain']
        if not np.isfinite(block).all():
            raise ValueError('分轨音量无效')
        if np.any(block):
            result[name] = block
    return result


def acquire(store, source, key, start, duration):
    """Read the selected version, never a different edition's stems."""
    offset, n = _window(start, duration)
    if source == 'refine':
        state = store.read(key)
        tracks = {'music': decode(store.audio(state), start, duration)}
        if state.get('origin') and state.get('fingerprint') and state.get('active') == 'original':
            try:
                meta = store.resolve_song(state['origin'])
            except (ValueError, KeyError, RuntimeError, OSError):
                meta = {}
            snap = meta.get('snapshot')
            if (
                snap is not None
                and meta.get('fingerprint') == state['fingerprint']
                and snap.fingerprint() == state['fingerprint']
            ):
                # The project fingerprint does not include master_gain. Check
                # the actual frozen mix too before attaching control signals.
                if np.array_equal(tracks['music'], _excerpt(snap.mix(), snap.sr, offset, n)):
                    tracks.update(_stems(snap, offset, n))
        return state['title'], tracks
    if source != 'project':
        raise ValueError('请选择精修版本或原生工程')
    meta = store.resolve_song(key)
    snap = meta.get('snapshot')
    if snap is not None:
        if meta.get('fingerprint') and snap.fingerprint() != meta['fingerprint']:
            raise ValueError('原生工程的混音已改变，请重新载入')
        tracks = {'music': _excerpt(snap.mix(), snap.sr, offset, n)}
        tracks.update(_stems(snap, offset, n))
    elif meta.get('audio_file'):
        tracks = {'music': decode(meta['audio_file'], start, duration)}
    else:
        raise ValueError('歌曲没有可用的本地音频')
    return meta['title'], tracks
