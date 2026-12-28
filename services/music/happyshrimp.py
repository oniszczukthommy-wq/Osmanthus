"""Beijing Bailian HappyShrimp 2.0, using the existing workbench job records.

A job gets exactly one POST attempt. Resuming queries the original task to
obtain fresh signed URLs; neither URLs nor base64 request bodies go to disk.
"""

import base64
import hashlib
from http.client import HTTPException
import json
import math
import os
from pathlib import Path
import re
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
import uuid

import soundfile as sf

from paid_usage import paid_call, PaidUsageError
from provider_errors import http_failure
import reference_audio


MODEL = 'happyshrimp-2.0'
_CREATE = '/api/v1/services/aigc/music-generation/music-synthesis'
_TASK = re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]{0,127}')
_TAGS = {'vocal': '音色', 'style': '风格', 'melody': '旋律', 'arrange': '编曲'}
_UNKNOWN = '提交结果不确定，已停止重发。请先到百炼核对原任务。'
_QUERY = '暂时无法查询百炼，已保留原任务，请稍后恢复。'
_DOWNLOAD = '歌曲已生成，原始音频尚未完整保存。请恢复下载，无需重新生成。'
_MAX_JSON = 4 * 1024 * 1024
_MAX_AUDIO = 256 * 1024 * 1024
_MAX_POLLS = 300
_POLL_SECONDS = 6


class _Problem(RuntimeError):
    """Only fixed, user-safe messages may reach the job state."""


_music_key = None


def isolate_key():
    """Keep the dedicated music secret out of child media and model processes."""
    global _music_key
    _music_key = os.environ.pop('BAILIAN_MUSIC_API_KEY', None)


