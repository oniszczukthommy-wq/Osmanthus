"""Local, non-destructive song versions, captions and short-video exports."""

from __future__ import annotations

from studio_paths import WEB
import io
import json
import math
import os
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import unquote

import numpy as np
import soundfile as sf

from media_paths import media_file
from mv_bridge import atomic, attach_metadata_fingerprint, digest, valid_id
from runtime_support import media_binary

MIB = 1024 * 1024
FORMATS = ('.mp4', '.mov', '.webm', '.jpg', '.jpeg', '.png', '.webp')
SECTIONS = ('前奏', '主歌', '预副歌', '副歌', '间奏', '桥段', '尾奏', '未分段')
NAMES = dict(zip(('intro', 'verse', 'pre_chorus', 'chorus', 'instrumental', 'bridge', 'outro'), SECTIONS))


def number(v):
    if isinstance(v, bool) or not isinstance(v, (float, int)) or not math.isfinite(v):
        raise ValueError('请填写有效的时间或数值')
    return round(v, 4)


def checked_lines(rows, duration):
    if not isinstance(rows, list) or len(rows) > 400:
        raise ValueError('歌词最多 400 行')
    result = []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get('text'), str):
            raise ValueError('歌词格式无效')
        a, b, text = number(row['start']), number(row['end']), row['text'].strip()
        if not (0 <= a < b <= duration + 0.001 and (not result or a >= result[-1]['end'])):
            raise ValueError(f'第 {len(result) + 1} 行时间重叠、倒置或超出歌曲范围')
        if not text or len(text) > 300 or '\n' in text or '\r' in text or '\x00' in text:
            raise ValueError('每行歌词须为 1 至 300 个字')
        label = row.get('section') or '未分段'
        if label not in SECTIONS:
            raise ValueError('未知的歌曲段落')
        result.append(dict(start=a, end=min(b, duration), text=text, section=label))
    if sum(len(x['text']) + 1 for x in result) > 12000:
        raise ValueError('歌词总长不能超过 12000 字')
    return result


def initial_lines(meta, duration):
    from sections import tag_name

    tagged, label = [], '未分段'
    for raw in str(meta.get('lyrics') or '').splitlines():
        text = raw.strip()
        if text.startswith('['):
            label = NAMES.get(tag_name(text.strip('[]')), '未分段')
        elif text:
            tagged.append((text, label))
    rows = []
    for i, line in enumerate(meta.get('timed_lyrics') or []):
        text = str(line.get('text') or '').strip()
        a, b = line.get('start', line.get('start_seconds')), line.get('end', line.get('end_seconds'))
        if not text or not isinstance(a, (int, float)) or not isinstance(b, (int, float)):
            continue
        start, end = max(a, rows[-1]['end'] if rows else 0), min(b, duration)
        if start >= end:
            continue
        part = tagged[i][1] if i < len(tagged) and tagged[i][0] == text else '未分段'
        rows.append(dict(start=start, end=end, text=text, section=part))
    return checked_lines(rows, duration)


def replace_lines(rows, start, end, lyrics):
    """Keep clocks when line counts match. Never synthesize a word alignment."""
    words = [x.strip() for x in lyrics.splitlines() if x.strip() and not x.startswith('[')]
    if not words:
        return rows
    affected = [x for x in rows if x['start'] < end and x['end'] > start]
    if len(words) == len(affected):
        new = [dict(x, text=t) for x, t in zip(affected, words)]
    else:
        new = [
            dict(
                start=min(start, affected[0]['start']) if affected else start,
                end=max(end, affected[-1]['end']) if affected else end,
                text=' '.join(words),
                section=affected[0]['section'] if affected else '未分段',
            )
        ]
    return [x for x in rows if x['end'] <= start] + new + [x for x in rows if x['start'] >= end]


def value_id(value):
    if not valid_id(value):
        raise ValueError('无效的记录标识')
    return value


