"""Stage local audio. Bind each upload authorization to its selected provider."""

import hashlib
import io
import json
import os
from pathlib import Path
import re
import tempfile
import threading
import urllib.error
import urllib.request
import uuid

import soundfile as sf

# libsndfile can crash during simultaneous first-time MPEG initialization
# on macOS arm64. Share one guard across uploads, generation and analysis.
DECODE_LOCK = threading.Lock()
MAX_BYTES = 10 * 1024 * 1024
SIMILARITIES = (0.2, 0.8, 1.3, 1.5)
UPLOAD = 'https://open.yinchaoyongxian.com/api/v1/file/upload'


BAILIAN_MAX = 25 * 1024 * 1024


def bailian_limits(length, rate, duration):
    if not 320 * 1024 <= length <= BAILIAN_MAX or not 16000 <= rate <= 48000 or not 10 <= duration <= 600:
        raise ValueError('百炼参考音频需 10～600 秒、16～48 kHz、320 KiB～25 MiB')


def stage(root, stream, length, filename, provider='yinchao'):
    """No provider request. Only decoded MP3/WAV data enters the local store."""
    if provider == 'bailian':
        if not 320 * 1024 <= length <= BAILIAN_MAX:
            raise ValueError('百炼参考音频需 320 KiB～25 MiB')
    elif provider != 'yinchao':
        raise ValueError('请选择音乐模型')
    elif not 0 < length <= MAX_BYTES:
        raise ValueError('请选择不超过 10 MB 的非空 MP3 或 WAV 文件')
    name = ''.join(c for c in filename.replace('\\', '/').split('/')[-1] if c.isprintable()).strip()
    ext = Path(name).suffix.lower()
    if ext not in ('.mp3', '.wav') or len(name) > 240:
        raise ValueError('请选择 MP3 或 WAV 文件，文件名不超过 240 个字符')
    data = stream.read(length)
    if len(data) != length:
        raise ValueError('参考曲未完整传输，请重新选择')
    try:
        with DECODE_LOCK, sf.SoundFile(io.BytesIO(data)) as audio:
            if (
                ext == '.mp3'
                and (audio.format != 'MP3' or audio.subtype != 'MPEG_LAYER_III')
                or ext == '.wav'
                and audio.format not in ('WAV', 'WAVEX', 'RF64')
                or not audio.frames
                or not len(audio.read(512, dtype='float32'))
            ):
                raise ValueError('参考曲内容与格式不符，请选择可播放的 MP3 或 WAV')
            duration = audio.frames / audio.samplerate
            if provider == 'bailian':
                bailian_limits(length, audio.samplerate, duration)
    except (RuntimeError, OSError, TypeError):
        raise ValueError('无法读取这段参考曲，请检查文件是否损坏') from None
    identifier = hashlib.sha256(data).hexdigest() + ext
    folder = Path(root) / 'references'
    try:
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
            try:
                tmp.write(data)
                tmp.close()
                os.replace(tmp.name, folder / identifier)
            finally:
                Path(tmp.name).unlink(missing_ok=True)
    except OSError:
        raise RuntimeError('本机未能保存参考曲，请检查磁盘空间') from None
    return {'id': identifier, 'name': name, 'duration': round(duration, 3)}


def validate(value, provider=None):
    if not isinstance(value, dict) or value.get('authorized') is not True:
        raise ValueError('请确认有权使用参考曲并同意提交给' + ('百炼' if provider == 'bailian' else '音潮'))
    target = value.get('provider', 'yinchao')
    if target not in ('yinchao', 'bailian') or (provider is not None and provider != target):
        raise ValueError('音乐模型已变化，请重新授权参考音频')
    name = value.get('name')
    if (
        not isinstance(name, str)
        or not 1 <= len(name) <= 240
        or not name.isprintable()
        or '/' in name
        or '\\' in name
    ):
        raise ValueError('参考曲文件名无效')
    identifier = value.get('id')
    if not isinstance(identifier, str) or not re.fullmatch(r'[a-f0-9]{64}\.(mp3|wav)', identifier):
        raise ValueError('请重新选择本地参考曲')
    if target == 'bailian':
        if value.get('mode') not in ('vocal', 'style', 'melody', 'arrange'):
            raise ValueError('请选择参考音频的用途')
        return {'id': identifier, 'name': name, 'mode': value['mode'], 'authorized': True, 'provider': target}
    strength = value.get('similarity')
    if type(strength) not in (float, int) or strength not in SIMILARITIES:
        raise ValueError('请选择有效的参考曲相似度')
    return {'id': identifier, 'name': name, 'similarity': strength, 'authorized': True}


def read_audio(root, reference):
    identifier = validate(reference)['id']
    limit = BAILIAN_MAX if reference.get('provider') == 'bailian' else MAX_BYTES
    path = Path(root) / 'references' / identifier
    try:
        if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= limit:
            raise ValueError('本机参考曲已失效，请重新选择')
        data = path.read_bytes()
    except OSError:
        raise ValueError('本机参考曲暂不可读，请重新选择') from None
    if hashlib.sha256(data).hexdigest() != identifier.split('.')[0]:
        raise ValueError('参考曲内容已变化，请重新选择')
    if reference.get('provider') == 'bailian':
        with DECODE_LOCK, sf.SoundFile(io.BytesIO(data)) as audio:
            bailian_limits(len(data), audio.samplerate, audio.frames / audio.samplerate)
    return data


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def upload(root, job, key):
    """Use one provider upload for A and B. No filename or local path goes upstream."""
    reference = validate(job['reference'], 'yinchao')
    identifier = str(uuid.UUID(job['batch_id']))
    cache = Path(root) / 'references' / (identifier + '.json')
    if cache.is_file():
        try:
            saved = json.loads(cache.read_text(encoding='utf-8'))
            if saved['id'] == reference['id']:
                return str(uuid.UUID(saved['upload_id']))
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            pass
        raise RuntimeError('参考曲上传记录不一致，请重新创建歌词草稿')
    data = read_audio(root, reference)
    ext = reference['id'].split('.')[1]
    mime = 'audio/mpeg' if ext == 'mp3' else 'audio/wav'
    boundary = uuid.uuid4().hex
    body = (
        (
            f'--{boundary}\r\nContent-Disposition: form-data; name="upload_type"\r\n\r\nreference\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="reference.{ext}"\r\n'
            f'Content-Type: {mime}\r\n\r\n'
        ).encode()
        + data
        + f'\r\n--{boundary}--\r\n'.encode()
    )
    request = urllib.request.Request(
        UPLOAD,
        data=body,
        headers={
            'Authorization': f'Bearer {key}',
            'Content-Type': f'multipart/form-data; boundary={boundary}',
        },
    )
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        with opener.open(request, timeout=60) as response:
            upload_id = str(uuid.UUID(json.load(response)['id']))
        with tempfile.NamedTemporaryFile(dir=cache.parent, mode='w', delete=False) as tmp:
            try:
                json.dump({'id': reference['id'], 'upload_id': upload_id}, tmp)
                tmp.close()
                os.replace(tmp.name, cache)
            finally:
                Path(tmp.name).unlink(missing_ok=True)
        return upload_id
    except urllib.error.HTTPError as exc:
        raise RuntimeError(
            f'音潮未接受参考曲（HTTP {exc.code}），请核对仿写权限与文件格式，尚未提交生歌'
        ) from None
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        raise RuntimeError('参考曲上传结果无法确认，尚未提交生歌，请先检查音潮任务') from None
