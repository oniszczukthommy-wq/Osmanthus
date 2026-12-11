"""Non-destructive replacement takes. One request ID names one immutable candidate.

The caller resolves source/backing paths and a per-song storage directory. Only
the selected frames are mixed. Mureka receives a copy of the whole song only
after explicit confirmation. Recovery can query an existing job, never POST it.
"""

from __future__ import annotations

from contextlib import contextmanager
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request
import uuid

import numpy as np
import soundfile as sf

from paid_usage import PaidUsage, PaidUsageError, setting
from project import save_json
from runtime_support import file_lock, media_binary

MAX_BYTES = 30 * 1024 * 1024
REGION_LIMIT = 'MUREKA_REGION_EDIT_LIMIT'
PUBLIC = (
    'id',
    'provider',
    'region',
    'watermarked',
    'provider_original',
    'provider_duration',
    'status',
    'start',
    'end',
    'lyrics',
    'created_at',
    'error',
    'source_sha256',
    'take_sha256',
    'duration',
    'mix_mode',
    'fade_ms',
    'choice',
    'parent_id',
    'warning',
)
UNKNOWN = '提交结果未确认，请先在 Mureka 核对记录。不会自动重复提交。'


def _sha(path):
    with open(path, 'rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def _folder(directory, identifier):
    if not isinstance(identifier, str) or not re.fullmatch(
        r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}', identifier
    ):
        raise ValueError('候选编号无效')
    root = Path(directory)
    folder = root / identifier
    if root.parent.is_symlink() or root.is_symlink() or folder.is_symlink():
        raise ValueError('候选目录无效')
    return folder


@contextmanager
def _locked(folder):
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    guard = folder / 'take.lock'
    if guard.is_symlink():
        raise ValueError('候选文件无效')
    with guard.open('ab') as stream:
        file_lock.flock(stream, file_lock.LOCK_EX)
        try:
            yield
        finally:
            file_lock.flock(stream, file_lock.LOCK_UN)


def _read(folder):
    path = folder / 'state.json'
    if path.is_symlink():
        raise ValueError('候选记录无效')
    try:
        state = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        raise ValueError('候选记录不存在或损坏，请保留原文件核查') from None
    if (
        not isinstance(state, dict)
        or state.get('id') != folder.name
        or state.get('status') not in ('pending', 'ready', 'error', 'unknown', 'review')
        or state.get('provider') not in ('local', 'mureka')
        or not isinstance(state.get('created_at'), (int, float))
    ):
        raise ValueError('候选记录与目录不符')
    if state['provider'] == 'mureka':
        # Jobs created before separate endpoints were introduced always used .ai.
        state.setdefault('region', 'international')
        if not isinstance(state['region'], str) or state['region'] not in _REGIONS:
            raise ValueError('原任务的 Mureka 区域无效，请核对本地记录')
    return state


def _public(state):
    return {key: state[key] for key in PUBLIC if key in state}


def _store(folder, state, **changes):
    state.update(changes)
    save_json(folder / 'state.json', state)
    return _public(state)


def _existing(folder, state):
    if not (folder / 'state.json').exists():
        return None
    previous = _read(folder)
    keys = ('source_sha256', 'start', 'end', 'lyrics', 'provider', 'clip_sha256', 'backing_sha256')
    if any(previous.get(k) != state.get(k) for k in keys):
        raise ValueError('该请求编号已用于其他内容，请重新创建候选')
    return _public(previous)


def list_takes(directory):
    result = []
    for path in Path(directory).glob('*/state.json'):
        try:
            folder = _folder(directory, path.parent.name)
            state = _read(folder)
            if state.get('status') == 'ready' and (
                (folder / 'take.wav').is_symlink() or not (folder / 'take.wav').is_file()
            ):
                state.update(status='error', error='候选音频缺失，请核对本机文件')
            result.append(_public(state))
        except (ValueError, OSError):
            # Leave broken records intact. They must never trigger resubmission.
            continue
    return sorted(result, key=lambda item: item.get('created_at', 0), reverse=True)


def take_path(directory, request_id):
    folder = _folder(directory, request_id)
    state = _read(folder)
    audio = folder / 'take.wav'
    if (
        state.get('status') != 'ready'
        or audio.is_symlink()
        or not audio.is_file()
        or _sha(audio) != state.get('take_sha256')
    ):
        raise ValueError('候选尚未完成或音频已改变，请重新核对')
    return audio


