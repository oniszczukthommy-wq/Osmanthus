"""Local, revocable voice and portrait references. Never invokes a generation service."""

from __future__ import annotations

import io
import json
import shutil
import time
import uuid

import numpy as np
import soundfile as sf
from PIL import Image, ImageOps

from mv_bridge import atomic, digest
from refine import MIB, value_id

BASE = '/api/workshop/singers'
LIMITS = {'voice': 20 * MIB, 'portrait': 10 * MIB}
ASSETS = {'voice': 'voice.wav', 'portrait': 'portrait.png'}
SOURCES = ('own', 'permission')


def _root(store):
    directory = store.root.parent / 'singers'
    if directory.is_symlink() or (directory / 'library.json').is_symlink():
        raise ValueError('歌手库目录无效')
    return directory


def _read(store):
    file = _root(store) / 'library.json'
    if not file.exists():
        return {'singers': {}, 'bindings': {}}
    return json.loads(file.read_text(encoding='utf-8'))


def _active(data, key):
    singer = data['singers'].get(value_id(key))
    if not singer or singer.get('revokedAt') or not singer.get('authorizedAt'):
        raise ValueError('歌手不存在或已撤回授权，请刷新歌手库')
    return singer


def _asset(store, data, key, kind):
    singer = _active(data, key)
    if kind not in ASSETS or not singer['hashes'].get(kind):
        raise ValueError('歌手没有这项素材')
    folder = _root(store) / key
    path = folder / ASSETS[kind]
    if folder.is_symlink() or path.is_symlink() or not path.is_file() or digest(path) != singer['hashes'][kind]:
        raise ValueError('歌手素材缺失或已更改，请重新导入')
    return path


def bound_asset(store, song_id, kind):
    """Resolve immediately before use. Do not persist the result across authorization changes."""
    with store.lock:
        store.read(value_id(song_id))
        data = _read(store)
        key = data['bindings'].get(song_id)
        if not key:
            raise ValueError('这首歌尚未绑定有效的歌手')
        return _asset(store, data, key, kind)


def catalog(store, song=''):
    with store.lock:
        data = _read(store)
        title = store.read(value_id(song))['title'] if song else ''
        selected = data['bindings'].get(song)
        rows = []
        for key, singer in reversed(data['singers'].items()):
            item = {k: v for k, v in singer.items() if k != 'hashes'}
            item['uses'] = sum(bound == key for bound in data['bindings'].values())
            if not singer.get('revokedAt'):
                for kind in singer['hashes']:
                    item[kind] = f'{BASE}/{key}/{kind}'
            rows.append(item)
        return {'song': song, 'title': title, 'selected': selected, 'singers': rows}


def _voice(raw, path):
    # Decode the actual stream, retaining neither source filenames nor embedded tags.
    if not 0 < len(raw) <= LIMITS['voice']:
        raise ValueError('请选择 20 MB 以内的人声参考')
    try:
        with sf.SoundFile(io.BytesIO(raw)) as src:
            rate = src.samplerate
            if src.format not in ('WAV', 'WAVEX', 'FLAC', 'MP3') or src.channels not in (1, 2):
                raise ValueError('请选择单声道或双声道的 WAV、MP3 或 FLAC')
            if not 8000 <= rate <= 96000:
                raise ValueError('人声采样率应在 8 至 96 kHz 之间')
            with sf.SoundFile(path, 'w', rate, src.channels, subtype='PCM_24') as dst:
                peak = 0
                while True:
                    block = src.read(65536, dtype='float32')
                    if not len(block):
                        break
                    if dst.tell() + len(block) > 120 * rate or not np.isfinite(block).all():
                        raise ValueError('请选择两分钟以内、采样正常的人声')
                    peak = max(peak, float(np.abs(block).max()))
                    dst.write(block)
                if dst.tell() < rate // 10 or not peak:
                    raise ValueError('人声参考过短或无声，请重新选择')
                return round(dst.tell() / rate, 3)
    except (RuntimeError, OSError):
        raise ValueError('人声参考无法解码，请检查音频') from None


def _portrait(raw, path):
    if not 0 < len(raw) <= LIMITS['portrait']:
        raise ValueError('请选择 10 MB 以内的角色图')
    try:
        with Image.open(io.BytesIO(raw), formats=['JPEG', 'PNG', 'WEBP']) as src:
            if src.width * src.height > 16_000_000 or getattr(src, 'is_animated', False):
                raise ValueError('请选择 1600 万像素以内的静态角色图')
            image = ImageOps.exif_transpose(src).convert('RGBA' if src.has_transparency_data else 'RGB')
            image.info.clear()
            image.save(path, format='PNG')
        if path.stat().st_size > 20_000_000:
            raise ValueError('角色图转为 PNG 后超过 MV 素材库上限，请缩小分辨率')
    except (Image.DecompressionBombError, OSError, SyntaxError):
        raise ValueError('角色图无法读取，请选择 JPG、PNG 或 WebP 图片') from None