def wav_info(file):
    try:
        info = sf.info(file)
    except (RuntimeError, OSError):
        raise ValueError('请导入有效的 WAV、FLAC 或 MP3 文件') from None
    if info.format not in ('WAV', 'WAVEX', 'FLAC', 'MP3', 'MPEG') or info.channels not in (1, 2):
        raise ValueError('仅支持单声道或双声道的 WAV、FLAC、MP3')
    if not (8000 <= info.samplerate <= 96000 and 0.1 <= info.duration <= 1200):
        raise ValueError('仅支持 0.1 秒至 20 分钟、采样率 8 至 96 kHz 的音频')
    return round(info.duration, 4)


def safe_media(path):
    # Require a real image/video container rather than probing playlists.
    with path.open('rb') as f:
        header = f.read(32)
    if path.suffix in ('.png', '.jpeg', '.jpg', '.webp'):
        from PIL import Image

        try:
            with Image.open(path) as im:
                if im.format not in ('JPEG', 'PNG', 'WEBP') or im.width * im.height > 32_000_000:
                    raise ValueError('图片格式或尺寸不支持')
                im.verify()
        except (OSError, Image.DecompressionBombError):
            raise ValueError('图片无法读取') from None
    else:
        if header[4:8] != b'ftyp' and not header.startswith(b'\x1aE\xdf\xa3'):
            raise ValueError('请使用 MP4、MOV 或 WebM 视频')
        probe = subprocess.run(
            [
                str(media_binary('ffprobe')),
                '-v',
                'error',
                '-protocol_whitelist',
                'file',
                '-select_streams',
                'v:0',
                '-show_entries',
                'stream=width,height',
                '-of',
                'csv=p=0',
                str(path),
            ],
            capture_output=True,
            timeout=20,
        )
        if probe.returncode or not probe.stdout.strip():
            raise ValueError('素材中没有可读取的视频轨')