def provider_original_path(directory, request_id):
    """Resolve only a verified, complete provider result which requires manual review."""
    folder = _folder(directory, request_id)
    state = _read(folder)
    kind = state.get('original_format')
    if (
        state.get('provider') != 'mureka'
        or state.get('status') != 'review'
        or state.get('provider_original') is not True
        or kind not in ('mp3', 'wav')
    ):
        raise ValueError('该候选没有待核对的服务商原件')
    path = folder / ('provider-original.' + kind)
    if path.is_symlink() or not path.is_file() or _sha(path) != state.get('original_sha256'):
        raise ValueError('服务商原件缺失或已变化，请核对本地文件')
    return path


def _info(path):
    try:
        info = sf.info(str(path))
    except (sf.LibsndfileError, OSError):
        raise ValueError('无法读取原曲，请使用本机可解码的 WAV 或 MP3 音频') from None
    if not (
        1 <= info.channels <= 2
        and 8000 <= info.samplerate <= 96000
        and 0 < info.frames <= 1200 * info.samplerate
    ):
        raise ValueError('原曲需为不超过 20 分钟、采样率 8 至 96 kHz 的单声道或立体声音频')
    return info


def _new(source, start, end, lyrics, request_id, provider):
    if not isinstance(lyrics, str) or len(lyrics.strip()) > 3000:
        raise ValueError('替唱歌词不能超过 3000 字')
    if any(
        isinstance(v, bool) or not isinstance(v, (float, int)) or not math.isfinite(v) for v in (start, end)
    ):
        raise ValueError('请填写有效的起止秒数')
    info = _info(source)
    duration = info.frames / info.samplerate
    if not 0 <= start < end <= duration + 0.001 or not 0.1 - 1e-9 <= end - start <= 120 + 1e-9:
        raise ValueError('请在歌曲内选择 0.1 至 120 秒的区间')
    return dict(
        id=request_id,
        provider=provider,
        start=start,
        end=min(end, duration),
        lyrics=lyrics.strip(),
        created_at=time.time(),
        duration=duration,
        mix_mode='mix',
        source_sha256=_sha(source),
        status='pending',
        error=None,
    )


