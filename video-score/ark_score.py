"""Seed Audio 1.5 on Volcengine Ark (Beijing). Credentials stay on this machine."""
import base64
import http.client
import json
import os
import re
import tempfile
import time
import uuid
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


API = 'https://ark.cn-beijing.volces.com/api/v3'
MODEL = 'doubao-seed-audio-1-5-261128'
MAX_AUDIO = 128 * 1024 * 1024
NETWORK_ERRORS = (URLError, TimeoutError, ConnectionError, http.client.HTTPException)


class ArkError(RuntimeError):
    def __init__(self, message, status=None, code='', request_id=''):
        super().__init__(message)
        self.status = status
        self.code = code
        self.request_id = request_id


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


_http = build_opener(NoRedirect())


def safe_id(value):
    return value if isinstance(value, str) and re.fullmatch(r'[a-zA-Z0-9_.:-]{1,160}', value) else ''


def _message(exc):
    try:
        error = json.loads(exc.read(16384)).get('error') or {}
        code = safe_id(error.get('code', ''))
    except (ValueError, AttributeError, OSError):
        code = ''
    msg = {
        400: '方舟拒绝了输入，请检查参考素材和配乐描述。',
        401: '方舟鉴权失败，请检查后端 API Key。',
        402: '方舟账户余额或可用额度不足。',
        403: '方舟拒绝访问，请检查模型开通状态和凭据权限。',
        404: '方舟未找到这项资源，请检查已开通的模型或参考文件。',
        413: '参考素材超过方舟的大小限制。',
        422: '方舟无法处理这份参考素材或配乐描述。',
        429: '方舟额度或速率达到上限。',
    }.get(exc.code, '方舟暂时无法完成请求。')
    if code:
        msg += f'（{code}）'
    return ArkError(msg, exc.code, code, safe_id(exc.headers.get('X-Request-Id')))


def _api(key, method, route, body=None, content_type=None, timeout=90):
    if not key:
        raise ArkError('本机尚未配置方舟 API Key。')
    headers = {'Authorization': 'Bearer ' + key, 'Accept': 'application/json'}
    if content_type:
        headers['Content-Type'] = content_type
    req = Request(API + route, data=body, headers=headers, method=method)
    try:
        with _http.open(req, timeout=timeout) as resp:
            raw = resp.read(2 * 1024 * 1024 + 1)
            header_id = safe_id(resp.headers.get('X-Request-Id'))
    except HTTPError as exc:
        with exc:
            raise _message(exc) from None
    except NETWORK_ERRORS:
        raise ArkError('与方舟的连接中断，请求结果未知。') from None
    if not raw and method == 'DELETE':
        return {}
    try:
        result = json.loads(raw)
        if not isinstance(result, dict):
            raise ValueError()
    except (UnicodeError, ValueError):
        raise ArkError('方舟响应格式异常。', request_id=header_id) from None
    if header_id:
        result['_request_id'] = header_id
    return result


def _volc_url(url):
    if not isinstance(url, str) or len(url) > 32768 or any(ord(c) <= 32 for c in url):
        return False
    try:
        parts = urlsplit(url)
        host = parts.hostname or ''
        return (parts.scheme == 'https' and not parts.username and not parts.password
                and parts.port in (None, 443) and not parts.fragment
                and host.endswith('.volces.com'))
    except ValueError:
        return False


def _reference_url(record):
    url = record.get('download_url')
    if _volc_url(url):
        return url
    tos = record.get('tos') or {}
    if tos.get('bucket') and tos.get('object_key'):
        return f"tos://{tos['bucket']}/{quote(tos['object_key'].lstrip('/'), safe='/')}"
    return None


