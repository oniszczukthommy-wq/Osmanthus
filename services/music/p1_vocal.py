"""Explicit domestic Mureka requests, with revocable local singer bindings."""

from __future__ import annotations

from contextlib import nullcontext
import hashlib
import io
import json
import os
import tempfile
import time
import uuid
from pathlib import Path

import numpy as np
import soundfile as sf

import p0_takes as provider
import p1_melody
import p1_singers
from mv_bridge import atomic, digest
from paid_usage import PaidUsage, setting
from refine import request_body, value_id, wav_info

BASE = '/api/workshop/vocal'
LIMIT = 'MUREKA_CN_SONG_LIMIT'
UNKNOWN = '提交结果未确认。请到 Mureka 国内站核对记录，不会自动重提。'


def _hash(text):
    return hashlib.sha256(text.encode()).hexdigest()


def _quota(identifier=None):
    limit = setting(LIMIT, 0)
    if not limit:
        if identifier:
            raise ValueError('云端演唱默认关闭，请先配置 ' + LIMIT)
        return 0, 0
    with PaidUsage.configured().connection() as db:
        db.execute('CREATE TABLE IF NOT EXISTS mureka_cn_songs (id TEXT PRIMARY KEY)')
        used = db.execute('SELECT COUNT(*) FROM mureka_cn_songs').fetchone()[0]
        if identifier:
            if db.execute('SELECT 1 FROM mureka_cn_songs WHERE id=?', (identifier,)).fetchone():
                raise ValueError('该请求已登记，请核对原任务，不会再次提交')
            if used >= limit:
                raise ValueError('国内站演唱与音色创建累计次数已用完')
            db.execute('INSERT INTO mureka_cn_songs VALUES (?)', (identifier,))
    return limit, used


def capabilities():
    limit, used = _quota()
    reason = ''
    if not limit:
        reason = '云端演唱默认关闭。请配置 MUREKA_CN_API_KEY 和 MUREKA_CN_SONG_LIMIT。'
    elif used >= limit:
        reason = '国内站演唱与音色创建累计次数已用完'
    else:
        try:
            provider._credential('cn')
        except ValueError as exc:
            reason = str(exc)
    return dict(limit=limit, used=used, enabled=not reason, reason=reason)


def _binding(store, song, singer):
    path = p1_singers.bound_asset(store, song, 'voice')
    if path.parent.name != value_id(singer):
        raise ValueError('歌曲的歌手已变化，请重新核对授权')
    return path


def _owner(store, remote):
    root = store.root.parent / 'vocal-owners'
    file = root / (_hash(remote) + '.json')
    if root.is_symlink() or file.is_symlink():
        raise ValueError('音色授权记录无效')
    return file


def _linked(store, path):
    link = path.parent / 'mureka-cn.json'
    if link.is_symlink():
        raise ValueError('音色绑定记录无效')
    if not link.exists():
        return None
    remote = provider._remote_id(json.loads(link.read_text('utf-8'))['vocal_id'])
    if json.loads(_owner(store, remote).read_text('utf-8'))['singer'] != path.parent.name:
        raise ValueError('音色授权与本地歌手不匹配')
    return remote


def _claim(store, singer, remote):
    owner = _owner(store, remote)
    if owner.exists() and json.loads(owner.read_text('utf-8'))['singer'] != singer:
        raise ValueError('这个 Vocal ID 已属于其他歌手或已撤回，不能重新绑定')
    owner.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    # Only a digest survives revocation. The ID lives in the private singer directory.
    atomic(owner, dict(singer=singer))


def _link(store, song, singer, remote, *, created=False):
    remote = provider._remote_id(remote)
    with store.lock:
        # Revocation can occur while the provider is creating the ID. Never
        # restore that singer's folder or let a second singer claim the result.
        if created:
            _claim(store, singer, remote)
        path = _binding(store, song, singer)
        old = _linked(store, path)
        if old and old != remote:
            raise ValueError('这位歌手已关联其他 Vocal ID，请核对歌手档案')
        if not created:
            _claim(store, singer, remote)
        atomic(path.parent / 'mureka-cn.json', dict(vocal_id=remote))