def _ffmpeg(*args):
    command = [
        str(media_binary('ffmpeg')),
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        '-protocol_whitelist',
        'file',
        *map(str, args),
    ]
    try:
        subprocess.run(
            command,
            check=True,
            timeout=120,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except FileNotFoundError:
        raise ValueError('局部替唱需要 FFmpeg，请检查本机配置') from None
    except (subprocess.SubprocessError, OSError):
        raise ValueError('音频转换失败，请检查格式、时长及本机 FFmpeg') from None


def _clip_kind(data):
    if data[:4] in (b'RIFF', b'RF64') and data[8:12] == b'WAVE':
        return 'wav'
    if data[:3] == b'ID3' or (len(data) > 1 and data[0] == 255 and data[1] & 224 == 224):
        return 'mp3'
    raise ValueError('请导入有效的 WAV 或 MP3 替唱音频')


def _decode(data, tmp, info, a, b, whole):
    kind = _clip_kind(data)
    raw, decoded = tmp / ('input.' + kind), tmp / 'decoded.wav'
    raw.write_bytes(data)
    sr = info.samplerate
    expected = info.frames if whole else b - a
    # FFmpeg's default mono-to-stereo downmix lowers the take by 3 dB.
    try:
        mono = sf.info(str(raw)).channels == 1
    except sf.LibsndfileError:
        raise ValueError('请导入有效的 WAV 或 MP3 替唱音频') from None
    pan = ['-af', 'pan=stereo|c0=c0|c1=c0'] if mono and info.channels == 2 else []
    _ffmpeg(
        '-f',
        kind,
        '-i',
        raw,
        '-map',
        '0:a:0',
        '-vn',
        '-t',
        expected / sr + 1,
        *pan,
        '-ar',
        sr,
        '-ac',
        info.channels,
        '-c:a',
        'pcm_f32le',
        decoded,
    )
    with sf.SoundFile(decoded) as audio:
        # Tolerate encoder padding only. Avoid shifting later syllables or stretching the song.
        tolerance = max(1, min(round(sr * 0.10), round(expected * 0.025)))
        if abs(audio.frames - expected) > tolerance:
            raise ValueError(f'音频时长不匹配，应为 {expected / sr:.3f} 秒，未应用修改')
        if whole:
            audio.seek(a)
        clip = audio.read(b - a, dtype='float32', always_2d=True)
    if not len(clip) or not np.isfinite(clip).all():
        raise ValueError('替唱音频没有可用的声音数据')
    return clip


def _source_blocks(original):
    if original.format == 'MP3':
        # libsndfile's MP3 decoder can round samples differently at read boundaries.
        # Match sf.read(source, dtype="float32") with one read for the bounded MP3.
        original.seek(0)
        samples = original.read(dtype='float32', always_2d=True)
        for offset in range(0, len(samples), 65536):
            yield samples[offset : offset + 65536]
    else:
        yield from original.blocks(blocksize=65536, dtype='float64', always_2d=True)


def _render(folder, state, source, data, backing=None, *, whole=False):
    info = _info(source)
    sr = info.samplerate
    a, b = (round(state[k] * sr) for k in ('start', 'end'))
    with tempfile.TemporaryDirectory(dir=folder) as work:
        tmp = Path(work)
        clip = _decode(data, tmp, info, a, b, whole)
        if backing is not None:
            bed = _info(backing)
            if (bed.samplerate, bed.channels, bed.frames) != (sr, info.channels, info.frames):
                raise ValueError('伴奏需要与原曲的采样率、声道和时长一致')
            layer, _ = sf.read(str(backing), start=a, frames=len(clip), dtype='float32', always_2d=True)
            clip += layer
            if not np.isfinite(clip).all():
                raise ValueError('伴奏音频无效')
        clip /= max(1.0, float(np.max(np.abs(clip))) / 0.999)
        fade = min(round(0.025 * sr), len(clip) // 2)
        ramp = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, fade)))[:, None]
        # Process the mix in blocks to avoid multiple full-song buffers.
        # Retain the source PCM precision. Compressed audio uses decoded float samples.
        subtype = info.subtype if info.subtype in ('PCM_16', 'PCM_24', 'PCM_32', 'DOUBLE') else 'FLOAT'
        result = tmp / 'take.wav'
        with (
            sf.SoundFile(str(source)) as original,
            sf.SoundFile(result, 'w', samplerate=sr, channels=info.channels, subtype=subtype) as output,
        ):
            offset = 0
            for block in _source_blocks(original):
                if not np.isfinite(block).all():
                    raise ValueError('原曲包含无效音频数据')
                left, right = max(offset, a), min(offset + len(block), a + len(clip))
                if left < right:
                    start, stop = left - a, right - a
                    mix = block[left - offset : right - offset]
                    weight = np.ones((stop - start, 1))
                    if start < fade:
                        weight[: min(stop, fade) - start] = ramp[start : min(stop, fade)]
                    if stop > len(clip) - fade:
                        tail = max(start, len(clip) - fade)
                        weight[tail - start :] = ramp[len(clip) - stop : len(clip) - tail][::-1]
                    mix[:] = mix * (1 - weight) + clip[start:stop] * weight
                output.write(block)
                offset += len(block)
        if offset != info.frames or _sha(source) != state['source_sha256']:
            raise ValueError('原曲音频不完整或已更新，请重新选择')
        if backing is not None and _sha(backing) != state.get('backing_sha256'):
            raise ValueError('伴奏已经变化，请重新选择')
        digest = _sha(result)
        os.replace(result, folder / 'take.wav')
        return _store(
            folder, state, status='ready', error=None, take_sha256=digest, fade_ms=round(fade * 1000 / sr, 3)
        )


def create_local(directory, source, start, end, lyrics, audio_bytes, request_id, *, backing=None):
    """Import a mixed clip, or add a dry vocal to the supplied full-length backing."""
    folder = _folder(directory, request_id)
    if not isinstance(audio_bytes, bytes) or not 0 < len(audio_bytes) <= MAX_BYTES:
        raise ValueError('替唱音频需大于 0 且不超过 30 MB')
    _clip_kind(audio_bytes)
    state = _new(source, start, end, lyrics, request_id, 'local')
    state['clip_sha256'] = hashlib.sha256(audio_bytes).hexdigest()
    if backing is not None:
        state.update(mix_mode='vocal', backing_sha256=_sha(backing))
    with _locked(folder):
        previous = _existing(folder, state)
        return previous or _render(folder, state, source, audio_bytes, backing)