def upload_reference(key, path):
    """Return file ID even when the account returns no usable download URL."""
    path = Path(path)
    if not 0 < path.stat().st_size <= 80 * 1024 * 1024:
        raise ValueError('参考视频须小于 80 MB。')
    bucket = os.environ.get('OSMANTHUS_ARK_TOS_BUCKET', '').strip()
    fields = {'purpose': 'user_data' if bucket else 'agent',
              'expire_at': str(int(time.time()) + 86400 + 300)}
    if bucket:
        fields.update({'tos[bucket]': bucket, 'tos[prefix]': 'guihua-score/'})
    boundary = '----Guihua' + uuid.uuid4().hex
    form = bytearray()
    for name, value in fields.items():
        form.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    form.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="clip.mp4"\r\nContent-Type: video/mp4\r\n\r\n'.encode())
    with path.open('rb') as src:
        while block := src.read(256 * 1024):
            form.extend(block)
    form.extend(f'\r\n--{boundary}--\r\n'.encode())
    record = _api(key, 'POST', '/files', form, f'multipart/form-data; boundary={boundary}')
    ident = safe_id(record.get('id'))
    if not ident:
        raise ArkError('方舟未返回参考文件编号。')
    for _ in range(30):
        if record.get('status') != 'processing':
            break
        time.sleep(2)
        try:
            record = _api(key, 'GET', '/files/' + quote(ident, safe=''), timeout=12)
        except ArkError:
            break
    # Ark documents processing files as unavailable even when a URL is present.
    return ident, _reference_url(record) if record.get('status') == 'active' else None


def delete_reference(key, file_id):
    if not safe_id(file_id):
        raise ValueError('无效的方舟文件编号。')
    try:
        _api(key, 'DELETE', '/files/' + quote(file_id, safe=''), timeout=25)
    except ArkError as exc:
        if exc.status != 404:
            raise


def infer(key, prompt, *, image=None, video_url=None):
    if (image is None) == (video_url is None):
        raise ValueError('请选择视频或画面参考。')
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError('请填写配乐描述。')
    content = [{'type': 'text', 'text': prompt.strip()}]
    if image is not None:
        if not isinstance(image, bytes) or not image.startswith(b'\xff\xd8') or len(image) > 10*1024*1024:
            raise ValueError('画面参考需要 10 MB 以内的 JPEG。')
        url = 'data:image/jpeg;base64,' + base64.b64encode(image).decode('ascii')
        content.append({'type': 'image_url', 'image_url': {'url': url}, 'role': 'reference_image'})
    else:
        if not _volc_url(video_url) and not re.fullmatch(r'tos://[a-z0-9.-]+/[^\s?#]+', video_url or ''):
            raise ValueError('请使用方舟返回的参考视频地址。')
        content.append({'type': 'video_url', 'video_url': {'url': video_url}, 'role': 'reference_video'})
    body = json.dumps({'model': MODEL, 'content': content, 'output_format': 'wav',
                       'watermark': True}, ensure_ascii=False).encode('utf-8')
    result = _api(key, 'POST', '/contents/generations', body, 'application/json', timeout=600)
    req_id = safe_id(result.get('id')) or result.get('_request_id', '')
    try:
        url = result['content']['audios'][0]['url']
    except (KeyError, IndexError, TypeError):
        url = None
    if not _volc_url(url):
        raise ArkError('方舟已响应，但未返回可读取的音频地址。', request_id=req_id)
    duration = (result.get('usage') or {}).get('duration_ms')
    return {'audio_url': url, 'request_id': req_id, 'duration_ms': duration if type(duration) is int else None}


def download(path, url):
    """Download an authenticated response's signed artifact without sending the API key."""
    path = Path(path)
    if not _volc_url(url):
        raise ArkError('方舟音频地址无效。')
    for attempt in range(2):
        temp = None
        try:
            with _http.open(Request(url), timeout=90) as resp:
                with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
                    temp = Path(out.name)
                    total = 0
                    while block := resp.read(256*1024):
                        total += len(block)
                        if total > MAX_AUDIO:
                            raise ArkError('方舟音频超过本机导入上限。')
                        out.write(block)
                length = resp.headers.get('Content-Length')
                if not total or (length and length.isdigit() and total != int(length)):
                    raise http.client.IncompleteRead(b'')
            temp.replace(path)
            return
        except HTTPError as exc:
            with exc:
                if exc.code not in (408, 429, 500, 502, 503, 504) or attempt:
                    raise ArkError(f'方舟音频下载失败（HTTP {exc.code}）。', exc.code) from None
        except NETWORK_ERRORS:
            if attempt:
                raise ArkError('方舟已响应，但音频下载中断。') from None
        finally:
            if temp:
                temp.unlink(missing_ok=True)
        time.sleep(1)