def _check_singer(store, item):
    if item['mode'] == 'melody':
        return None
    with store.lock:
        path = _binding(store, item['song'], item['singer'])
        remote = _linked(store, path)
        if item['mode'] == 'clone':
            if remote:
                raise ValueError('已有可复用的 Vocal ID，无需再次创建')
            return path
        if not remote or _hash(remote) != item.get('binding'):
            raise ValueError('音色授权已变化，请重新打开云端演唱')
        return remote


def _multipart(data, filename, mime, melody=False):
    boundary = uuid.uuid4().hex
    prefix = ''
    if melody:
        prefix += f'--{boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nmelody\r\n'
    prefix += (
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        f'Content-Type: {mime}\r\n\r\n'
    )
    return (
        prefix.encode() + data + f'\r\n--{boundary}--\r\n'.encode(),
        f'multipart/form-data; boundary={boundary}',
    )


def _voice_upload(path):
    if sf.info(path).duration < 15:
        raise ValueError('创建音色至少需要 15 秒获授权的人声，请在歌手库更换录音')
    with tempfile.TemporaryDirectory() as tmp:
        mp3 = Path(tmp) / 'voice.mp3'
        provider._ffmpeg(
            '-i',
            path.resolve(),
            '-t',
            '29.9',
            '-map_metadata',
            '-1',
            '-vn',
            '-ar',
            44100,
            '-c:a',
            'libmp3lame',
            '-b:a',
            '192k',
            mp3,
        )
        if not 0 < mp3.stat().st_size < 10_000_000 or not 15 <= sf.info(mp3).duration <= 30:
            raise ValueError('音色样本需为 15 至 30 秒且小于 10 MB')
        return _multipart(mp3.read_bytes(), 'voice.mp3', 'audio/mpeg')


def _melody_upload(state, body):
    from workshop import checked_notes, segment

    a, b = segment(state, body, 60)
    notes = checked_notes(body['notes'], round(b - a, 4))
    if not 5 <= max(n['end'] for n in notes) <= 60:
        raise ValueError('从选区起点到最后一个音符结束须为 5 至 60 秒')
    return _multipart(p1_melody.to_midi(notes), 'melody.mid', 'audio/midi', True)


def _folder(store, song, identifier):
    return provider._folder(store.folder(song) / 'vocal-jobs', value_id(identifier))


def _read(folder):
    file = folder / 'job.json'
    if file.is_symlink() or not file.is_file():
        raise ValueError('找不到演唱任务')
    item = json.loads(file.read_text('utf-8'))
    if item['id'] != folder.name or item['song'] != folder.parent.parent.name:
        raise ValueError('演唱记录与工程不符')
    return item


def _save(folder, item, **patch):
    item.update(patch)
    atomic(folder / 'job.json', item)
    return item


def public(item):
    keys = ('id', 'mode', 'created', 'status', 'message', 'task', 'watermarked', 'opened', 'title')
    return {k: item[k] for k in keys if k in item}


def catalog(store, song):
    with store.lock:
        state = store.read(value_id(song))
        data = p1_singers.catalog(store, song)
        selected = next(
            (r for r in data['singers'] if r['id'] == data['selected'] and not r.get('revokedAt')), None
        )
        singer = None
        if selected:
            path = _binding(store, song, selected['id'])
            remote = _linked(store, path)
            singer = dict(
                id=selected['id'],
                name=selected['name'],
                duration=selected['duration'],
                binding=_hash(remote) if remote else None,
                suffix=remote[-4:] if remote else '',
            )
        jobs = []
        for file in (store.folder(song) / 'vocal-jobs').glob('*/job.json'):
            try:
                jobs.append(public(_read(_folder(store, song, file.parent.name))))
            except (ValueError, OSError, KeyError):
                continue
        return dict(
            singer=singer,
            title=state['title'],
            revision=state['revision'],
            cap=capabilities(),
            jobs=sorted(jobs, key=lambda x: -x['created']),
        )


