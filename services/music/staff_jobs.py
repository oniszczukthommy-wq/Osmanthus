"""Local, durable score library. Work on snapshots, never an editable project."""
from __future__ import annotations

from studio_paths import TRANSCRIPTION, WORKBENCH
from contextlib import contextmanager
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import wave

from json_compat import read_json_text
from project import ROOT, save_json
from runtime_support import file_lock, media_binary

MAX_BYTES = 150 * 1024 * 1024
MAX_SECONDS = 600
MAX_PENDING = 8
ENGINE = 'staff-v1'
FORMATS = {'.mp3': 'mp3', '.wav': 'wav', '.m4a': 'mov', '.flac': 'flac',
           '.aac': 'aac', '.ogg': 'ogg', '.opus': 'ogg'}
EXPORTS = ('score.pdf', 'score.mid', 'score.musicxml', 'source.mp3', 'piano.mp3')
ACTIVE = ('decoding', 'separating', 'transcribing', 'engraving')
SCRIPT = TRANSCRIPTION / 'staff_pipeline.py'


def _revision(*names):
    """A changed detector invalidates notes; engraving changes need only re-rendering."""
    fingerprint = hashlib.sha256(ENGINE.encode())
    for name in names:
        script = SCRIPT.with_name(name)
        if script.is_file():
            fingerprint.update(script.read_bytes())
    return fingerprint.hexdigest()


def _valid_id(value):
    try:
        return isinstance(value, str) and str(uuid.UUID(value)) == value
    except ValueError:
        return False


def _safe(path):
    """Path is built from a resolved root and validated components only."""
    try:
        if path.resolve(strict=True) == path and path.is_file():
            return path
    except (OSError, RuntimeError):
        pass
    raise ValueError('音频或谱面文件不可用')


def _number(value, label, low, high):
    # URL query options arrive as strings, the JSON endpoint uses numbers.
    if isinstance(value, str) and re.fullmatch(r'-?[0-9]{1,3}', value):
        value = int(value)
    if type(value) is not int or not low <= value <= high:
        raise ValueError(label + '设置无效')
    return value


def _options(body, fallback):
    if not isinstance(body, dict):
        raise ValueError('请核对转谱设置')
    mode = body.get('mode', 'vocal')
    if mode not in ('vocal', 'melody', 'piano'):
        raise ValueError('请选择有效的转谱模式')
    meter = body.get('meter', '4/4')
    if meter not in ('4/4', '3/4', '6/8'):
        raise ValueError('请核对拍号')
    tempo = _number(body.get('bpm', 0), '速度', 0, 220)
    if 0 < tempo < 40:
        raise ValueError('速度需为自动或 40 至 220 BPM')
    transpose = _number(body.get('transpose', 0), '移调', -12, 12)
    title = body.get('title', '')
    if not isinstance(title, str) or len(title.strip()) > 100 or (title.strip() and not title.strip().isprintable()):
        raise ValueError('曲名请填写 100 字以内的单行文字')
    default = ''.join(c for c in str(fallback) if c.isprintable()).strip()[:100]
    return dict(title=title.strip() or default or '未命名乐谱', mode=mode, meter=meter,
                bpm=tempo, transpose=transpose)


def _copy(stream, length, target, *, internal=False):
    # A 10-minute project stem can be a stereo float32 WAV, larger than the upload limit.
    maximum = 256 * 1024 * 1024 if internal else MAX_BYTES
    if type(length) is not int or not 0 < length <= maximum:
        raise ValueError('工程音频大小无效' if internal else '音频文件需大于 0 且不超过 150 MB')
    sha = hashlib.sha256()
    with target.open('xb') as output:
        left = length
        while left:
            chunk = stream.read(min(1024 * 1024, left))
            if not chunk or len(chunk) > left:
                raise ValueError('音频传输不完整，请重新选择')
            sha.update(chunk)
            output.write(chunk)
            left -= len(chunk)
    return sha.hexdigest()