class Refine:
    def __init__(self, root, resolve_song, handoffs):
        self.root = Path(root) / '.local' / 'song-edits'
        self.resolve_song = resolve_song
        self.handoffs = handoffs
        self.lock = threading.RLock()
        self.render_slot = threading.BoundedSemaphore(1)
        self.live = set()

    def folder(self, key):
        p = self.root / value_id(key)
        if p.is_symlink():
            raise ValueError('精修目录无效')
        return p

    def read(self, key):
        file = self.folder(key) / 'edit.json'
        if not file.is_file():
            raise ValueError('找不到该精修工程')
        return json.loads(file.read_text(encoding='utf-8'))

    def save(self, state):
        state['revision'] += 1
        state['updated'] = time.time()
        atomic(self.folder(state['id']) / 'edit.json', state)

    def check(self, key, revision):
        s = self.read(key)
        if str(s['revision']) != str(revision):
            raise RuntimeError('工程已在其他页面更新，请刷新后再编辑')
        return s

    def library(self):
        songs = []
        for p in self.root.glob('*/edit.json'):
            try:
                state = self.read(p.parent.name)
                songs.append(
                    {k: state[k] for k in ('id', 'title', 'duration', 'updated', 'origin', 'fingerprint')}
                )
            except (ValueError, OSError, KeyError):
                continue
        return sorted(songs, key=lambda x: -x['updated'])

    def create(self, data=None, name='', origin=None):
        meta = self.resolve_song(value_id(origin)) if origin else {}
        signature = str(meta.get('fingerprint') or '')
        key = str(uuid.uuid5(uuid.NAMESPACE_URL, origin + signature) if origin else uuid.uuid4())
        folder = self.folder(key)
        self.root.mkdir(parents=True, exist_ok=True)
        with self.lock:
            if (folder / 'edit.json').is_file():
                return key
            stage = self.root / ('.new-' + str(uuid.uuid4()))
            stage.mkdir()
            try:
                path = stage / 'original.wav'
                if data is not None:
                    reader = io.BytesIO(data)
                    wav_info(reader)
                    reader.seek(0)
                elif meta.get('snapshot') is not None:
                    snap = meta['snapshot']
                    mix = snap.mix()
                    if not np.isfinite(mix).all() or np.max(np.abs(mix)) > 1:
                        raise ValueError('混音超出范围，请先降低音量')
                    sf.write(path, mix, snap.sr, subtype='FLOAT')
                    reader = None
                else:
                    reader = meta['audio_file']
                    wav_info(reader)
                if reader is not None:
                    with (
                        sf.SoundFile(reader) as src,
                        sf.SoundFile(path, 'w', src.samplerate, src.channels, subtype='FLOAT') as dst,
                    ):
                        # Some MP3s have no frame index. libsndfile estimates
                        # their size including metadata, and blocks() can emit
                        # stale buffer contents past EOF. Write decoded frames only.
                        while True:
                            block = src.read(65536, dtype='float32', always_2d=True)
                            if not len(block):
                                break
                            if dst.tell() + len(block) > src.samplerate * 1200:
                                raise ValueError('歌曲时长不能超过 20 分钟')
                            if not np.isfinite(block).all():
                                raise ValueError('音频含无效采样')
                            dst.write(block)
                            if len(block) < 65536:
                                break
                duration = wav_info(path)
                from refine_structure import suggest, parse_lrc

                lines = initial_lines(meta, duration)
                if not lines and meta.get('lyrics'):
                    try:
                        lines = parse_lrc(meta['lyrics'], duration)
                    except ValueError:
                        pass
                lines = checked_lines(suggest(lines), duration)
                title = str(meta.get('title') or Path(name).stem or '未命名歌曲').strip()[:100]
                state = dict(
                    id=key,
                    title=title,
                    origin=origin,
                    fingerprint=signature,
                    revision=0,
                    updated=time.time(),
                    duration=duration,
                    active='original',
                    lines=lines,
                    original_text=str(meta.get('lyrics') or '')[:12000],
                    allow_source_lyrics=not lines,
                    versions={},
                    media=[],
                    jobs=[],
                    handoffs={},
                )
                atomic(stage / 'edit.json', state)
                stage.rename(folder)
            finally:
                shutil.rmtree(stage, ignore_errors=True)
        return key

    def audio(self, s, version=None):
        version = version or s['active']
        directory = self.folder(s['id'])
        if version == 'original':
            return media_file(directory, 'original.wav', ('.wav',))
        import p0_takes

        item = s['versions'].get(value_id(version))
        if not item or item['status'] != 'ready':
            raise ValueError('候选还未就绪')
        if item['provider'] == 'workshop':
            return media_file(directory / 'workshop' / version, 'mix.wav', ('.wav',))
        return Path(p0_takes.take_path(directory / 'takes' / item['base'], version))

    def state(self, key):
        import p0_takes

        with self.lock:
            s = self.read(key)
            s['capabilities'] = p0_takes.capabilities()
            s['versions'] = [
                {
                    k: v
                    for k, v in item.items()
                    if k
                    in (
                        'id',
                        'status',
                        'start',
                        'end',
                        'base',
                        'provider',
                        'lyrics',
                        'created_at',
                        'error',
                        'label',
                        'warning',
                        'provider_original',
                        'watermarked',
                        'region',
                        'duration',
                        'operation',
                    )
                }
                for item in s['versions'].values()
            ]
            s['handoffs'] = {k: v['version'] for k, v in s['handoffs'].items()}
            s['jobs'] = [self.job(key, j) for j in s['jobs'][-20:]]
            return s

    def take(self, key, body, data=None, polling=False):
        import p0_takes

        req = value_id(body['request_id'])
        with self.lock:
            s = self.check(key, body['revision'])
            item = s['versions'].get(req)
            if item and not polling:
                return
            if polling:
                if not item:
                    raise ValueError('找不到这个请求')
                if item['status'] in ('ready', 'review'):
                    return
                base = item['base']
            else:
                base = s['active']
                a, b = number(body['start']), number(body['end'])
                if not 0 <= a < b <= s['duration']:
                    raise ValueError('请重新选择片段')
                lyrics = body.get('lyrics', '')
                if not isinstance(lyrics, str) or len(lyrics) > 3000:
                    raise ValueError('替换歌词过长')
                lines = checked_lines(replace_lines(s['lines'], a, b, lyrics), s['duration'])
                item = dict(
                    id=req,
                    base=base,
                    start=a,
                    end=b,
                    lyrics=lyrics,
                    lines=lines,
                    provider='local' if data is not None else 'mureka',
                    duration=s['duration'],
                    status='pending',
                    label='版本 ' + str(len(s['versions']) + 1),
                    created_at=time.time(),
                )
                if data is None:
                    cap = p0_takes.capabilities()
                    if body.get('confirmed') is not True or not cap['mureka']:
                        raise ValueError('需启用 Mureka 并单独确认本次付费操作')
                    region = cap.get('region', 'international')
                    if body.get('region', 'international') != region:
                        raise ValueError('服务区域已变化，请刷新后重新核对')
                    item['region'] = region
                s['versions'][req] = item
                self.save(s)
            directory = self.folder(key) / 'takes' / base
            source = self.audio(s, base)
        try:
            if polling:
                if item['provider'] == 'local':
                    result = next((x for x in p0_takes.list_takes(directory) if x['id'] == req), None)
                    if not result:
                        raise ValueError('上次本地替换中断，请重新导入片段')
                else:
                    result = p0_takes.poll_mureka(directory, source, req)
            elif data is not None:
                result = p0_takes.create_local(directory, source, a, b, lyrics, data, req)
            else:
                result = p0_takes.submit_mureka(directory, source, a, b, lyrics, req, True)
            status = result['status']
            error = str(result.get('error') or '')[:250]
        except Exception as exc:
            status = 'error' if item['provider'] == 'local' or isinstance(exc, ValueError) else 'unknown'
            error = str(exc)[:200] if isinstance(exc, ValueError) else '处理未完成，请检查配置及任务状态'
        with self.lock:
            s = self.read(key)
            if s['versions'][req]['status'] not in ('ready', 'review'):
                s['versions'][req].update(status=status, error=error)
                if status in ('ready', 'review') and item['provider'] == 'mureka':
                    keys = ('region', 'provider_original', 'watermarked', 'warning')
                    s['versions'][req].update({k: result.get(k) for k in keys if k in result})
                    for extra in p0_takes.list_takes(directory):
                        if (
                            extra.get('parent_id') == req
                            and extra['id'] not in s['versions']
                            and extra['status'] in ('ready', 'review')
                        ):
                            s['versions'][extra['id']] = dict(
                                s['versions'][req],
                                id=extra['id'],
                                status=extra['status'],
                                error=extra.get('error') or '',
                                **{k: extra.get(k) for k in keys},
                                label='版本 ' + str(len(s['versions']) + 1),
                            )
                self.save(s)

    def update(self, key, body):
        with self.lock:
            s = self.check(key, body['revision'])
            if 'active' in body:
                version = body['active']
                if version != 'original':
                    value_id(version)
                self.audio(s, version)
                if version != s['active']:
                    if s['active'] == 'original':
                        s['original_lines'] = s['lines']
                        s['original_allow_source_lyrics'] = s.get('allow_source_lyrics', not s['lines'])
                    else:
                        s['versions'][s['active']]['lines'] = s['lines']
                        s['versions'][s['active']]['allow_source_lyrics'] = s.get(
                            'allow_source_lyrics', False
                        )
                    s['active'] = version
                    original = s.setdefault('original_duration', s['duration'])
                    s['duration'] = s['versions'].get(version, {}).get('duration', original)
                    s['allow_source_lyrics'] = (
                        s.get('original_allow_source_lyrics', False)
                        if version == 'original'
                        else s['versions'][version].get('allow_source_lyrics', False)
                    )
                    s['lines'] = (
                        s.get('original_lines', [])
                        if version == 'original'
                        else s['versions'][version]['lines']
                    )
            else:
                s['lines'] = checked_lines(body['lines'], s['duration'])
                s['allow_source_lyrics'] = False
            self.save(s)

    def add_media(self, key, rev, filename, data):
        ext = Path(filename).suffix.lower()
        if ext not in FORMATS:
            raise ValueError('请使用图片或 MP4、MOV、WebM 视频')
        name = str(uuid.uuid4()) + ext
        directory = self.folder(key) / 'media'
        with self.lock:
            self.check(key, rev)
        directory.mkdir(exist_ok=True)
        target = directory / name
        try:
            target.write_bytes(data)
            safe_media(target)
            with self.lock:
                s = self.check(key, rev)
                if len(s['media']) >= 32:
                    raise ValueError('每首歌曲最多保留 32 个素材')
                s['media'].append(dict(id=name, name=Path(filename).name[:100]))
                self.save(s)
        except Exception:
            target.unlink(missing_ok=True)
            raise

    def job(self, key, jid):
        file = self.folder(key) / 'exports' / value_id(jid) / 'status.json'
        j = json.loads(file.read_text(encoding='utf-8'))
        if j['status'] == 'running' and jid not in self.live:
            j.update(status='error', message='上次导出中断，可重新导出')
        return j

    def render(self, key, body):
        import p0_shorts

        with self.lock:
            s = self.check(key, body['revision'])
            start, end = number(body['start']), number(body['end'])
            if not 0 <= start < end <= s['duration']:
                raise ValueError('无效的剪辑范围')
            if body.get('mode') not in ('lyrics', 'clips'):
                raise ValueError('请先选择导出类型')
            variants = ('lyrics',) if body.get('mode') == 'lyrics' else ('fast', 'slow')
            if variants == ('lyrics',) and not any(r['start'] < end and r['end'] > start for r in s['lines']):
                raise ValueError('请先完成歌词同步或选择有歌词的片段')
            chosen = body.get('media', [])
            if (
                not isinstance(chosen, list)
                or len(chosen) > 32
                or any(not isinstance(x, str) for x in chosen)
                or len(set(chosen)) != len(chosen)
                or not set(chosen).issubset({x['id'] for x in s['media']})
            ):
                raise ValueError('只能使用本工程素材')
            pin = body.get('pin')
            if pin is not None:
                if variants == ('lyrics',):
                    raise ValueError('全曲歌词视频不使用固定镜头')
                p0_shorts.pin_frames(pin, len(chosen), end - start)
            paths = [media_file(self.folder(key) / 'media', x, FORMATS) for x in chosen]
            bpm = number(body['bpm']) if body.get('bpm') is not None else None
            if bpm is not None and not 30 <= bpm <= 300:
                raise ValueError('速度需在 30 至 300 BPM 之间')
            src = self.audio(s)
            jid = str(uuid.uuid4())
            out = self.folder(key) / 'exports' / jid
            if not self.render_slot.acquire(blocking=False):
                raise RuntimeError('已有短片正在导出，请稍后重试')
            job = dict(
                id=jid,
                version=s['active'],
                start=start,
                end=end,
                status='running',
                media=chosen,
                pin=pin,
                mode=body['mode'],
                progress=0,
                message='正在分析歌曲',
                files=[],
            )

            def write():
                atomic(out / 'status.json', job)

            def progress(fraction, message):
                job.update(progress=round(float(fraction), 3), message=message)
                write()

            def worker():
                try:
                    results = p0_shorts.render_shorts(
                        src,
                        start,
                        end,
                        s['lines'],
                        paths,
                        out,
                        bpm=bpm,
                        variants=variants,
                        pin=pin,
                        progress=progress,
                    )
                    files = []
                    for item in results:
                        path = Path(item['path'])
                        if path.resolve() != media_file(out, path.name, ('.mp4',)):
                            raise ValueError('成片校验未通过')
                        files.append(
                            dict(name=path.name, variant=item['variant'], cuts=item.get('cut_count'))
                        )
                    job.update(status='ready', progress=1, message='导出完成', files=files)
                except Exception as exc:
                    job.update(
                        status='error',
                        message=str(exc)[:170]
                        if isinstance(exc, ValueError)
                        else '导出失败，请检查素材、FFmpeg 或本机字体',
                    )
                finally:
                    try:
                        write()
                    finally:
                        self.live.discard(jid)
                        self.render_slot.release()

            try:
                out.mkdir(parents=True)
                self.live.add(jid)
                write()
                s['jobs'].append(jid)
                self.save(s)
                threading.Thread(target=worker, daemon=True).start()
            except Exception:
                self.live.discard(jid)
                self.render_slot.release()
                raise
            return jid

    def handoff(self, key, body):
        with self.lock:
            s = self.check(key, body['revision'])
            source = self.audio(s)
            song_id = s['origin'] or key
            sign = digest(source)
            rev = s['revision']
            info = dict(
                project_id=song_id,
                title=s['title'],
                fingerprint=sign,
                source_kind='current_mix',
                revision=rev,
                duration=s['duration'],
                timed_lyrics=s['lines'],
                style='',
                cover_url=None,
                lyrics='\n'.join(x['text'] for x in s['lines'])
                or (s['original_text'] if s.get('allow_source_lyrics', s['active'] == 'original') else ''),
            )
            info = attach_metadata_fingerprint(info)
            identifier = str(
                uuid.uuid5(uuid.NAMESPACE_URL, key + sign + info['metadata_fingerprint'] + str(rev))
            )
            mp3 = self.folder(key) / (sign + '.mp3')
        if not mp3.exists():
            temp = mp3.with_name(str(uuid.uuid4()) + '.mp3')
            try:
                subprocess.run(
                    [
                        str(media_binary('ffmpeg')),
                        '-nostdin',
                        '-v',
                        'error',
                        '-i',
                        str(source),
                        '-codec:a',
                        'libmp3lame',
                        '-b:a',
                        '256k',
                        str(temp),
                    ],
                    timeout=180,
                    check=True,
                    capture_output=True,
                )
                os.replace(temp, mp3)
            finally:
                temp.unlink(missing_ok=True)
        result = self.handoffs.create(
            dict(request_id=identifier, **info), lambda intent: dict(info, audio_file=mp3)
        )
        with self.lock:
            s = self.check(key, rev)
            s['handoffs'][identifier] = {'version': s['active']}
            atomic(self.folder(key) / 'edit.json', s)
        return result