def submit(store, body):
    song, identifier = value_id(body['song']), value_id(body['request_id'])
    mode = body['mode']
    if (
        mode not in ('clone', 'vocal', 'melody')
        or body.get('confirmed') is not True
        or body.get('authorized') is not True
    ):
        raise ValueError('请确认素材授权、上传内容和本次可能产生的费用')
    if any(k in body for k in ('vocal_id', 'melody_id', 'reference_id', 'model', 'n', 'duration')):
        raise ValueError('请单独选择歌手或旋律生成，不支持附加的生成参数')
    if mode == 'melody' and any(k in body for k in ('singer', 'binding', 'prompt')):
        raise ValueError('旋律不能与音色或风格提示组合')
    if mode != 'melody' and 'notes' in body:
        raise ValueError('歌手模式不接收旋律')
    state = store.check(song, body['revision'])
    item = dict(
        id=identifier,
        song=song,
        mode=mode,
        created=time.time(),
        status='unknown',
        message=UNKNOWN,
        title=state['title'],
        signature=_hash(json.dumps(body, sort_keys=True, ensure_ascii=False)),
    )
    if mode != 'melody':
        item.update(singer=value_id(body['singer']), binding=body.get('binding'))
    payload = {}
    if mode != 'clone':
        lyrics = body.get('lyrics')
        if not isinstance(lyrics, str) or not 1 <= len(lyrics.strip()) <= 5000:
            raise ValueError('请填写 1 至 5000 字歌词')
        item['lyrics'] = lyrics.strip()
        payload = dict(lyrics=item['lyrics'], model='auto', n=1)
        if mode == 'vocal':
            prompt = body.get('prompt', '')
            if not isinstance(prompt, str) or len(prompt) > 1024:
                raise ValueError('风格提示最多 1024 字')
            if prompt.strip():
                payload['prompt'] = prompt.strip()
    folder = _folder(store, song, identifier)
    # Two songs can reference one singer. Serialize clone requests across
    # songs without holding the workspace lock during network calls.
    guard = (
        provider._locked(provider._folder(store.root.parent / 'vocal-clone-locks', item['singer']))
        if mode == 'clone'
        else nullcontext()
    )
    with provider._locked(folder), guard:
        if (folder / 'job.json').exists():
            old = _read(folder)
            if old['signature'] != item['signature']:
                raise ValueError('同一请求不能更换内容')
            return old
        cap = capabilities()
        if not cap['enabled']:
            raise ValueError(cap['reason'])
        reference = _check_singer(store, item)
        if mode == 'clone':
            data, content_type = _voice_upload(reference)
        elif mode == 'melody':
            data, content_type = _melody_upload(state, body)
        else:
            payload['vocal_id'] = reference
        with store.lock:
            store.check(song, body['revision'])
            _check_singer(store, item)
        with PaidUsage.configured().call('song'):
            _quota(identifier)
            _save(folder, item)
            try:
                if mode == 'clone':
                    _check_singer(store, item)
                    result = provider._api('song/vocal-clone', data, content_type, region='cn')
                    _link(store, song, item['singer'], result['vocal_id'], created=True)
                    return _save(
                        folder, item, status='linked', message='已创建音色，其他歌曲绑定这位歌手即可复用'
                    )
                if mode == 'melody':
                    upload = provider._api('files/upload', data, content_type, region='cn')
                    if upload.get('purpose', 'melody') != 'melody':
                        raise ValueError('上传用途不符')
                    payload['melody_id'] = provider._remote_id(upload['id'])
                _check_singer(store, item)
                result = provider._api(
                    'song/generate', json.dumps(payload, ensure_ascii=False).encode(), region='cn'
                )
                return _save(
                    folder,
                    item,
                    status='pending',
                    task=provider._remote_id(result['id']),
                    watermarked=result.get('watermarked') is True,
                    message='已提交，请查询原任务',
                )
            except Exception:
                # Never echo provider bodies, credentials, URLs or raw transport errors.
                return _read(folder)