# See docs/song-refine.md for regional API contracts. Never accept a base URL
# from the client or use a different region's credentials to retry a request.
_REGIONS = {
    'international': ('https://api.mureka.ai/v1/', 'MUREKA_API_KEY', '国际站'),
    'cn': ('https://api.mureka.cn/v1/', 'MUREKA_CN_API_KEY', '国内站'),
}
_MAX_DOWNLOAD = 150 * 1024 * 1024


def _quota(request_id=None):
    limit = setting(REGION_LIMIT, 0)
    with PaidUsage.configured().connection() as db:
        db.execute('CREATE TABLE IF NOT EXISTS mureka_region_edits (id TEXT PRIMARY KEY)')
        used = db.execute('SELECT COUNT(*) FROM mureka_region_edits').fetchone()[0]
        if request_id is not None:
            if db.execute('SELECT 1 FROM mureka_region_edits WHERE id=?', (request_id,)).fetchone():
                raise ValueError('该请求已登记，请核对原任务，不会再次提交')
            if used >= limit:
                raise ValueError('Mureka 局部改词累计次数已用完')
            db.execute('INSERT INTO mureka_region_edits VALUES (?)', (request_id,))
    return limit, used


def _credential(region):
    _, name, label = _REGIONS[region]
    value = os.environ.get(name, '').strip()
    if not value:
        raise ValueError(f'Mureka {label}尚未配置 {name}')
    if any(value == os.environ.get(var, '').strip() for _, var, _ in _REGIONS.values() if var != name):
        raise ValueError('请各自配置国内站和国际站密钥，不能共用同一密钥')
    return value


def capabilities():
    region = os.environ.get('MUREKA_REGION', 'international').strip().lower()
    result = dict(mureka=False, limit=0, used=0, reason='', region='invalid', region_label='区域未配置')
    if region not in _REGIONS:
        return dict(result, reason='MUREKA_REGION 仅支持 cn 或 international，请检查服务器配置')
    result.update(region=region, region_label=_REGIONS[region][2])
    try:
        result['limit'] = setting(REGION_LIMIT, 0)
        _credential(region)
        if not result['limit']:
            result['reason'] = '云端改词默认关闭，请配置 MUREKA_REGION_EDIT_LIMIT 累计次数'
        else:
            limit, used = _quota()
            result.update(
                limit=limit,
                used=used,
                mureka=used < limit,
                reason='' if used < limit else 'Mureka 局部改词累计次数已用完',
            )
    except (PaidUsageError, ValueError) as exc:
        result.update(reason=str(exc))
    return result


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _request(request, maximum):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())
    with opener.open(request, timeout=60) as response:
        data = response.read(maximum + 1)
    if len(data) > maximum:
        raise ValueError('Mureka 返回的内容过大')
    return data


def _api(path, data=None, content_type='application/json', *, region='international'):
    if region not in _REGIONS or not re.fullmatch(
        r'files/upload|song/region-edit|song/query/[a-zA-Z0-9_-]{1,160}|song/vocal-clone|song/generate', path
    ):
        raise ValueError('Mureka 服务地址无效')
    if path in ('song/vocal-clone', 'song/generate') and (region != 'cn' or not data):
        raise ValueError('此演唱请求仅可提交至已选的国内站')
    request = urllib.request.Request(
        _REGIONS[region][0] + path, data=data, headers={'Content-Type': content_type}
    )
    request.add_unredirected_header('Authorization', 'Bearer ' + _credential(region))
    result = json.loads(_request(request, 2 * 1024 * 1024))
    if not isinstance(result, dict):
        raise ValueError('服务响应格式无效')
    return result


def _remote_id(value):
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, str))
        or not re.fullmatch(r'[a-zA-Z0-9_-]{1,160}', str(value))
    ):
        raise ValueError('Mureka 任务编号无效')
    return str(value)


class _UntrustedMedia(ValueError):
    pass


