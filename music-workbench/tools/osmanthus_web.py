#!/usr/bin/env python3
"""Portable local music + MV launcher. Run Python with UTF-8 enabled."""
import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
MUSIC = ROOT / 'validation/track-edit-e2e-20261024'
sys.path.insert(0, str(MUSIC))
from runtime_support import load_env, media_binary, venv_python

load_env(ROOT.parent / '.env')
load_env(ROOT / 'validation/.env.local')
if os.environ.get('OSMANTHUS_CONFIG_DIR'):
    config = Path(os.environ['OSMANTHUS_CONFIG_DIR'])
    load_env(config / '.env')
    load_env(config / 'music-workbench/validation/.env.local')
SCORE = Path(os.environ.get('OSMANTHUS_SCORE_DIR', ROOT.parent / 'video-score')).resolve()
SCORE_PORT = int(os.environ.get('MUSIC_SCORE_PORT', '8626'))
MV_DEFAULT = ROOT.parent / 'mv-studio'
if not MV_DEFAULT.is_dir():
    MV_DEFAULT = ROOT.parent / 'ai video/mv-studio'
MV = Path(os.environ.get('OSMANTHUS_MV_DIR', str(MV_DEFAULT))).resolve()
RUNTIME = Path(os.environ.get('OSMANTHUS_RUNTIME_DIR', str(ROOT / '.local/osmanthus-web')))
STATE = RUNTIME / 'services.json'
MUSIC_PORT = int(os.environ.get('MUSIC_EDITOR_PORT', '8603'))
MV_PORT = int(os.environ.get('MUSIC_MV_PORT', '8792'))
BASE = f'http://127.0.0.1:{MUSIC_PORT}'


def read_json(path):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}


def request(route, port=MUSIC_PORT):
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f'http://127.0.0.1:{port}{route}', timeout=3) as response:
            return json.load(response)
    except (OSError, ValueError):
        return None


def ready(kind):
    if kind == 'score':
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f'http://127.0.0.1:{SCORE_PORT}/', timeout=2) as response:
                return b'Osmanthus' in response.read(4096)
        except OSError:
            return False
    data = request('/api/project') if kind == 'music' else request('/api/capabilities', MV_PORT)
    return isinstance(data, dict) and (('tracks' in data and 'revision' in data) if kind == 'music'
        else data.get('kind') == 'local-ai-music-video-workspace')


def listening(port):
    with socket.socket() as connection:
        connection.settimeout(.3)
        return connection.connect_ex(('127.0.0.1', port)) == 0


def node_binary():
    candidates = [os.environ.get('OSMANTHUS_NODE'), shutil.which('node'),
        str(Path.home() / '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node')]
    for candidate in candidates:
        if not candidate or not Path(candidate).is_file():
            continue
        try:
            version = subprocess.check_output([candidate, '--version'], text=True, timeout=5)
            if int(version.strip().lstrip('v').split('.')[0]) >= 22:
                return str(Path(candidate).resolve())
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
    raise RuntimeError('没有找到 Node.js 22+，请安装或用 OSMANTHUS_NODE 指定。')


def python_binary():
    configured = os.environ.get('OSMANTHUS_PYTHON')
    if configured:
        candidate = Path(shutil.which(configured) or configured)
        if not candidate.is_file():
            raise RuntimeError('OSMANTHUS_PYTHON 指定的 Python 不存在')
        return str(candidate.absolute())
    for environment in [ROOT.parent / '.venv', ROOT / 'validation/audio-separation/.venv']:
        candidate = venv_python(environment)
        if candidate.is_file():
            return str(candidate.absolute())
    return sys.executable