def _snapshot(source, target):
    with _safe(source).open('rb') as stream:
        return _copy(stream, os.fstat(stream.fileno()).st_size, target, internal=True)


def _run(command, timeout, message):
    # The local transcriber and FFmpeg do not need any provider credentials.
    allowed = ('HOME', 'USERPROFILE', 'PATH', 'SystemRoot', 'SYSTEMROOT', 'WINDIR',
               'TEMP', 'TMP', 'TMPDIR', 'LOCALAPPDATA', 'APPDATA', 'PROGRAMDATA',
               'LANG', 'LC_ALL', 'FFMPEG_BIN', 'FFPROBE_BIN', 'TORCH_HOME',
               'XDG_CACHE_HOME', 'HF_HOME', 'FONTCONFIG_PATH', 'FONTCONFIG_FILE', 'MUSIC_SCORE_FONT')
    env = {k: os.environ[k] for k in allowed if k in os.environ}
    env.update({k: os.environ[k] for k in os.environ if k.startswith('OSMANTHUS_STAFF_')
                and not any(key in k for key in ('TOKEN', 'SECRET', 'KEY', 'PASSWORD'))})
    env.update(PYTHONUTF8='1', PYTHONIOENCODING='utf-8')
    child = subprocess.Popen(command, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    try:
        code = child.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        import psutil
        try:
            for process in psutil.Process(child.pid).children(recursive=True):
                try:
                    process.kill()
                except psutil.Error:
                    pass
        except psutil.Error:
            pass
        child.kill()
        child.wait()
        raise ValueError('本地转谱用时过长，请尝试较短的音频') from None
    if code:
        raise ValueError(message)


def _decode(folder, source, preview=True):
    # Select the demuxer explicitly, never let an upload supply a playlist or a URL.
    command = [str(media_binary('ffmpeg')), '-nostdin', '-v', 'error', '-y',
               '-protocol_whitelist', 'file', '-f', FORMATS[source.suffix], '-i', str(_safe(source))]
    audio = ['-map', '0:a:0', '-map_metadata', '-1', '-map_chapters', '-1',
             '-t', str(MAX_SECONDS + 1), '-ac', '2', '-ar', '44100']
    wav = folder / 'analysis.wav'
    command += audio + ['-c:a', 'pcm_s16le', str(wav)]
    if preview:
        command += audio + ['-c:a', 'libmp3lame', '-b:a', '192k', str(folder / 'source.mp3')]
    _run(command, 240, '音频解码失败，请检查文件格式或本机 FFmpeg')
    with wave.open(str(_safe(wav)), 'rb') as decoded:
        duration = decoded.getnframes() / decoded.getframerate()
    if not 1 <= duration <= MAX_SECONDS:
        raise ValueError('请选择 1 秒至 10 分钟的音频')
    return duration


def _pipeline(folder):
    local = WORKBENCH / '.local' / 'staff-env' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    python = os.environ.get('OSMANTHUS_STAFF_PYTHON') or (str(local) if local.is_file() else sys.executable)
    try:
        _run([python, '-X', 'utf8', str(SCRIPT), '--folder', str(folder)], 1800,
             '转谱未完成，请检查本机转谱工具和音频')
    except ValueError:
        if not (folder / 'result.json').exists():
            raise
        failure = json.loads(_safe(folder / 'result.json').read_text(encoding='utf-8'))
        if isinstance(failure, dict) and isinstance(failure.get('error'), str) and failure['error'].strip():
            raise ValueError(failure['error'][:200]) from None
        raise
    return json.loads(_safe(folder / 'result.json').read_text(encoding='utf-8'))


def _music_duration(job):
    # Preserve the complete recording. Only a trusted generated length close to
    # the decoded track can bound the notes engraved at the end of a song.
    if job.get('provider') != 'bailian' and job.get('model') != 'happyshrimp-2.0':
        return None
    usage = job.get('music_usage')
    music = usage.get('output_audio_duration') if isinstance(usage, dict) else None
    total = job.get('duration_seconds')
    if (type(music) in (float, int) and type(total) in (float, int)
            and 1 <= music <= MAX_SECONDS and 0 <= total - music <= 5):
        return music
    return None


def _audio_for_song(root, identifier, workflow, stem_split):
    job = workflow.jobs.get(identifier)
    data = root / 'projects' / identifier / 'data'
    if job is not None:
        if not job.get('download_ready') or job.get('id') != identifier:
            raise ValueError('完整原曲尚未就绪')
        source = root / 'workflow' / 'runs' / identifier / 'complete.mp3'
        return _safe(source), data, job.get('title', ''), _music_duration(job)
    if data.exists():
        project = json.loads(read_json_text(_safe(data / 'project.json')))
        if project.get('id') != identifier:
            raise ValueError('工程编号不匹配')
        title = project.get('title', '')
        if (data.parent / 'upload.json').exists():
            _safe(data.parent / 'upload.json')
            source = stem_split.source(identifier)
            if source.parent != data.parent or source.suffix not in FORMATS:
                raise ValueError('工程原始音频无效')
        else:
            source = data / 'original.wav'
        return _safe(source), data, title, None
    raise ValueError('找不到原曲，请从作品库重新选择')


def _vocal(data, identifier, folder):
    """A full, unmuted vocal from an existing split can skip fresh separation."""
    if not (data / 'project.json').exists() or not (data / 'preparation.json').exists():
        return None
    project = json.loads(read_json_text(_safe(data / 'project.json')))
    meta = json.loads(read_json_text(_safe(data / 'preparation.json')))
    if project.get('id') != identifier or meta.get('project_id') != identifier:
        raise ValueError('人声音轨与工程不匹配')
    variant = project.get('tracks', {}).get('vocals', {}).get('voice_variant', 'original')
    if variant == 'original':
        row = next((r for r in meta.get('tracks', []) if r.get('id') == 'vocals'), None)
        if not row:
            return None
        name = 'vocals.wav'
    else:
        if not isinstance(variant, str) or not re.fullmatch(r'vocal_[a-f0-9]{12}', variant):
            raise ValueError('人声版本无效')
        manifest = json.loads(read_json_text(_safe(data / 'vocal-variants.json')))
        if manifest.get('source_sha256') != meta.get('source_sha256'):
            raise ValueError('人声版本与歌曲不匹配')
        row = next((r for r in manifest.get('variants', []) if r.get('id') == variant), None)
        name = variant + '.wav'
    if not row or row.get('file') != name:
        raise ValueError('请检查工程中选用的人声版本')
    digest = _snapshot(data / name, folder / 'lead.wav')
    if digest != row.get('sha256'):
        raise ValueError('人声音轨已发生变化，请检查原工程')
    return digest


def _files(pages):
    if not isinstance(pages, list) or not 1 <= len(pages) <= 300:
        raise ValueError('未获得完整谱面')
    names = set(EXPORTS)
    for page in pages:
        name = page.get('file') if isinstance(page, dict) else None
        if not isinstance(name, str) or not re.fullmatch(r'page-[0-9]{1,4}\.png', name) or name in names:
            raise ValueError('乐谱分页无效')
        names.add(name)
    return names


def _public_pages(pages):
    _files(pages)

    def numbers(obj, names):
        return {k: obj[k] for k in names if type(obj.get(k)) in (int, float) and math.isfinite(obj[k])}

    return [dict(file=p['file'], **numbers(p, ('start', 'end')), measures=[
        numbers(m, ('number', 'start', 'end', 'x', 'y', 'w', 'h'))
        for m in p.get('measures', []) if isinstance(m, dict)]) for p in pages]


def _verify(folder, result):
    if not isinstance(result, dict):
        raise ValueError('转谱结果无效')
    if result.get('error'):
        raise ValueError(str(result['error'])[:200])
    for key in ('duration', 'tempo', 'note_count'):
        value = result.get(key)
        if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
            raise ValueError('没有提取到可用的音符，请尝试其他转谱模式')
    for name in _files(result.get('pages')):
        if not _safe(folder / name).stat().st_size:
            raise ValueError('乐谱文件不完整，请重新生成')
    return {key: result[key] for key in ('duration', 'tempo', 'note_count', 'key', 'method',
                                         'pages', 'notice') if key in result}


def _transcription(folder):
    """Only reuse the private, unquantized analysis, never the score or its playback."""
    try:
        path = _safe(folder / 'transcription.json')
        with path.open('rb') as src:
            data = src.read(4 * 1024 * 1024 + 1)
        if len(data) > 4 * 1024 * 1024:
            return None
        doc = json.loads(data)
        if (not isinstance(doc, dict) or not isinstance(doc.get('method'), str)
                or not isinstance(doc.get('notes'), list) or not 1 <= len(doc['notes']) <= 12000):
            return None
        return data
    except (ValueError, OSError, RecursionError):
        return None


class StaffJobs:
    def __init__(self, root=ROOT):
        self.root = Path(root).resolve()
        self.directory = self.root / '.local' / 'staff-jobs'
        if self.directory.resolve() != self.directory:
            raise ValueError('本机谱库目录不可用')
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.lock = threading.Lock()
        self.state_io = threading.Lock()
        self.worker = None
        self.slots = threading.BoundedSemaphore(2)
        with self._guard():
            if any(s['stage'] in ('queued', *ACTIVE) for s in self._states()):
                self._kick()

    @contextmanager
    def _guard(self):
        with self.lock, (self.directory / '.queue.lock').open('a') as guard:
            file_lock.flock(guard, file_lock.LOCK_EX)
            yield

    def _save_state(self, folder, state):
        # Polling a job must release its read handle before a Windows rename.
        with self.state_io:
            save_json(folder / 'state.json', state)

    def _read(self, identifier):
        if not _valid_id(identifier):
            raise ValueError('转谱任务编号无效')
        try:
            path = _safe(self.directory / identifier / 'state.json')
            with self.state_io:
                state = json.loads(path.read_text(encoding='utf-8'))
            if (not isinstance(state, dict) or state.get('id') != identifier or
                    state.get('stage') not in ('queued', 'ready', 'error', *ACTIVE)
                    or type(state.get('created_at')) not in (float, int)):
                raise ValueError
            return state
        except (ValueError, OSError):
            raise ValueError('找不到该转谱记录') from None

    def _states(self):
        for path in self.directory.iterdir():
            if _valid_id(path.name):
                try:
                    yield self._read(path.name)
                except ValueError:
                    continue

    def _public(self, state):
        public = {k: state[k] for k in ('id', 'title', 'stage', 'created_at', 'song_id', 'mode',
                                        'bpm', 'meter', 'transpose', 'error', 'duration', 'tempo',
                                        'key', 'note_count', 'method', 'pages', 'notice',
                                        'reused_transcription') if k in state}
        for name in ('error', 'notice', 'key', 'method'):
            value = public.get(name)
            if value is not None and (not isinstance(value, str) or
                                      re.search(r'(?<![\w-])(?:[A-Za-z]:)?[/\\][^ ]+', value)):
                public[name] = '本地转谱未完成，请核对文件和设置' if name == 'error' else ''
        if state['stage'] == 'ready':
            try:
                public['pages'] = _public_pages(state.get('pages'))
            except (ValueError, TypeError):
                public.pop('pages', None)
                public.update(stage='error', error='谱面数据不完整，请重新生成')
        if state['stage'] in ACTIVE:
            try:
                file = _safe(self.directory / state['id'] / 'progress.json')
                stage = json.loads(file.read_text(encoding='utf-8')).get('stage')
                if stage in ACTIVE:
                    public['stage'] = stage
            except (ValueError, OSError, AttributeError):
                pass
        return public

    def list(self):
        return sorted((self._public(s) for s in self._states()), key=lambda s: s['created_at'], reverse=True)

    def read(self, identifier):
        return self._public(self._read(identifier))

    def asset(self, identifier, filename):
        state = self._read(identifier)
        if state['stage'] != 'ready' or filename not in _files(state.get('pages')):
            raise ValueError('找不到该乐谱文件')
        return _safe(self.directory / identifier / filename)

    @contextmanager
    def _staging(self):
        if not self.slots.acquire(blocking=False):
            raise RuntimeError('正在接收音频，请稍后再试')
        try:
            with tempfile.TemporaryDirectory(dir=self.directory) as temp:
                folder = Path(temp) / 'new'
                folder.mkdir()
                yield folder
        except OSError:
            raise ValueError('无法保存音频，请检查文件和本机可用空间') from None
        finally:
            self.slots.release()

    def upload(self, stream, length, filename, options):
        name = Path(str(filename or '').replace('\\', '/').split('/')[-1])
        ext = name.suffix.lower()
        if ext not in FORMATS:
            raise ValueError('请选择 MP3、WAV、M4A、FLAC、AAC、OGG 或 Opus 音频')
        opts = _options(options, name.stem)
        with self._staging() as folder:
            digest = _copy(stream, length, folder / ('input' + ext))
            return self._submit(folder, opts, ext, digest)

    def start(self, body, workflow, stem_split):
        if not isinstance(body, dict) or ('song_id' in body) == ('source_job_id' in body):
            raise ValueError('请选择一首歌曲或一条转谱记录')
        with self._staging() as folder:
            lead = None
            if 'source_job_id' in body:
                old = self._read(body['source_job_id'])
                opts = _options(body, old['title'])
                music_duration = old.get('music_duration')
                song_id, ext = old.get('song_id'), old.get('extension')
                if ext not in FORMATS:
                    raise ValueError('原始音频记录无效')
                previous = self.directory / old['id']
                source = previous / ('input' + ext)
                if opts['mode'] == 'vocal' and old.get('lead_digest'):
                    lead = _snapshot(previous / 'lead.wav', folder / 'lead.wav')
                    if lead != old['lead_digest']:
                        raise ValueError('人声原件已变更，请重新选择')
            else:
                song_id = body['song_id']
                if not _valid_id(song_id):
                    raise ValueError('歌曲编号无效')
                source, project, title, music_duration = _audio_for_song(self.root, song_id, workflow, stem_split)
                opts = _options(body, title)
                ext = source.suffix
                if opts['mode'] == 'vocal':
                    lead = _vocal(project, song_id, folder)
            digest = _snapshot(source, folder / ('input' + ext))
            if 'source_job_id' in body and digest != old.get('digest'):
                raise ValueError('歌曲原件已变更，请重新选择')
            if music_duration is not None:
                opts['music_duration'] = music_duration
            return self._submit(folder, opts, ext, digest, lead, song_id)

    def _submit(self, folder, opts, ext, digest, lead=None, song_id=None):
        options = dict(opts, isolated=bool(lead))
        detector = _revision('staff_transcribe.py')
        renderer = _revision('staff_pipeline.py', 'staff_engrave.py', 'staff_rhythm.py')
        analysis_key = hashlib.sha256(json.dumps([detector, digest, ext, lead, opts['mode']]).encode()).hexdigest()
        key = hashlib.sha256(json.dumps([analysis_key, renderer, song_id, options],
                                        sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        with self._guard():
            pending = 0
            rows = list(self._states())
            for old in rows:
                if old['stage'] == 'error':
                    continue
                if old.get('cache_key') == key:
                    if old['stage'] != 'ready':
                        return self._public(old)
                    try:
                        previous = self.directory / old['id']
                        _safe(previous / ('input' + ext))
                        _verify(previous, old)
                        return self._public(old)
                    except (ValueError, OSError):
                        continue
                if old['stage'] != 'ready':
                    pending += 1
            if pending >= MAX_PENDING:
                raise RuntimeError('转谱队列已满，请等待前面的歌曲完成')
            identifier = str(uuid.uuid4())
            state = dict(opts, id=identifier, stage='queued', created_at=time.time(), extension=ext,
                         song_id=song_id, cache_key=key, digest=digest, lead_digest=lead,
                         analysis_key=analysis_key)
            self._reuse(folder, state, rows)
            save_json(folder / 'options.json', options)
            self._save_state(folder, state)
            folder.rename(self.directory / identifier)
            self._kick()
            return self._public(state)

    def _reuse(self, folder, job, rows):
        key = job.get('analysis_key')
        if not key:
            return
        cached = folder / 'transcription.json'
        if job.get('reused_transcription'):
            existing = _transcription(folder)
            if existing and hashlib.sha256(existing).hexdigest() == job.get('analysis_sha256'):
                return
            job.update(reused_transcription=False, analysis_sha256=None)
        cached.unlink(missing_ok=True)
        for source in rows:
            if (source['stage'] != 'ready' or source.get('analysis_key') != key
                    or not source.get('analysis_sha256')):
                continue
            data = _transcription(self.directory / source['id'])
            if data and hashlib.sha256(data).hexdigest() == source['analysis_sha256']:
                with cached.open('xb') as dest:
                    dest.write(data)
                job.update(reused_transcription=True, analysis_sha256=source['analysis_sha256'])
                return

    def _kick(self):
        # Under the admission lock, including when a worker is becoming idle.
        if self.worker is None or not self.worker.is_alive():
            self.worker = threading.Thread(target=self._drain, name='staff-jobs', daemon=True)
            self.worker.start()

    def _drain(self):
        # The filesystem slot also covers multiple loopback app processes.
        with (self.directory / '.engine.lock').open('a') as engine:
            file_lock.flock(engine, file_lock.LOCK_EX)
            while True:
                with self._guard():
                    rows = list(self._states())
                    for stale in rows:
                        if stale['stage'] in ACTIVE:
                            stale.update(stage='error', error='上次转谱意外中断，可用原曲重新生成')
                            self._save_state(self.directory / stale['id'], stale)
                    job = min((s for s in rows if s['stage'] == 'queued'),
                              key=lambda s: s['created_at'], default=None)
                    if not job:
                        self.worker = None
                        return
                    folder = self.directory / job['id']
                    job['stage'] = 'decoding'
                    self._save_state(folder, job)
                self._process(folder, job, rows)

    def _process(self, folder, job, rows):
        try:
            # Earlier takes can have finished while this one was queued.
            self._reuse(folder, job, rows)
            ext = job['extension']
            if ext not in FORMATS:
                raise ValueError('音频格式无效')
            duration = _decode(folder, folder / ('input' + ext))
            if 'music_duration' in job and not 0 <= duration - job['music_duration'] <= 5:
                job.pop('music_duration')
                options = json.loads(_safe(folder / 'options.json').read_text(encoding='utf-8'))
                options.pop('music_duration', None)
                save_json(folder / 'options.json', options)
            if job.get('lead_digest'):
                vocal_duration = _decode(folder, folder / 'lead.wav', preview=False)
                if abs(vocal_duration - duration) > .2:
                    raise ValueError('人声音轨与原曲时长不一致，请核对工程')
            job.update(stage='transcribing', duration=duration)
            self._save_state(folder, job)
            result = _verify(folder, _pipeline(folder))
            transcription = _transcription(folder)
            if transcription:
                job['analysis_sha256'] = hashlib.sha256(transcription).hexdigest()
            job.update(result, stage='ready')
        except (OSError, wave.Error, EOFError, json.JSONDecodeError, UnicodeError):
            job.update(stage='error', error='无法读取转谱文件，请检查本机工具和音频后重试')
        except ValueError as exc:
            job.update(stage='error', error=str(exc)[:200])
        except Exception:
            job.update(stage='error', error='转谱未完成，可用原曲重试')
        finally:
            try:
                (folder / 'analysis.wav').unlink(missing_ok=True)
            except OSError:
                pass  # Never lose the completed score if a temporary WAV is still locked.
        self._save_state(folder, job)