def _download(choice, *, region='international'):
    url = (
        (choice.get('url') or choice.get('mp3_url') or choice.get('wav_url') or choice.get('audio_url'))
        if isinstance(choice, dict)
        else None
    )
    if not isinstance(url, str):
        raise ValueError('候选缺少音频地址')
    parsed = urllib.parse.urlsplit(url)
    host = parsed.hostname or ''
    # The domestic docs use cdn.mureka.cn for audio. Don't accept arbitrary
    # storage domains or forward a signed result to the other region.
    allowed = (region == 'cn' and host == 'cdn.mureka.cn') or (
        region == 'international' and re.fullmatch(r'(?:[a-z0-9-]+\.)+mureka\.ai', host)
    )
    if not allowed or parsed.scheme != 'https' or parsed.netloc.lower() not in (host, host + ':443'):
        raise _UntrustedMedia('原任务返回了未核验的音频地址，已停止下载。请在原站点核对结果。')
    # Never forward the API key to a CDN or follow redirects.
    return _request(urllib.request.Request(url), _MAX_DOWNLOAD)


def _upload_body(folder, source, state):
    with tempfile.TemporaryDirectory(dir=folder) as work:
        copy = Path(work) / 'source.mp3'
        # Stay under the provider's 10 MB upload limit, allowing for MP3 frame padding.
        bitrate = next(k for k in (192, 160, 128, 96, 80, 64) if state['duration'] * k * 125 <= 9_800_000)
        _ffmpeg(
            '-i',
            Path(source).resolve(),
            '-map',
            '0:a:0',
            '-vn',
            '-map_metadata',
            '-1',
            '-ar',
            44100,
            '-c:a',
            'libmp3lame',
            '-b:a',
            f'{bitrate}k',
            copy,
        )
        if not 0 < copy.stat().st_size <= 10_000_000 or _sha(source) != state['source_sha256']:
            raise ValueError('原曲已变化或转码后超过 10 MB，未上传')
        boundary = uuid.uuid4().hex
        prefix = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\naudio\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="song.mp3"\r\n'
            'Content-Type: audio/mpeg\r\n\r\n'
        )
        body = prefix.encode() + copy.read_bytes() + f'\r\n--{boundary}--\r\n'.encode()
        return body, f'multipart/form-data; boundary={boundary}'


def submit_mureka(directory, source, start, end, lyrics, request_id, confirmed):
    """Submit exactly once. A network or disk failure cannot turn a poll into a POST."""
    folder = _folder(directory, request_id)
    if confirmed is not True:
        raise ValueError('请先确认上传整首音频和新歌词，并同意付费改词')
    state = _new(source, start, end, lyrics, request_id, 'mureka')
    a, b = (round(state[k] * 1000) for k in ('start', 'end'))
    if not state['lyrics'] or b - a < 3000:
        raise ValueError('请填写新歌词，并选择至少 3 秒的改词区间')
    with _locked(folder):
        previous = _existing(folder, state)
        if previous:
            return previous
        config = capabilities()
        if not config['mureka']:
            raise ValueError(config['reason'])
        region = config['region']
        state['region'] = region
        data, content_type = _upload_body(folder, source, state)
        # The upload and region-edit operation belong to one generation attempt.
        # The independent durable ID ledger also covers loss of the per-song state.
        with PaidUsage.configured().call('song'):
            _quota(request_id)
            _store(folder, state, status='unknown', error=UNKNOWN)
            try:
                uploaded = _api('files/upload', data, content_type, region=region)
                upload_id = _remote_id(uploaded.get('id'))
            except Exception:
                return _store(
                    folder,
                    state,
                    status='error',
                    error='原曲上传未完成，未提交改词。请核对 Mureka 配置和网络。',
                )
            payload = dict(upload_audio_id=upload_id, edit_start=a, edit_end=b, lyrics=state['lyrics'])
            try:
                submitted = _api(
                    'song/region-edit', json.dumps(payload, ensure_ascii=False).encode(), region=region
                )
                task_id = _remote_id(submitted.get('id'))
            except Exception:
                # Do not expose provider bodies, credentials, or signed URLs.
                return _public(state)
            if submitted.get('watermarked') is True:
                state['watermarked'] = True
            return _store(folder, state, status='pending', error=None, task_id=task_id)