def spec(kind):
    if kind == 'score':
        return [python_binary(), '-B', '-X', 'utf8', str(SCORE / 'server.py')], SCORE, SCORE_PORT
    if kind == 'mv':
        if not (MV / 'server.mjs').is_file():
            raise RuntimeError('未找到视频源码，请重新下载完整仓库。')
        return [node_binary(), str(MV / 'server.mjs')], MV, MV_PORT
    return [python_binary(), '-X', 'utf8', str(MUSIC / 'server.py')], MUSIC, MUSIC_PORT


def save(state):
    RUNTIME.mkdir(parents=True, exist_ok=True)
    temporary = STATE.with_suffix('.tmp')
    temporary.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding='utf-8')
    temporary.replace(STATE)


def start_service(kind, state):
    import psutil
    if ready(kind):
        print({'music':'音乐','mv':'MV','score':'智能配乐'}[kind] + '服务已在运行。')
        return
    command, directory, port = spec(kind)
    if listening(port):
        raise RuntimeError(f'端口 {port} 已被占用，未停止其他程序。')
    env = dict(os.environ, MUSIC_EDITOR_PORT=str(MUSIC_PORT), MUSIC_MV_PORT=str(MV_PORT),
               PORT=str(MV_PORT), MUSIC_BASE_URL=BASE, PYTHONUTF8='1', PYTHONIOENCODING='utf-8',
               FFMPEG_BIN=str(media_binary('ffmpeg')), FFPROBE_BIN=str(media_binary('ffprobe')))
    if kind != 'music':
        for private_key in ('BAILIAN_MUSIC_API_KEY', 'BAILIAN_MUSIC_WORKSPACE_ID'):
            env.pop(private_key, None)
    if kind != 'mv':
        for private_key in ('MV_SCORE_ARK_KEY', 'MV_SCORE_BAILIAN_KEY'):
            env.pop(private_key, None)
    if (MV / '.env').is_file():
        env.setdefault('MV_ENV_FILE', str(MV / '.env'))
    RUNTIME.mkdir(parents=True, exist_ok=True)
    env.update(PYTHONDONTWRITEBYTECODE='1', TEMP=str(RUNTIME), TMP=str(RUNTIME))
    if kind == 'score':
        # The independent media worker loads its own local settings.
        env.pop('MV_CREW_BAILIAN_KEY', None)
        env['MUSIC_SCORE_PORT'] = str(SCORE_PORT)
        env['OSMANTHUS_SCENE_LIBRARY'] = str(MUSIC)
        for key in ('DEEPSEEK_API_KEY','YINCHAO_API_KEY','MUREKA_API_KEY','MUREKA_CN_API_KEY','DASHSCOPE_API_KEY'):
            env.pop(key, None)
    process_options = {'creationflags':subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS} if os.name == 'nt' else {'start_new_session':True}
    with (RUNTIME / (kind + '.log')).open('ab') as log:
        child = subprocess.Popen(command, cwd=directory, env=env, stdin=subprocess.DEVNULL,
                                 stdout=log, stderr=subprocess.STDOUT, **process_options)
    state[kind] = {'pid':child.pid, 'created':psutil.Process(child.pid).create_time(),
                   'command':command, 'cwd':str(directory), 'port':port}
    save(state)
    for _ in range(120):
        if ready(kind):
            print({'music':'音乐','mv':'MV','score':'智能配乐'}[kind] + '服务已就绪。')
            return
        if child.poll() is not None:
            raise RuntimeError(f'{kind} 启动失败，日志：{RUNTIME / (kind + ".log")}')
        time.sleep(.3)
    raise RuntimeError(f'{kind} 启动超时，日志：{RUNTIME / (kind + ".log")}')


def stop_service(kind, state):
    import psutil
    record = state.get(kind)
    if not record:
        return
    try:
        process = psutil.Process(record['pid'])
        normal = lambda value:os.path.normcase(os.path.abspath(value)) if os.path.isabs(value) else value
        actual, expected = process.cmdline(), record['command']
        if ('created' in record and abs(process.create_time()-record['created'])>.01) or len(actual)!=len(expected) or any(normal(a)!=normal(b) for a,b in zip(actual,expected)):
            raise RuntimeError(f'{kind} 进程标识已变化，未停止其他程序。')
        process.terminate()
        try:
            process.wait(timeout=6)
        except psutil.TimeoutExpired as exc:
            raise RuntimeError(f'{kind} 尚未停止，已保留进程记录。') from exc
    except psutil.NoSuchProcess:
        pass
    state.pop(kind, None)
    save(state)


