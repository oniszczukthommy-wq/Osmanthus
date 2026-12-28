"""Small provider transport shared by the song generator and stream receiver."""
from studio_paths import VALIDATION
import json
import os
from pathlib import Path
import shutil
import urllib.error
import urllib.parse
import urllib.request
from contextlib import nullcontext
from runtime_support import load_env as read_env
from paid_usage import paid_call
from provider_errors import http_failure


def load_env():
    read_env(VALIDATION / '.env.local')


def request_json(url, key, payload=None, timeout=60):
    if not key:
        raise ValueError('请先配置自己的模型 API Key')
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        # This transport's only POST is a new YinChao song. Queries/downloads
        # remain available when the host's new-generation allowance is spent.
        with paid_call('song') if payload is not None else nullcontext():
            # A reference upload is part of a single reserved song attempt.
            # The lazy builder cannot send audio before the quota check.
            body = payload() if callable(payload) else payload
            request = urllib.request.Request(url,
                data=json.dumps(body, ensure_ascii=False).encode('utf-8') if body is not None else None,
                headers={'Content-Type': 'application/json'},
                method='POST' if body is not None else 'GET')
            request.add_unredirected_header('Authorization', f'Bearer {key}')
            with opener.open(request, timeout=timeout) as response:
                return json.load(response)
    except urllib.error.HTTPError as error:
        # Provider bodies may contain user data or credentials. Do not expose or
        # persist them in the job's user-visible status.
        raise RuntimeError(http_failure(error.code, 'music', submission=payload is not None)) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        if payload is None:
            raise  # Polling uses bounded retries for transient connection errors.
        raise RuntimeError('音乐服务连接中断，提交结果尚未确认；请先查看原任务状态，系统不会自动重发。') from None


def download(url, path):
    if urllib.parse.urlparse(url).scheme not in ('https', 'http'):
        raise ValueError('音频地址必须使用 HTTP(S)')
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix('.download')
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(url, timeout=120) as response, temporary.open('wb') as output:
            shutil.copyfileobj(response, output)
        if temporary.stat().st_size < 10000:
            raise ValueError('下载的音频文件不完整，原生成任务已保留')
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