def _result(folder, item):
    file = folder / 'result.wav'
    if (
        item['status'] != 'ready'
        or file.is_symlink()
        or not file.is_file()
        or digest(file) != item.get('sha')
    ):
        raise ValueError('成歌尚未就绪或本机文件已变化')
    return file


def _decode(folder, raw):
    stream = io.BytesIO(raw)
    wav_info(stream)
    stream.seek(0)
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        target = Path(tmp) / 'result.wav'
        with (
            sf.SoundFile(stream) as src,
            sf.SoundFile(target, 'w', src.samplerate, src.channels, subtype='FLOAT') as dst,
        ):
            while True:
                block = src.read(65536, dtype='float32')
                if not len(block):
                    break
                if dst.tell() + len(block) > src.samplerate * 1200 or not np.isfinite(block).all():
                    raise ValueError('成歌文件异常')
                dst.write(block)
            if dst.tell() < src.samplerate * 0.1:
                raise ValueError('成歌为空')
        os.replace(target, folder / 'result.wav')
    return digest(folder / 'result.wav')


def poll(store, song, identifier):
    folder = _folder(store, song, identifier)
    with provider._locked(folder):
        item = _read(folder)
        if item['status'] != 'pending':
            return item
        task = provider._remote_id(item['task'])
        _check_singer(store, item)
        provider._credential('cn')
        try:
            result = provider._api('song/query/' + task, region='cn')
            if provider._remote_id(result.get('id')) != task:
                raise ValueError('任务不一致')
            status = result.get('status')
            if status in ('cancelled', 'failed', 'timeouted'):
                return _save(
                    folder, item, status='failed', message='服务商未完成本次生成，请在国内站核对记录'
                )
            if status in ('preparing', 'queued', 'running', 'streaming', 'reviewing'):
                return _save(folder, item, message='任务正在处理或审核，请稍后查询')
            if status != 'succeeded' or len(result['choices']) != 1:
                raise ValueError('结果未就绪')
            _check_singer(store, item)
            raw = provider._download(result['choices'][0], region='cn')
            sha = _decode(folder, raw)
            with store.lock:
                _check_singer(store, item)
                return _save(
                    folder,
                    item,
                    status='ready',
                    sha=sha,
                    watermarked=item.get('watermarked') or result.get('watermarked') is True,
                    message='成歌已下载到本机，原曲保持不变',
                )
        except Exception:
            if item['status'] != 'ready':
                (folder / 'result.wav').unlink(missing_ok=True)
            return _save(folder, item, message='查询或下载尚未完成。可继续查询原任务，不会重新提交。')


def open_song(store, song, identifier):
    folder = _folder(store, song, identifier)
    with provider._locked(folder):
        item = _read(folder)
        if item.get('opened'):
            store.read(value_id(item['opened']))
            return item
        key = store.create(_result(folder, item).read_bytes(), item['title'] + ' · 云端演唱.wav')
        with store.lock:
            state = store.read(key)
            state['original_text'] = item['lyrics']
            store.save(state)
        return _save(folder, item, opened=key)


def handle(h, store, path, params, post):
    if not post:
        song = value_id(params['song'][0])
        if path == BASE:
            return h.json(200, catalog(store, song))
        if path == BASE + '/audio':
            folder = _folder(store, song, params['id'][0])
            return h.serve(_result(folder, _read(folder)))
        raise ValueError('无效的演唱地址')
    body, _ = request_body(h, 'vocal')
    song = value_id(body['song'])
    if path == BASE + '/link':
        if body.get('authorized') is not True:
            raise ValueError('请确认有权使用此国内站 Vocal ID')
        store.check(song, body['revision'])
        _link(store, song, body['singer'], body['vocal_id'])
        return h.json(200, {'ok': True})
    if path == BASE + '/submit':
        return h.json(201, public(submit(store, body)))
    if path == BASE + '/poll':
        return h.json(200, public(poll(store, song, body['id'])))
    if path == BASE + '/open':
        return h.json(200, public(open_song(store, song, body['id'])))
    raise ValueError('未知的演唱操作')