def doctor():
    issues=[]
    for name in ['ffmpeg','ffprobe','curl']:
        binary = str(media_binary(name)) if name!='curl' else shutil.which('curl')
        try:
            subprocess.run([binary,'-version' if name!='curl' else '--version'],check=True,capture_output=True,timeout=8)
            if name == 'ffmpeg':
                listing = subprocess.check_output(
                    [binary, '-hide_banner', '-encoders'], timeout=10, stderr=subprocess.STDOUT,
                    text=True, encoding='utf-8', errors='replace',
                )
                codecs = {row.split()[1] for row in listing.splitlines() if len(row.split()) >= 2}
                missing = sorted({'libx264', 'aac', 'libmp3lame'} - codecs)
                if missing:
                    issues.append('FFmpeg 缺少编码器 ' + ', '.join(missing) + '，请安装含这些编码器的完整版本')
                    continue
            print(f'{name}: OK')
        except (OSError,TypeError,subprocess.SubprocessError):
            issues.append(f'没有可用的 {name}')
    try:
        print('Node.js: '+node_binary())
    except RuntimeError as exc:
        issues.append(str(exc))
    try:
        subprocess.run([python_binary(), '-X', 'utf8', '-c',
                        'import numpy,soundfile,mido,psutil; from PIL import Image, ImageFont; from runtime_support import file_lock'],
                       cwd=MUSIC, check=True, capture_output=True, timeout=15)
        print('Python 基础依赖: OK')
    except (RuntimeError, OSError, subprocess.SubprocessError):
        issues.append('Python 基础依赖不完整，请运行 Setup-Windows.cmd 或 bash scripts/osmanthus.sh setup')
    print('模型配置: '+', '.join(f'{key}='+('已配置' if os.environ.get(key) else '未配置') for key in ['DEEPSEEK_API_KEY','BAILIAN_MUSIC_API_KEY','BAILIAN_MUSIC_WORKSPACE_ID','YINCHAO_API_KEY','MUREKA_API_KEY','MUREKA_CN_API_KEY','DASHSCOPE_API_KEY']))
    for issue in issues:print(issue,file=sys.stderr)
    return 1 if issues else 0


def main():
    parser=argparse.ArgumentParser(description='Osmanthus 本机 Web 工作台')
    parser.add_argument('action',choices=('start','status','stop','doctor'),nargs='?',default='start')
    parser.add_argument('--open',action='store_true')
    args=parser.parse_args();state=read_json(STATE)
    if args.action=='doctor':return doctor()
    if args.action=='start':
        for kind in ('music','mv','score'):
            start_service(kind,state)
        print(f'\nOsmanthus 网页：{BASE}/\nMV：{BASE}/mv/\n视频配乐：{BASE}/video-scoring')
        if args.open:webbrowser.open(BASE+'/')
    elif args.action=='status':
        result={'url':BASE+'/', 'music_ready':ready('music'), 'mv_ready':ready('mv'),'score_ready':ready('score')}
        print(json.dumps(result,ensure_ascii=False,indent=2))
        return 0 if result['music_ready'] and result['mv_ready'] and result['score_ready'] else 1
    else:
        for kind in ('score','mv','music'):stop_service(kind,state)
        print('已停止本启动器记录的服务；歌曲与工程仍保留。')
    return 0


if __name__=='__main__':
    try:sys.exit(main())
    except (RuntimeError,OSError,ImportError) as error:
        print(str(error),file=sys.stderr);sys.exit(1)