def _credentials():
    space = (os.environ.get('BAILIAN_MUSIC_WORKSPACE_ID') or os.environ.get('DASHSCOPE_WORKSPACE_ID') or '').strip()
    key = (_music_key or os.environ.get('BAILIAN_MUSIC_API_KEY') or os.environ.get('DASHSCOPE_API_KEY') or '').strip()
    if (not re.fullmatch(r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?', space)
            or not re.fullmatch(r'[!-~]{1,2048}', key) or '*' in key):
        raise _Problem('请配置百炼北京业务空间 ID 和音乐生成 API Key。')
    return space.lower(), key


def configured():
    try:
        _credentials()
        return True
    except _Problem:
        return False


def _folder(stream, identifier):
    try:
        if not isinstance(identifier, str) or str(uuid.UUID(identifier)) != identifier:
            raise ValueError()
    except ValueError:
        raise _Problem('歌曲编号无效。') from None
    runs = Path(stream.ROOT) / 'runs'
    folder = runs / identifier
    if runs.is_symlink() or folder.is_symlink() or folder.resolve().parent != runs.resolve():
        raise _Problem('歌曲目录无效。')
    return folder


def _data_url(data, mime, tag):
    return {'url': 'data:audio/' + mime + ';base64,' + base64.b64encode(data).decode('ascii'),
            'tags': [tag]}


def _edit_input(stream, edit):
    if not isinstance(edit, dict):
        raise _Problem('请输入有效的歌曲编辑参数。')
    path = _folder(stream, edit.get('source_id')) / 'complete.mp3'
    try:
        if path.is_symlink() or not path.is_file() or not 320 * 1024 <= path.stat().st_size <= 25 * 1024 * 1024:
            raise ValueError()
        with reference_audio.DECODE_LOCK, sf.SoundFile(path) as audio:
            if (audio.format != 'MP3' or audio.subtype != 'MPEG_LAYER_III'
                    or not 16000 <= audio.samplerate <= 48000 or not 10 <= audio.frames / audio.samplerate <= 600):
                raise ValueError()
        return _data_url(path.read_bytes(), 'mpeg', '完整歌曲')
    except (OSError, RuntimeError, ValueError):
        raise _Problem('请先下载可用的原曲，支持 10～600 秒、320 KiB～25 MiB 的 MP3。') from None


def _payload(job, stream):
    title, prompt = job.get('title', ''), job.get('prompt')
    if not isinstance(title, str) or len(title) > 50:
        raise _Problem('歌名不能超过 50 字。')
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 5000:
        raise _Problem('百炼音乐生成提示词需 1～5000 字。')
    inputs = {'prompt': prompt}
    if title:
        inputs['title'] = title
    extra = job.get('extra_references', [])
    if not isinstance(extra, list) or len(extra) > 2 or (extra and 'reference' not in job):
        raise _Problem('请按顺序选择最多三条参考音频。')
    if 'music_edit' in job:
        if 'reference' in job:
            raise _Problem('修改歌曲时仅支持原曲作为参考。')
        inputs['ref_audios'] = [_edit_input(stream, job['music_edit'])]
    else:
        if not job.get('instrumental') and job.get('lyrics'):
            lyrics = job['lyrics']
            if not isinstance(lyrics, str) or len(lyrics) > 5000:
                raise _Problem('歌词不能超过 5000 字。')
            inputs['lyrics'] = lyrics
        if 'reference' in job:
            inputs['ref_audios'] = []
            for ref in [job['reference'], *extra]:
                if (not isinstance(ref, dict) or ref.get('provider') != 'bailian'
                        or ref.get('authorized') is not True or ref.get('mode') not in _TAGS):
                    raise _Problem('请确认参考音频的用途并授权上传至百炼。')
                try:
                    data = reference_audio.read_audio(stream.ROOT, ref)
                except (OSError, ValueError, RuntimeError):
                    raise _Problem('参考音频已失效，请重新选择并授权。') from None
                mime = 'wav' if ref['id'].endswith('.wav') else 'mpeg'
                inputs['ref_audios'].append(_data_url(data, mime, _TAGS[ref['mode']]))
    return {'model': MODEL, 'input': inputs}


def _open(request, timeout):
    # Every request is isolated. Never follow a redirect with a bearer header.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), reference_audio.NoRedirect())
    return opener.open(request, timeout=timeout)


def _api(url, key, data=None):
    headers = {'Authorization': 'Bearer ' + key}
    if data is not None:
        headers.update({'Content-Type': 'application/json', 'X-DashScope-Async': 'enable'})
    request = urllib.request.Request(url, data=data, headers=headers)
    with _open(request, 120 if data is not None else 35) as response:
        if not 200 <= response.status < 300:
            raise ValueError()
        raw = response.read(_MAX_JSON + 1)
        if len(raw) > _MAX_JSON:
            raise ValueError()
        doc = json.loads(raw)
        if not isinstance(doc.get('output'), dict):
            raise ValueError()
        return doc


def _submit(job, stream, base, key, fingerprint):
    data = json.dumps(_payload(job, stream), ensure_ascii=False, allow_nan=False).encode('utf-8')
    with stream.LOCK:
        if job.get('submission_started') is not False or job.get('task_id'):
            raise _Problem(_UNKNOWN)
        job.update(submission_started=True, bailian_workspace=fingerprint)
        stream.persist(job)
    try:
        with paid_call('song'):
            try:
                task = _api(base + _CREATE, key, data)['output']['task_id']
            except urllib.error.HTTPError as exc:
                raise _Problem(http_failure(exc.code, 'music', submission=True)) from None
            except Exception:
                raise _Problem(_UNKNOWN) from None
            if not isinstance(task, str) or not _TASK.fullmatch(task) or task == key:
                raise _Problem(_UNKNOWN)
            with stream.LOCK:
                job.update(task_id=task, status='pending')
                stream.event(job, 'submitted')
            return task
    except PaidUsageError as exc:
        if not exc.attempt_started and not job.get('task_id'):
            with stream.LOCK:
                job['submission_started'] = False
                stream.persist(job)
        raise _Problem(str(exc)) from None


def _poll(job, stream, base, key, task):
    failures = 0
    for attempt in range(_MAX_POLLS):
        if attempt:
            time.sleep(_POLL_SECONDS)
        try:
            doc = _api(base + '/api/v1/tasks/' + task, key)
        except urllib.error.HTTPError as exc:
            if exc.code != 429 and exc.code < 500:
                raise _Problem(http_failure(exc.code, 'music')) from None
        except (OSError, HTTPException, ValueError, TypeError, AttributeError):
            pass
        else:
            out = doc['output']
            if out.get('task_id') != task:
                raise _Problem('百炼返回的任务编号不匹配，已停止下载。')
            failures = 0
            status = {'PENDING': 'pending', 'RUNNING': 'running', 'SUCCEEDED': 'done',
                      'FAILED': 'fail', 'CANCELED': 'cancelled', 'CANCELLED': 'cancelled'}.get(out.get('task_status'))
            if not status:
                raise _Problem(_QUERY)
            with stream.LOCK:
                if job.get('status') != status:
                    job['status'] = status
                    stream.event(job, 'provider_status', status=status)
            if status == 'done':
                return doc
            if status in ('cancelled', 'fail'):
                raise _Problem('百炼任务失败或已取消。请查看原任务，未重复提交。')
            continue
        failures += 1
        if failures >= 4:
            raise _Problem(_QUERY)
        stream.event(job, 'poll_connection_retry', attempt=failures)
    raise _Problem('等待生成超时，已保留百炼任务，请稍后恢复。')


def _metadata(job, stream, doc, key):
    out = doc['output']
    values = {}
    usage = doc.get('usage') or {}
    if usage:
        values['music_usage'] = {name: usage[name] for name in ('song_count', 'ref_audio_count', 'output_audio_duration')
                                 if type(usage.get(name)) in (int, float) and math.isfinite(usage[name])}
    if not job.get('instrumental'):
        lyrics = out.get('lyrics')
        if not job.get('lyrics') and isinstance(lyrics, str):
            values['lyrics'] = lyrics
        timed = out.get('timed_lyrics')
        if isinstance(timed, list):
            fields = ('text', 'start_ms', 'end_ms', 'confidence', 'estimated')
            values['timed_lyrics'] = [{k: row[k] for k in fields if k in row}
                                      for row in timed if isinstance(row, dict)]
    saved = json.dumps(values, ensure_ascii=False, allow_nan=False)
    if key in saved or 'https://' in saved or 'data:audio/' in saved:
        raise _Problem('百炼返回内容异常，未写入歌词。')
    with stream.LOCK:
        job.update(values)
        if job.get('done_seconds') is None:
            job['done_seconds'] = round(time.time() - job['created_at'], 3)
            stream.event(job, 'generation_done', stream_received=False)
        else:
            stream.persist(job)


def _media_request(url):
    if (not isinstance(url, str) or not url.isascii() or not url.isprintable()
            or not re.fullmatch(r'https://[A-Za-z0-9.-]+(?::443)?/[^\s\\#]+', url)):
        raise _Problem(_DOWNLOAD)
    host = urlsplit(url).hostname
    if not host or not host.endswith(('.aliyuncs.com', '.aliyun.com')):
        raise _Problem(_DOWNLOAD)
    return urllib.request.Request(url)


def _download(request, path, kind):
    with _open(request, 90) as response, path.open('xb') as target:
        size = response.headers.get('Content-Length')
        if response.status != 200 or (size is not None and not 0 < int(size) <= _MAX_AUDIO):
            raise _Problem(_DOWNLOAD)
        while True:
            chunk = response.read(256 * 1024)
            if not chunk:
                break
            if target.tell() + len(chunk) > _MAX_AUDIO:
                raise _Problem(_DOWNLOAD)
            target.write(chunk)
        if target.tell() < 128 or (size is not None and target.tell() != int(size)):
            raise _Problem(_DOWNLOAD)
    with reference_audio.DECODE_LOCK, sf.SoundFile(path) as audio:
        if (kind == 'wav' and audio.format not in ('WAV', 'WAVEX', 'RF64')
                or kind == 'mp3' and (audio.format != 'MP3' or audio.subtype != 'MPEG_LAYER_III')
                or not audio.frames or audio.channels not in (1, 2)):
            raise _Problem(_DOWNLOAD)
        audio.seek(audio.frames - 1)
        if len(audio.read(1)) != 1:
            raise _Problem(_DOWNLOAD)
        return audio.frames / audio.samplerate


def _save_audio(folder, out):
    wav = _media_request(out.get('raw_audio_url'))
    mp3 = _media_request(out.get('audio_url'))
    with tempfile.TemporaryDirectory(dir=folder, prefix='.bailian-') as directory:
        original = Path(directory) / 'original.wav'
        complete = Path(directory) / 'complete.mp3'
        original_duration = _download(wav, original, 'wav')
        duration = _download(mp3, complete, 'mp3')
        if abs(duration - original_duration) > .25:
            raise _Problem(_DOWNLOAD)
        original.replace(folder / original.name)
        complete.replace(folder / complete.name)
        return duration


def _run(job, stream, folder):
    if job.get('model') != MODEL or job.get('provider', 'bailian') != 'bailian':
        raise _Problem('歌曲模型与任务不符，未提交。')
    if job.get('download_ready'):
        return
    space, key = _credentials()
    fingerprint = hashlib.sha256(space.encode('ascii')).hexdigest()
    base = 'https://' + space + '.cn-beijing.maas.aliyuncs.com'
    task = job.get('task_id')
    if task is not None:
        if not isinstance(task, str) or not _TASK.fullmatch(task):
            raise _Problem(_UNKNOWN)
        if job.get('bailian_workspace') != fingerprint:
            raise _Problem('请使用原任务的北京业务空间继续查询。')
    else:
        if (job.get('submission_started') is not False or job.get('status') not in ('lyrics', 'pending', 'error')
                or job.get('audio_url') or job.get('pipe_url')
                or any(e.get('type') in ('submitted', 'generation_done', 'provider_status', 'download_ready',
                                         'poll_connection_retry', 'stream_url_received')
                       for e in job.get('events', []))):
            raise _Problem(_UNKNOWN)
        task = _submit(job, stream, base, key, fingerprint)
    doc = _poll(job, stream, base, key, task)
    _metadata(job, stream, doc, key)
    duration = _save_audio(folder, doc['output'])
    with stream.LOCK:
        job.update(status='done', download_ready=True, duration_seconds=duration, duration_measurement='decoded_audio_frames',
                   error=None, generation_error=None, download_error=None)
        stream.event(job, 'download_ready')


def worker(job, stream):
    """Run synchronously. The caller owns workflow stages and candidate selection."""
    folder = _folder(stream, job.get('id'))
    try:
        _run(job, stream, folder)
        return
    except _Problem as exc:
        message = str(exc)
    except Exception:
        message = _DOWNLOAD if job.get('status') == 'done' else (
            _QUERY if job.get('task_id') else _UNKNOWN if job.get('submission_started')
            else '百炼音乐任务准备失败，请检查歌曲参数和本机存储。')
    with stream.LOCK:
        job['error'] = message
        if job.get('status') == 'done':
            job['download_error'] = message
        else:
            job.update(status='error', generation_error=message)
        stream.event(job, 'error', message=message)
