"""Submit one score per video and prompt and keep completed renders recoverable."""
import base64
import hashlib
import json
import os
import tempfile
import threading
from pathlib import Path
from uuid import uuid4

import ark_score
import mixing
from local_key import get_key, transform


_guard = threading.Lock()
_active = set()


def settings():
    mode = 'frames' if os.environ.get('OSMANTHUS_ARK_REFERENCE') == 'frames' else 'video'
    configured = bool(get_key())
    return dict(configured=configured, referenceMode=mode,
                detail='本机已配置方舟凭据。' if configured else '请先设置后端方舟凭据。')


def _read(path):
    return json.loads(path.read_text('utf-8')) if path.is_file() else {}


def _write(path, record):
    tmp = path.with_name(uuid4().hex + '.tmp')
    try:
        tmp.write_text(json.dumps(record, ensure_ascii=False), encoding='utf-8')
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def with_latest(folder, video):
    latest = _read(folder/'latest-ark.json')
    if latest and (folder/Path(latest.get('audio','')).name).is_file():
        return {**video, 'latestScore': latest}
    return video


def generate(params, *, current, import_track, ffmpeg):
    ident, prompt = params.get('id'), params.get('prompt')
    folder, meta = current(ident)
    if not isinstance(prompt,str) or not 1 <= len(prompt.strip()) <= 1800:
        raise ValueError('配乐描述需要 1 到 1800 个字符。')
    span = None
    if any(k in params for k in ('start','end','audio')):
        span = mixing.interval(meta,params,minimum=4)
        base = mixing.track_path(folder,params.get('audio'))
    key = get_key()
    if not key:
        raise ValueError('本机尚未配置方舟凭据。')
    mode = 'image' if meta.get('image') else settings()['referenceMode']
    prompt = prompt.strip()
    signature = [ident,ark_score.MODEL,mode,prompt]
    if span:
        signature.extend([span,base.name])
    token = hashlib.sha256(json.dumps(signature, ensure_ascii=False).encode()).hexdigest()
    record = folder/('ark-'+token+'.json')
    with _guard:
        if token in _active:
            raise ValueError('这次生成正在处理，请稍后刷新查看。')
        _active.add(token)
    try:
        item = _read(record)
        if item.get('status') == 'ready':
            if not (folder/Path(item['result']['audio']).name).is_file():
                raise ValueError('已生成的本机音轨文件缺失，请从备份恢复。')
            _write(folder/'latest-ark.json',item['result'])
            return item['result']
        if item.get('status') == 'submitted':
            raise ValueError('上次生成请求的结果尚未确认。为避免重复计费，已暂停相同请求。')
        if item.get('status') != 'output':
            reference_id = None
            try:
                dur = meta['duration'] if not span else round(span[1]-span[0],3)
                origin = folder/'video.mp4'
                offset = ['-ss',span[0]] if span else []
                if mode == 'image':
                    sheet = ffmpeg('-i',origin,'-frames:v','1','-f','image2pipe','-c:v','mjpeg','pipe:1')
                    ref = {'image':sheet}
                    instruction = f'参考这张照片，创作约 {dur:g} 秒纯器乐配乐。'
                elif mode == 'video':
                    if span:
                        with tempfile.TemporaryDirectory(dir=folder) as tmpdir:
                            cut = Path(tmpdir)/'video.mp4'
                            ffmpeg(*offset,'-i',origin,'-t',dur,'-c:v','libx264','-preset','veryfast','-c:a','aac','-movflags','+faststart',cut)
                            reference_id, url = ark_score.upload_reference(key,cut)
                    else:
                        reference_id, url = ark_score.upload_reference(key,origin)
                    if not url:
                        raise ValueError('方舟未提供可读取的视频地址。请检查 Files 权限或已授权的 TOS 桶，模型尚未收到生成请求。')
                    ref = {'video_url':url}
                    instruction = f'参考整段视频，输出约 {dur:g} 秒纯器乐配乐。'
                else:
                    # Four mid-interval frames, in chronological reading order.
                    sheet = ffmpeg(*offset,'-i',origin,'-vf',f'trim=duration={dur},fps=4/{dur},scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2,tile=2x2','-frames:v','1','-f','image2pipe','-c:v','mjpeg','pipe:1')
                    ref = {'image':sheet}
                    instruction = f'参考图从左上至右下依次展示视频各四分之一段的画面。请创作约 {dur:g} 秒纯器乐配乐。'
                _write(record,{'status':'submitted'})
                try:
                    reply = ark_score.infer(key,instruction+'\n'+prompt,**ref)
                except ark_score.ArkError as exc:
                    if exc.status in (400,401,402,403,404,413,422,429):
                        _write(record,{'status':'rejected','code':exc.code})
                    raise
                protected = base64.b64encode(transform(reply['audio_url'].encode(),False)).decode('ascii')
                item = dict(status='output', download=protected, requestId=reply['request_id'], durationMs=reply['duration_ms'])
                _write(record,item)
            finally:
                if reference_id:
                    try:
                        ark_score.delete_reference(key,reference_id)
                    except ark_score.ArkError:
                        pass  # The upload also sets an expiration date.
        url = transform(base64.b64decode(item['download']),True).decode()
        with tempfile.TemporaryDirectory(dir=folder) as tmpdir:
            wav = Path(tmpdir)/'score.wav'
            ark_score.download(wav,url)
            if span:
                result = mixing.edit(ffmpeg,folder,meta,base,patch=wav,span=span)
            else:
                result = import_track(ident,wav)
        label = '方舟 Seed Audio 1.5' if not span else f'局部生成 · {span[0]:g}–{span[1]:g} 秒'
        result.update(prompt=prompt, referenceMode=mode, providerLabel=label,partial=bool(span),
                      requestId=item['requestId'],durationMs=item['durationMs'])
        _write(record,{'status':'ready','result':result})
        _write(folder/'latest-ark.json',result)
        return result
    finally:
        with _guard:
            _active.discard(token)