def create(store, body, voice, portrait=b''):
    if body.get('authorized') is not True or body.get('source') not in SOURCES:
        raise ValueError('请确认人声和角色图的来源及使用授权')
    name = body.get('name')
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 40 or not name.isprintable():
        raise ValueError('请填写 1 至 40 个字的歌手名称')
    key = str(uuid.uuid4())
    folder = _root(store) / key
    folder.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    folder.mkdir(mode=0o700)
    try:
        duration = _voice(voice, folder / ASSETS['voice'])
        if portrait:
            _portrait(portrait, folder / ASSETS['portrait'])
        hashes = {k: digest(folder / f) for k, f in ASSETS.items() if (folder / f).is_file()}
        with store.lock:
            data = _read(store)
            data['singers'][key] = dict(id=key, name=name.strip(), source=body['source'],
                                       authorizedAt=time.time(), duration=duration, hashes=hashes)
            atomic(_root(store) / 'library.json', data)
        return key
    except Exception:
        shutil.rmtree(folder, ignore_errors=True)
        raise


def bind(store, song, key, expected):
    with store.lock:
        store.read(value_id(song))
        data = _read(store)
        if data['bindings'].get(song) != expected:
            raise RuntimeError('这首歌的歌手已变更，请刷新后重试')
        if key is None:
            if song not in data['bindings']:
                return
            del data['bindings'][song]
        else:
            singer = _active(data, key)
            for kind in singer['hashes']:
                _asset(store, data, key, kind)
            data['bindings'][song] = key
        atomic(_root(store) / 'library.json', data)


def revoke(store, key):
    with store.lock:
        data = _read(store)
        singer = _active(data, key)
        singer['revokedAt'] = time.time()
        singer.pop('hashes')
        data['bindings'] = {song: s for song, s in data['bindings'].items() if s != key}
        # Persist the revocation first. Even a failed file cleanup cannot restore access.
        atomic(_root(store) / 'library.json', data)
        folder = _root(store) / key
        if folder.is_symlink():
            raise RuntimeError('授权已撤回，素材目录有异常，请检查本机文件')
        if folder.exists():
            try:
                shutil.rmtree(folder)
            except OSError:
                raise RuntimeError('授权已撤回，部分本机素材未能清除') from None


def _request(handler, upload):
    limit = 4096 + (sum(LIMITS.values()) if upload else 0)
    length = int(handler.headers.get('Content-Length', 0))
    if not 0 < length <= limit:
        handler.close_connection = True
        raise ValueError('请求为空或超出素材限制')
    raw = handler.rfile.read(length)
    if len(raw) != length:
        raise ValueError('素材传输不完整')
    meta, sep, content = raw.partition(b'\n') if upload else (raw, None, b'')
    if len(meta) > 4096 or (upload and not sep):
        raise ValueError('歌手资料格式错误')
    body = json.loads(meta)
    if not isinstance(body, dict):
        raise ValueError('歌手资料格式错误')
    if upload:
        n = body.get('voiceBytes')
        size = body.get('portraitBytes')
        if type(n) is not int or type(size) is not int or n <= 0 or size < 0 or n + size != len(content):
            raise ValueError('人声或图片传输不完整')
        return body, content[:n], content[n:]
    return body, None, None


def handle(handler, store, path, params, post):
    if path == BASE and not post:
        return handler.json(200, catalog(store, params.get('song', [''])[0]))
    if not path.startswith(BASE + '/'):
        raise ValueError('无效的歌手库地址')
    route = path[len(BASE) + 1:]
    if not post:
        key, _, kind = route.partition('/')
        with store.lock:
            file = _asset(store, _read(store), key, kind)
        return handler.serve(file)
    body, voice, portrait = _request(handler, route == 'create')
    if route == 'create':
        return handler.json(201, {'id': create(store, body, voice, portrait)})
    if route == 'bind' and 'id' in body and 'expected' in body:
        bind(store, body.get('song'), body['id'], body['expected'])
    elif route == 'revoke':
        revoke(store, body.get('id'))
    else:
        raise ValueError('未知的歌手库操作')
    return handler.json(200, {'ok': True})