def _finish_choice(folder, source, state, choice):
    """Keep the exact original for review whenever a region-only splice is unsafe."""
    region = state['region']
    data = _download(choice, region=region) if region == 'cn' else _download(choice)
    kind = _clip_kind(data)
    info = sf.info(io.BytesIO(data))
    if info.format not in ('WAV', 'WAVEX', 'RF64', 'MP3', 'MPEG') or info.frames <= 0:
        raise ValueError('服务商音频不可读取')
    mark = state.get('watermarked')
    if choice.get('watermarked') is True:
        mark = True
    state['watermarked'] = mark
    state['provider_duration'] = round(info.duration, 4)
    reported = choice.get('duration')  # Mureka Song.duration is in milliseconds.
    mismatch = abs(info.duration - state['duration']) > 0.1
    if isinstance(reported, int) and not isinstance(reported, bool) and reported > 0:
        mismatch |= abs(reported / 1000 - state['duration']) > 0.1
    if mark is True:
        reason = '服务商标注本曲带有尾部音频标识'
    elif region == 'cn' and mark is not False:
        reason = '国内站未明确返回尾部音频标识状态'
    elif mismatch:
        reason = '服务商返回的整曲时长与原曲不同'
    else:
        return _render(folder, state, source, data, whole=True)
    # No re-encoding, clipping or automatic replacement for marked results.
    with tempfile.TemporaryDirectory(dir=folder) as work:
        raw = Path(work) / ('provider-original.' + kind)
        with raw.open('xb') as output:
            output.write(data)
            output.flush()
            os.fsync(output.fileno())
        os.replace(raw, folder / raw.name)
    return _store(
        folder,
        state,
        status='review',
        provider_original=True,
        original_format=kind,
        original_sha256=hashlib.sha256(data).hexdigest(),
        error=reason + '。已完整保留服务商原件，未剪裁或应用，请下载核对。',
    )


def _finish_choices(directory, folder, source, state, choices):
    # Stable IDs for secondary choices let interrupted downloads be retried
    # without creating new paid jobs or duplicate files.
    request_id = state['id']
    failures = 0
    for index, choice in enumerate(choices[1:3], start=2):
        identifier = str(uuid.uuid5(uuid.UUID(request_id), f'mureka-choice-{index}'))
        child = _folder(directory, identifier)
        variant = dict(state, id=identifier, parent_id=request_id, choice=index)
        try:
            with _locked(child):
                if not _existing(child, variant):
                    _finish_choice(child, source, variant, choice)
        except (ValueError, OSError, RuntimeError):
            failures += 1
    state.update(choice=1, parent_id=request_id)
    if failures:
        state['warning'] = '部分其他候选未能下载或时长不匹配。'
    return _finish_choice(folder, source, state, choices[0])


def poll_mureka(directory, source, request_id):
    """Only query a previously recorded task. Polling remains available past the limit."""
    folder = _folder(directory, request_id)
    if not folder.is_dir():
        raise ValueError('找不到原改词任务')
    with _locked(folder):
        state = _read(folder)
        if state.get('provider') != 'mureka':
            raise ValueError('该候选不是 Mureka 改词任务')
        if state.get('status') != 'pending':
            return _public(state)
        if state.get('source_sha256') != _sha(source):
            raise ValueError('原曲已变化，请切回提交改词时使用的版本')
        task_id = _remote_id(state.get('task_id'))
        try:
            _credential(state['region'])
        except ValueError as exc:
            return _store(folder, state, status='pending', error=str(exc) + '，请恢复原站点配置后查询。')
        try:
            job = _api('song/query/' + task_id, region=state['region'])
            if _remote_id(job.get('id', task_id)) != task_id:
                raise ValueError('任务编号不一致')
            if job.get('watermarked') is True:
                state['watermarked'] = True
            status = job.get('status')
            if status == 'reviewing':
                return _store(folder, state, error='Mureka 正在审核，稍后可查询原任务。')
            if status in ('failed', 'timeouted', 'cancelled'):
                return _store(
                    folder, state, status='error', error='Mureka 任务失败、超时或取消，未修改原曲。'
                )
            if status in ('preparing', 'queued', 'running', 'streaming'):
                return _store(folder, state, error=None)
            choices = job.get('choices')
            if status != 'succeeded' or not isinstance(choices, list) or not choices:
                raise ValueError('改词结果尚未就绪')
            if state.get('watermarked') is not True and job.get('watermarked') is False:
                state['watermarked'] = False
            return _finish_choices(directory, folder, source, state, choices)
        except _UntrustedMedia as exc:
            return _store(folder, state, status='pending', error=str(exc))
        except (TimeoutError, OSError, RuntimeError, ValueError):
            return _store(
                folder,
                state,
                status='pending',
                error='原任务暂时无法查询、下载或校验。请稍后查询原任务，不会重复付费提交。',
            )