def waveform(path):
    """Bound memory for long tracks and keep isolated transients visible."""
    parts = []
    with sf.SoundFile(path) as f:
        step = max(1, math.ceil(len(f) / 2400))
        for block in f.blocks(blocksize=step * 64, dtype='float32', always_2d=True):
            samples = np.abs(block).max(axis=1)
            parts.extend(np.maximum.reduceat(samples, np.arange(0, len(samples), step)).tolist())
    return [round(x, 4) for x in parts]


def request_body(h, action):
    limit = {'import': 150, 'media': 100, 'local': 31}.get(action, 1) * MIB
    length = int(h.headers.get('Content-Length', 0))
    if not 0 < length <= limit:
        h.close_connection = True
        raise ValueError(f'文件或请求为空，或超过 {limit // MIB} MB')
    raw = h.rfile.read(length)
    if len(raw) != length:
        raise ValueError('上传不完整，请重试')
    if action in ('import', 'media'):
        return {
            'name': unquote(h.headers.get('X-File-Name', ''))[:500],
            'revision': h.headers.get('X-Revision', ''),
        }, raw
    audio = None
    if action == 'local':
        # UTF-8 JSON on the first line keeps lyric content out of HTTP logs.
        raw, sep, audio = raw.partition(b'\n')
        if not sep or len(raw) > 65536 or not audio or len(audio) > 30 * MIB:
            raise ValueError('请提供有效的替换片段，最大 30 MB')
    body = json.loads(raw)
    if not isinstance(body, dict):
        raise ValueError('请求格式错误')
    return body, audio


def handle(h, store, path, post=False):
    try:
        if not post and path in ('/refine', '/refine.js', '/refine-mv.js', '/refine.css'):
            return h.serve(WEB / ('refine.html' if path == '/refine' else path[1:]))
        if not post and path == '/api/refine':
            return h.json(200, {'songs': store.library()})
        parts = path.removeprefix('/api/refine/').split('/')
        if post:
            # Custom header prevents other origins posting a form to the loopback service.
            if h.headers.get('X-Osmanthus-Edit') != '1' or h.headers.get('Sec-Fetch-Site') in (
                'cross-site',
                'same-site',
            ):
                h.close_connection = True
                return h.json(403, {'error': '请从桂花编辑器提交'})
            action = parts[-1]
            body, data = request_body(h, action)
            if parts == ['import']:
                key = store.create(data, body['name'])
            elif parts == ['open']:
                key = store.create(origin=value_id(body['origin']))
            elif len(parts) == 2:
                key = value_id(parts[0])
                if action == 'save':
                    store.update(key, body)
                elif action in ('local', 'take', 'poll'):
                    store.take(key, body, data, polling=action == 'poll')
                elif action == 'media':
                    store.add_media(key, body['revision'], body['name'], data)
                elif action == 'render':
                    store.render(key, body)
                elif action == 'handoff':
                    return h.json(201, store.handoff(key, body))
                elif action == 'analyze':
                    from p0_shorts import analyze_song

                    state = store.check(key, body['revision'])
                    result = analyze_song(
                        store.audio(state),
                        state['lines'],
                        duration=number(body.get('duration', 30)),
                        bpm=body.get('bpm'),
                    )
                    return h.json(200, result)
                elif action == 'parse':
                    from refine_structure import parse_lrc, suggest

                    state = store.check(key, body['revision'])
                    if 'lines' in body:
                        rows = checked_lines(body['lines'], state['duration'])
                    else:
                        if not isinstance(body.get('text'), str) or len(body['text']) > 40000:
                            raise ValueError('歌词文件过长，请精简后再试')
                        rows = parse_lrc(body['text'], state['duration'])
                    return h.json(200, {'lines': checked_lines(suggest(rows), state['duration'])})
                else:
                    raise ValueError('未知操作')
            else:
                raise ValueError('未知操作')
            return h.json(200, store.state(key))
        key = value_id(parts[0])
        if len(parts) == 1:
            return h.json(200, store.state(key))
        if len(parts) == 3:
            _, action, arg = parts
            if action == 'job':
                return h.json(200, store.job(key, arg))
            s = store.read(key)
            if action == 'audio':
                return h.serve(store.audio(s, arg))
            if action == 'provider-original':
                import p0_takes

                item = s['versions'].get(value_id(arg))
                if not item or item['provider'] != 'mureka' or not item.get('provider_original'):
                    raise ValueError('没有可下载的服务商原件')
                directory = store.folder(key) / 'takes' / item['base']
                return h.serve(p0_takes.provider_original_path(directory, arg))
            if action == 'peaks':
                return h.json(200, {'peaks': waveform(store.audio(s, arg))})
            if action == 'media' and arg in {x['id'] for x in s['media']}:
                return h.serve(media_file(store.folder(key) / 'media', arg, FORMATS))
        if len(parts) == 4 and parts[1] == 'video':
            _, _, jid, name = parts
            j = store.job(key, jid)
            if j['status'] == 'ready' and name in {x['name'] for x in j['files']}:
                return h.serve(media_file(store.folder(key) / 'exports' / jid, name, ('.mp4',)))
        return h.json(404, {'error': '找不到资源'})
    except (BrokenPipeError, ConnectionResetError):
        h.close_connection = True
    except (KeyError, TypeError, UnicodeError, json.JSONDecodeError, OverflowError):
        return h.json(400, {'error': '请求数据不完整，请刷新后重试'})
    except ValueError as exc:
        return h.json(400, {'error': str(exc)[:250]})
    except RuntimeError as exc:
        return h.json(409, {'error': str(exc)[:250]})
    except (OSError, subprocess.SubprocessError):
        return h.json(422, {'error': '无法处理本机文件，请检查音视频、FFmpeg 和可用磁盘空间'})
