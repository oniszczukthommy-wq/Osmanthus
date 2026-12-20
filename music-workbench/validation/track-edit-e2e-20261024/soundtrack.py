"""Local picture scoring. Never submit to an AI provider from this module."""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import re
from pathlib import Path
import shutil
import tempfile
import threading
import time
from urllib.parse import unquote
import uuid
import zipfile

import numpy as np
import soundfile as sf

import score_reference
import score_captions
from visualizer import transcribe as local_whisper

from media_paths import media_file
from mv_bridge import atomic, valid_id
from refine import number, value_id, request_body

SR = 48000
STYLES = ('warm', 'pulse', 'calm')
ROLES = ('music', 'drums', 'vocals', 'sample')
AUDIO = ('.wav', '.mp3', '.flac', '.m4a', '.aac')
MOVIES = ('.mp4', '.mov', '.webm')
MAX_BYTES = 80_000_000
MAX_EVENTS = 64
BASE = '/api/soundtracks/'
NAMES = {'original': '原声', 'music': '配乐', 'effects': '音效', 'mix': '混音'}
FLAGS = ('mode', 'zoom', 'light', 'reduced', 'captions')
SLOT = threading.BoundedSemaphore(1)


def enabled_stem(tracks, name, style):
    track = tracks.get(name)
    if track and (not track.get('linked') or style == 'import'):
        return track


def clean_config(raw, state):
    import p2_foley

    if not isinstance(raw, dict):
        raise ValueError('配乐设置不完整')
    c = {}
    if 'captions' in raw:
        c['captions'] = score_captions.validate(raw['captions'], state['duration'])
    if 'reference' in raw:
        if type(raw['reference']) is not bool:
            raise ValueError('请检查原声参考开关')
        c['reference'] = raw['reference']
    for k, limit in (('original', 1.5), ('music', 1.5), ('effects', 1.5), ('zoom', 1), ('light', 1)):
        c[k] = number(raw[k])
        if not 0 <= c[k] <= limit:
            raise ValueError('音量或画面强度超出范围')
    for name in ('duck', 'reduced'):
        if type(raw[name]) is not bool:
            raise ValueError('请检查原声避让和低动效选项')
        c[name] = raw[name]
    if raw['mode'] not in ('off', 'mix', 'stems'):
        raise ValueError('未知画面控制方式')
    if raw['style'] not in (*STYLES, 'import', 'none'):
        raise ValueError('请选择可用配乐')
    c.update(mode=raw['mode'], style=raw['style'])
    c['bpm'] = number(raw['bpm'])
    if not 30 <= c['bpm'] <= 240:
        raise ValueError('速度应在 30 到 240 BPM 之间')
    slots = state['tracks']
    if c['style'] == 'import' and not slots.get('music'):
        raise ValueError('请先选择一首配乐')
    if c['mode'] == 'stems' and not (slots.get('drums') or slots.get('vocals')):
        raise ValueError('请先导入鼓轨或人声轨')
    if c['mode'] == 'stems' and not any(enabled_stem(slots, k, c['style']) for k in ('drums', 'vocals')):
        c['mode'] = 'off'
    if not isinstance(raw['events'], list) or len(raw['events']) > MAX_EVENTS:
        raise ValueError('每段最多添加 64 条音效')
    seen = set()
    c['events'] = []
    for r in raw['events']:
        if not isinstance(r, dict):
            raise ValueError('音效格式无效')
        eid = value_id(r['id'])
        if eid in seen:
            raise ValueError('音效编号重复')
        seen.add(eid)
        kind = r['kind']
        if kind not in p2_foley.KINDS and kind not in state['samples']:
            raise ValueError('请选择本工程的音效')
        at = number(r['time'])
        vol = number(r['gain'])
        if not 0 <= at < state['duration'] or not 0 <= vol <= 1.5 or type(r['mute']) is not bool:
            raise ValueError('请检查音效起点、音量和静音状态')
        origin = r.get('source', 'manual')
        c['events'].append(
            dict(
                id=eid,
                kind=kind,
                time=at,
                gain=vol,
                mute=r['mute'],
                source=origin if origin in ('cut', 'motion', 'audio') else 'manual',
            )
        )
    return c


def level_peaks(samples, buckets=520):
    if samples is None or not len(samples):
        return []
    mono = np.max(np.abs(samples), axis=1) if samples.ndim == 2 else np.abs(samples)
    edges = np.linspace(0, len(mono), min(buckets, len(mono)), endpoint=False, dtype=int)
    return np.maximum.reduceat(mono, edges).clip(0, 1).round(3).tolist()


def uid():
    return str(uuid.uuid4())


def material_file(port, ref, directory, video):
    """Read only an existing, verified MV-library item through its loopback file route."""
    if not isinstance(ref, dict):
        raise ValueError('未选择素材')
    key = value_id(ref['id'])
    path = ref['url']
    if not isinstance(path, str) or path not in [
        f'/files/materials/{key}{ext}' for ext in (MOVIES if video else AUDIO)
    ]:
        raise ValueError('素材路径不属于本机素材库')
    target = directory / ('input' + Path(path).suffix)
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=30)
    try:
        conn.request('GET', path)
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError('本机素材已移除或无法访问，请重新选择')
        with target.open('xb') as output:
            while chunk := response.read(256 * 1024):
                if output.tell() + len(chunk) > MAX_BYTES:
                    raise ValueError('素材超过 80 MB')
                output.write(chunk)
        if not target.stat().st_size:
            raise ValueError('空素材')
        return target
    finally:
        conn.close()


def read_audio(path):
    x, sr = sf.read(path, always_2d=True, dtype='float32')
    if sr != SR or x.shape[1] != 2 or len(x) > SR * 61 or not np.isfinite(x).all():
        raise ValueError('本机音频缓存无效，请重新导入')
    return x


def write_wave(file, x, subtype='FLOAT'):
    sf.write(file, x, SR, subtype=subtype, format='WAV')
    if subtype != 'FLOAT':
        return
    # libsndfile includes wall-clock seconds in the optional PEAK chunk. Keep
    # untouched stems byte-identical across renders, including their header.
    with Path(file).open('r+b') as stream:
        stream.seek(12)
        while len(chunk := stream.read(8)) == 8:
            size = int.from_bytes(chunk[4:8], 'little')
            if chunk[:4] == b'PEAK' and size >= 8:
                stream.seek(4, 1)
                stream.write(bytes(4))
                break
            stream.seek(size + size % 2, 1)


def compact_key(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def score_media():
    base = Path(os.environ.get('OSMANTHUS_SCORE_DIR', Path(__file__).resolve().parents[3] / 'video-score'))
    return (base / 'media').resolve()


def load_score_track(folder, state, config, source, video_dir):
    """Import a dry scoring take, retaining edits on the other lanes."""
    import p2_inputs

    _, _, take, volume, original, duck = source.split('/')
    item = next((a for a in state['assets'].values() if a.get('score_source') == source), None)
    if item is None:
        audio = media_file(video_dir, 'track-' + take + '.m4a', ('.m4a',))
        if audio.parent != video_dir or not 0 < audio.stat().st_size <= MAX_BYTES:
            raise ValueError('找不到当前视频的配乐版本，请重新选择')
        samples = p2_inputs.decode(audio, 0, state['duration'])
        item = dict(id=uid(), label='视频配乐 · ' + take[:6], duration=state['duration'], start=0, score_source=source)
        if audio.with_suffix('.json').is_file():
            record = media_file(video_dir, 'track-' + take + '.json', ('.json',))
            version = json.loads(record.read_text('utf-8'))
            if version.get('title'):
                item['label'] = str(version['title'])[:100]
            if version.get('credit'):
                item['credit'] = str(version['credit'])[:1000]
            smart = version.get('smart', {})
            if smart.get('aligned'):
                item['accents'] = [number(t) for t in smart['aligned'][:8] if 0 <= t < state['duration']]
            if smart.get('bpm') and 30 <= smart['bpm'] <= 240:
                item['bpm'] = number(smart['bpm'])
        write_wave(folder / 'assets' / (item['id'] + '.wav'), samples)
        state['assets'][item['id']] = item
    state['tracks'] = {k: v for k, v in state['tracks'].items() if not v.get('linked')}
    state['tracks']['music'] = item
    if config['mode'] == 'stems' and len(state['tracks']) == 1:
        config['mode'] = 'off'
    keep = bool(int(original)) and state['meta']['has_audio']
    config.update(style='import', music=int(volume) / 100, original=float(keep), duck=keep and duck == '1')
    if item.get('bpm'):
        config['bpm'] = item['bpm']


class Soundtracks:
    def __init__(self, root, store, port):
        self.root = Path(root) / '.local' / 'soundtracks'
        self.store = store
        self.port = port

    def folder(self, key):
        f = self.root / value_id(key)
        if self.root.is_symlink() or f.is_symlink():
            raise ValueError('配乐目录无效')
        return f

    def read(self, key):
        f = media_file(self.folder(key), 'project.json', ('.json',))
        s = json.loads(f.read_text('utf-8'))
        if s['id'] != key:
            raise ValueError('工程标识不匹配')
        # Older projects have no separate picture-only tempo or spectral profile.
        # Derive them in memory. Opening a project must not alter its saved mix.
        if 'reference_info' not in s:
            original = read_audio(self.file(s, ['original'])) if s['meta']['has_audio'] else None
            s['reference_info'] = score_reference.reference(original, SR, s['analysis'], s['duration'])
        return s

    def check(self, key, body):
        s = self.read(key)
        if str(body['revision']) != str(s['revision']):
            raise RuntimeError('工程已更新，请重新打开后再编辑')
        return s

    def library(self):
        songs = []
        for p in self.root.glob('*/project.json'):
            if not valid_id(p.parent.name):
                continue
            try:
                s = self.read(p.parent.name)
                songs.append({k: s[k] for k in ('id', 'title', 'updated', 'duration')})
            except (OSError, KeyError, ValueError):
                continue
        return sorted(songs, key=lambda s: -s['updated'])

    def open_score(self, source, revision):
        """One editable project per scored clip. Changing take requires explicit adoption."""
        _, video, *_ = source.split('/')
        key = str(uuid.uuid5(uuid.NAMESPACE_URL, 'osmanthus:score-edit/' + video))
        directory = score_media() / video
        folder = self.folder(key)
        if (folder / 'project.json').is_file():
            if revision is None:
                return self.read(key)
            state = self.check(key, {'revision': revision})
            self.checkpoint(state)
            config = state['config'].copy()
            load_score_track(folder, state, config, source, directory)
            return self._preview(folder, state, config)
        video_file = media_file(directory, 'video.mp4', MOVIES)
        if video_file.parent != directory or not 0 < video_file.stat().st_size <= MAX_BYTES:
            raise ValueError('分轨编辑支持最大 80 MB 的本机视频')
        return self.open({'id': key, 'name': '视频配乐 · ' + video[:6]}, finished=video_file, score=source)

    def open_export(self, source, revision=None):
        """Read registered score inputs or legacy finished renders from the local editors."""
        if not isinstance(source, str):
            raise ValueError('请选择桂花导出的成片')
        if re.fullmatch(r'score-edit/[a-f0-9]{32}/[a-f0-9]{32}/(?:100|[1-9]?[0-9])/[01]/[01]', source):
            return self.open_score(source, revision)
        if re.fullmatch(r'visualizer/[a-f0-9]{32}', source):
            from visualizer.server import EXPORTS
            key = source.split('/')[1]
            file = media_file(EXPORTS, key + '.mp4', MOVIES)
            title = '音乐可视化'
        elif re.fullmatch(r'score/[a-f0-9]{32}/[a-f0-9]{32}', source):
            _, video, key = source.split('/')
            media = score_media()
            file = media_file(media / video, 'mix-' + key + '.mp4', MOVIES)
            if file.parent != media / video:
                raise ValueError('无效的配乐成片')
            title = '视频配乐'
        else:
            raise ValueError('请选择桂花导出的成片')
        if not 0 < file.stat().st_size <= MAX_BYTES:
            raise ValueError('精剪支持最大 80 MB 的成片，请缩短片段或降低分辨率')
        # The same immutable render always reopens its existing edit.
        identity = str(uuid.uuid5(uuid.NAMESPACE_URL, 'osmanthus:' + source))
        return self.open({'id': identity, 'name': title + ' · ' + key[:6]}, finished=file)

    def open(self, material, *, finished=None, score=None):
        import p2_foley
        import p2_video

        key = value_id(material['id'])
        folder = self.folder(key)
        if (folder / 'project.json').is_file():
            return self.read(key)
        self.root.mkdir(parents=True, exist_ok=True)
        stage = self.root / ('.new-' + uid())
        stage.mkdir()
        try:
            source = finished if finished is not None else material_file(self.port, material, stage, True)
            meta = p2_video.extract(source, stage)
            if finished is None:
                source.unlink()
            duration = meta['duration']
            if not 0.1 <= duration <= 60:
                raise ValueError('请选择 0.1 至 60 秒的视频')
            original = read_audio(stage / 'original.wav')
            analysis = p2_foley.analyze(
                p2_video.frames(stage), 12, original if meta['has_audio'] else None, SR, duration
            )
            ref = score_reference.reference(original, SR, analysis, duration)
            title = Path(str(material.get('name') or '视频配乐')).stem.strip()[:100] or '视频配乐'
            cues = [
                dict(
                    id=uid(),
                    kind=r['kind'],
                    time=min(round(r['time'], 4), round(duration - 0.001, 4)),
                    source=r['source'],
                    mute=False,
                    gain=0.75,
                )
                for r in analysis['cues']
            ]
            config = dict(
                events=cues,
                original=1.0,
                music=0.35,
                effects=0.7,
                duck=bool(meta['has_audio']),
                style=(ref['timbre'] or {}).get('style', 'warm'),
                reference=bool(meta['has_audio']),
                bpm=analysis['bpm'],
                mode='off',
                light=0.28,
                zoom=0.55,
                reduced=False,
            )
            if finished is not None:
                # Do not add unrequested background music or suggested effects.
                config.update(style='none', events=[], duck=False, reference=False)
            s = dict(
                id=key,
                title=title,
                duration=duration,
                meta=meta,
                analysis=analysis,
                reference_info=ref,
                initial=config,
                tracks={},
                samples={},
                revision=0,
                updated=time.time(),
                exports=[],
                assets={},
            )
            if finished is not None:
                s['source_material'] = None  # This local render has no MV library record.
            (stage / 'assets').mkdir()
            for kind in p2_foley.KINDS:
                write_wave(stage / 'assets' / (kind + '.wav'), p2_foley.effect(kind, SR), 'PCM_16')
            (stage / 'exports').mkdir()
            (stage / 'previews').mkdir()
            if score:
                info = json.loads(media_file(source.parent, 'info.json', ('.json',)).read_text('utf-8'))
                speech = info.get('speech') or []
                if not isinstance(speech, list) or len(speech) > 256 or any(
                    not 0 <= number(a) < number(b) <= 60 for a, b in speech
                ):
                    raise ValueError('视频对白时间无效，请重新分析原片')
                meta['speech'] = speech
                load_score_track(stage, s, config, score, source.parent)
            self._preview(stage, s, config)
            stage.rename(folder)
            return s
        finally:
            shutil.rmtree(stage, ignore_errors=True)

    @staticmethod
    def media(folder, s, ref):
        if ref not in s['assets']:
            raise ValueError('找不到本机声部')
        return media_file(folder / 'assets', value_id(ref) + '.wav', ('.wav',))

    @staticmethod
    def public(s):
        state = {k: v for k, v in s.items() if k not in ('assets', 'cache', 'history')}
        state['can_undo'] = bool(s.get('history'))
        state['render_only'] = s.get('source_material', s['id']) is None
        state['clip_asr'] = bool(s['meta']['has_audio']) and local_whisper.available()
        return state

    def transcribe(self, key):
        from visualizer.server import ENCODERS
        import subprocess
        s = self.read(key)
        if not s['meta']['has_audio'] or not local_whisper.available():
            raise ValueError('需要带原声的成片和可用的本机 Whisper')
        try:
            with ENCODERS:
                lines = local_whisper.transcribe(self.file(s, ['original']), 0, s['duration'])
        except subprocess.TimeoutExpired:
            raise ValueError('本机转写超时，请稍后重试或手动导入字幕') from None
        return {'result': {'segments': lines, 'model': 'whisper-small-q5_1'}}

    @staticmethod
    def checkpoint(s):
        record = dict(config=s['config'], tracks=s['tracks'].copy())
        s['history'] = [*s.get('history', [])[-39:], record]

    def undo(self, key, body):
        s = self.check(key, body)
        if not s.get('history'):
            raise ValueError('没有更早的修改')
        previous = s['history'].pop()
        s['tracks'] = previous['tracks']
        return self._preview(self.folder(key), s, previous['config'])

    def fork(self, key, body):
        """Preserve a conflicting tab's settings without overwriting newer edits."""
        import p2_foley

        source = self.read(key)
        refs = body['tracks']
        if not isinstance(refs, dict) or not set(refs) <= {'drums', 'vocals', 'music'}:
            raise ValueError('副本的音轨不完整')
        tracks = {k: source['assets'][value_id(ref)] for k, ref in refs.items()}
        selected = set(source['samples']) | {v['id'] for v in tracks.values()}
        s = {k: source[k] for k in ('duration', 'meta', 'analysis', 'initial', 'samples', 'reference_info')}
        s['source_material'] = source.get('source_material', key)
        s.update(
            id=uid(),
            title=source['title'][:92] + ' · 副本',
            tracks=tracks,
            exports=[],
            revision=0,
            assets={i: source['assets'][i] for i in selected},
        )
        config = clean_config(body['config'], s)
        stage = self.root / ('.new-' + uid())
        stage.mkdir()
        try:
            for folder in ('assets', 'exports', 'previews'):
                (stage / folder).mkdir()
            for role in ('video', 'original'):
                file = self.file(source, [role])
                shutil.copyfile(file, stage / file.name)
            for kind in [*p2_foley.KINDS, *selected]:
                file = self.file(source, ['asset', kind])
                shutil.copyfile(file, stage / 'assets' / file.name)
            self._preview(stage, s, config)
            stage.rename(self.folder(s['id']))
            return s
        finally:
            shutil.rmtree(stage, ignore_errors=True)

    def _prepare(self, folder, s, c):
        import p2_foley

        source = s['analysis']
        picture_only = c.get('reference') is False and s['meta']['has_audio']
        if picture_only:
            source = dict(source, **s['reference_info']['visual'])
        if picture_only or c['bpm'] != source['bpm']:
            step = 60 / c['bpm']
            source = dict(
                source,
                bpm=c['bpm'],
                beats=np.arange(source['beat_offset'] % step, s['duration'], step).round(6).tolist(),
            )
        original = read_audio(folder / 'original.wav')
        style = c['style']
        music = None
        if style == 'import':
            music = read_audio(self.media(folder, s, s['tracks']['music']['id']))
        elif style in STYLES:
            music = p2_foley.score(source, style, SR, s['duration'])
        events = []
        assets = {}
        for spec in c['events']:
            event = spec.copy()
            if spec['kind'] in s['samples']:
                name = spec['kind']
                if name not in assets:
                    assets[name] = read_audio(self.media(folder, s, name))
                event.update(kind='impact', samples=assets[name])
            events.append(event)
        return original, music, events, source['beats']

    def _mix(self, folder, s, c):
        import p2_mix

        original, music, events, beats = self._prepare(folder, s, c)
        speech = s['meta'].get('speech')
        if speech and c['duck'] and c['original'] and music is not None:
            # Match the scoring desk's 80 ms attack and 300 ms release. Apply
            # once to the dry track so the user can still switch ducking off.
            gain = np.ones(len(music), dtype='float32')
            for start, end in speech:
                a, b = round(start * SR), round(end * SR)
                i, j = max(0, a - 3840), min(len(gain), b + 14400)
                level = np.interp(np.arange(i, j), [a - 3840, a, b, b + 14400], [1, .25, .25, 1])
                gain[i:j] = np.minimum(gain[i:j], level)
            music *= gain[:, None]
        result = p2_mix.mix(
            original, music, events, SR, s['duration'], c['original'], c['music'], c['effects'], c['duck'] and not speech
        )
        return result, beats

    def _preview(self, folder, s, raw):
        import p2_reactive

        c = clean_config(raw, s)
        audio_key = compact_key([{k: v for k, v in c.items() if k not in FLAGS}, s['tracks'].get('music')])
        old = s.get('cache', {})
        if audio_key != old.get('audio_key'):
            result, beats = self._mix(folder, s, c)
            preview = uid()
            write_wave(folder / 'previews' / (preview + '.wav'), result['mix'], 'PCM_16')
            s.update(
                preview=preview,
                beats=beats,
                peaks={k: level_peaks(result[k]) for k in NAMES},
                attenuation=float(result['attenuation']),
                peak=float(result['peak']),
            )
        visual_key = compact_key([s['tracks'], c.get('reference', True), c['style'], c['bpm'], c['music'], c['original'], c['duck']])
        if visual_key != old.get('visual_key') or s.get('activity', {}).get('method') != p2_reactive.METHOD:

            def channel(name):
                item = enabled_stem(s['tracks'], name, c['style'])
                return read_audio(self.media(folder, s, item['id'])) if item else None

            # The mix comparison follows the music bed, or the original sound with the bed disabled.
            if audio_key == old.get('audio_key'):
                result, _ = self._mix(folder, s, c)
            signal = result['music'] if c['style'] != 'none' and c['music'] else result['original']
            activity = p2_reactive.analyze(signal, channel('drums'), channel('vocals'), SR, s['duration'])
            s['activity'] = activity
        s['controls'] = p2_reactive.controls(s['activity'], c['mode'], c['zoom'], c['light'], c['reduced'])
        s['cache'] = dict(audio_key=audio_key, visual_key=visual_key)
        s.update(config=c, revision=s['revision'] + 1, updated=time.time())
        atomic(folder / 'project.json', s)
        # Leave the current and previous streams available to players switching sources.
        previous = sorted(
            (folder / 'previews').glob('*.wav'), key=lambda p: p.stat().st_mtime_ns, reverse=True
        )
        for path in previous[3:]:
            if path.stem != s['preview']:
                try:
                    path.unlink()
                except OSError:
                    pass
        return s

    def save(self, key, body):
        s = self.check(key, body)
        if s['config'] == body['config']:
            return s
        self.checkpoint(s)
        return self._preview(self.folder(key), s, body['config'])

    def attach(self, key, body, blob=None):
        import p2_inputs

        s = self.check(key, body)
        folder = self.folder(key)
        c = s['config'].copy()
        role = body['role']
        start = number(body.get('start', 0))
        if role == 'song':
            label, files = p2_inputs.acquire(
                self.store, body['source'], value_id(body['song']), start, s['duration']
            )
        elif role in ROLES:
            if role == 'sample' and len(s['samples']) >= 16:
                raise ValueError('每个工程最多导入 16 类音效')
            ref = body.get('material', {})
            label = str(body.get('name') or ref.get('name') or '录音')[:100]
            with tempfile.TemporaryDirectory(dir=folder) as tmp:
                if blob is not None:
                    ext = Path(label).suffix.lower()
                    if ext not in AUDIO:
                        raise ValueError('请使用 WAV、FLAC、M4A 或 MP3')
                    path = Path(tmp) / ('input' + ext)
                    path.write_bytes(blob)
                else:
                    path = material_file(self.port, ref, Path(tmp), False)
                files = {role: p2_inputs.decode(path, start, s['duration'], short=role == 'sample')}
        else:
            raise ValueError('声部类型无效')
        if role != 'sample':
            self.checkpoint(s)
        if 'music' in files:
            s['tracks'] = {}
            c.update(style='import', mode='off')
        for slot, samples in files.items():
            asset = uid()
            write_wave(folder / 'assets' / (asset + '.wav'), samples)
            item = dict(id=asset, label=label, duration=round(len(samples) / SR, 5), start=start)
            if role == 'song' and slot in ('drums', 'vocals'):
                item['linked'] = True
            s['assets'][asset] = item
            if slot == 'sample':
                s['samples'][asset] = item
            else:
                s['tracks'][slot] = item
        if any(k in files for k in ('drums', 'vocals')):
            c['mode'] = 'stems'
        return self._preview(folder, s, c)

    def detach(self, key, body):
        s = self.check(key, body)
        role = body['role']
        if role not in ('drums', 'vocals', 'music'):
            raise ValueError('无效声部')
        if role not in s['tracks']:
            raise ValueError('没有这条声部')
        self.checkpoint(s)
        del s['tracks'][role]
        if role == 'music':
            s['tracks'] = {k: v for k, v in s['tracks'].items() if not v.get('linked')}
        c = s['config'].copy()
        if role == 'music' and c['style'] == 'import':
            c['style'] = 'none'
        if not any(k in s['tracks'] for k in ('drums', 'vocals')) and c['mode'] == 'stems':
            c['mode'] = 'off'
        return self._preview(self.folder(key), s, c)

    def export(self, key, body):
        import p2_video

        s = self.check(key, body)
        folder = self.folder(key)
        signature = compact_key([s['config'], s['tracks'], s['activity'].get('method')])
        old = next((x for x in s['exports'] if x['signature'] == signature), None)
        if old and all((folder / 'exports' / old['id'] / f).is_file() for f in ('film.mp4', 'tracks.zip')):
            return dict(export=old, project=self.public(s))
        eid = uid()
        stage = folder / 'exports' / ('.new-' + eid)
        stage.mkdir()
        dest = folder / 'exports' / eid
        try:
            mix, _ = self._mix(folder, s, s['config'])
            for k in NAMES:
                write_wave(stage / (k + '.wav'), mix[k], 'PCM_24' if k == 'mix' else 'FLOAT')
            captions = s['config'].get('captions', {})
            p2_video.render(folder, stage / 'mix.wav', s['controls'], stage / 'film.mp4', s['duration'],
                            captions=captions if captions.get('burn') else None)
            # A standalone package includes a cue sheet, the dry hit audio and aligned stems.
            with zipfile.ZipFile(
                stage / 'tracks.zip', 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=2
            ) as z:
                for k in NAMES:
                    z.write(stage / (k + '.wav'), NAMES[k] + '.wav')
                music = s['tracks'].get('music', {})
                if s['config']['style'] == 'import' and music.get('credit'):
                    z.writestr('配乐署名.txt', music['credit'].encode('utf-8'))
                if captions.get('rows'):
                    for ext, content in score_captions.sidecars(captions['rows']).items():
                        z.writestr('字幕.' + ext, content)
                for kind in dict.fromkeys(e['kind'] for e in s['config']['events']):
                    if kind in s['samples']:
                        path = self.media(folder, s, kind)
                    else:
                        path = folder / 'assets' / (kind + '.wav')
                    z.write(path, '音效素材/' + kind + '.wav')
                manifest = dict(
                    title=s['title'],
                    duration=s['duration'],
                    sample_rate=SR,
                    frame_rate=30,
                    beats=s['beats'],
                    settings=s['config'],
                    inputs={k: {a: b for a, b in v.items() if a != 'score_source'} for k, v in s['tracks'].items()},
                    motion=s['controls'],
                )
                z.writestr('时间轴.json', json.dumps(manifest, ensure_ascii=False, indent=2))
            if not (stage / 'film.mp4').stat().st_size:
                raise ValueError('成片为空')
            item = dict(
                id=eid, signature=signature, created=time.time(), config=s['config'], tracks=s['tracks']
            )
            s['exports'].append(item)
            s.update(updated=time.time(), revision=s['revision'] + 1)
            stage.rename(dest)
            try:
                atomic(folder / 'project.json', s)
            except Exception:
                shutil.rmtree(dest, ignore_errors=True)
                raise
            return dict(export=item, project=self.public(s))
        finally:
            shutil.rmtree(stage, ignore_errors=True)

    def restore(self, key, body):
        s = self.check(key, body)
        item = next((x for x in s['exports'] if x['id'] == value_id(body['export'])), None)
        if not item:
            raise ValueError('找不到导出记录')
        self.checkpoint(s)
        s['tracks'] = item['tracks'].copy()
        return self._preview(self.folder(key), s, item['config'])

    def file(self, s, parts):
        import p2_foley

        f = self.folder(s['id'])
        if parts == ['video']:
            return media_file(f, 'preview.mp4', MOVIES)
        if parts == ['original']:
            return media_file(f, 'original.wav', ('.wav',))
        if len(parts) == 2 and parts[0] == 'mix':
            return media_file(f / 'previews', value_id(parts[1]) + '.wav', ('.wav',))
        if len(parts) == 2 and parts[0] == 'asset':
            if parts[1] in p2_foley.KINDS:
                return media_file(f / 'assets', parts[1] + '.wav', ('.wav',))
            return self.media(f, s, value_id(parts[1]))
        if len(parts) == 3 and parts[0] == 'exports':
            eid = value_id(parts[1])
            if any(x['id'] == eid for x in s['exports']) and parts[2] in (
                'film.mp4',
                'tracks.zip',
                'music.wav',
                'original.wav',
                'effects.wav',
                'mix.wav',
            ):
                return media_file(f / 'exports' / eid, parts[2], ('.mp4', '.zip', '.wav'))
        raise ValueError('找不到配乐文件')


def handle(h, store, path, post=False):
    try:
        if not post and path in ('/soundtrack', '/soundtrack.css', '/soundtrack.js', '/score-captions.js', '/caption-editor.js'):
            return h.serve(Path(__file__).parent / ('soundtrack.html' if path == '/soundtrack' else path[1:]))
        if not post and path == '/api/soundtracks':
            return h.json(200, dict(projects=store.library()))
        parts = path.removeprefix(BASE).split('/')
        if not post:
            s = store.read(value_id(parts[0]))
            if len(parts) == 1:
                return h.json(200, store.public(s))
            if len(parts) == 4 and parts[1] == 'caption':
                if parts[2] != str(s['revision']):
                    return h.json(409, {'error': '字幕版本已更新'})
                import p2_video
                size = p2_video.probe(store.file(s, ['video']))
                png = score_captions.preview((size['width'], size['height']), s['config']['captions'], int(parts[3]))
                h.send_response(200)
                h.send_header('Content-Type', 'image/png')
                h.send_header('Cache-Control', 'private, no-store')
                h.send_header('Content-Length', str(len(png)))
                h.end_headers()
                return h.wfile.write(png)
            return h.serve(store.file(s, parts[1:]))
        if h.headers.get('X-Osmanthus-Edit') != '1' or h.headers.get('Sec-Fetch-Site') in (
            'same-site',
            'cross-site',
        ):
            h.close_connection = True
            return h.json(403, {'error': '请从桂花本机工作台提交'})
        if len(parts) == 2 and parts[1] == 'transcribe':
            request_body(h, 'score')
            return h.json(200, store.transcribe(value_id(parts[0])))
        if not SLOT.acquire(blocking=False):
            h.close_connection = True
            raise RuntimeError('上一项配乐操作尚未完成，请稍后重试')
        try:
            if len(parts) == 2 and parts[1] == 'upload':
                length = int(h.headers.get('Content-Length', '0'))
                if not 0 < length <= MAX_BYTES:
                    h.close_connection = True
                    raise ValueError('音频须小于 80 MB 且不能为空')
                body = dict(
                    name=unquote(h.headers.get('X-File-Name', ''))[:250],
                    role=h.headers.get('X-Track'),
                    revision=h.headers.get('X-Revision'),
                    start=float(h.headers.get('X-Start', '0')),
                )
                data = h.rfile.read(length)
                if len(data) != length:
                    raise ValueError('未收到完整音频')
                state = store.attach(value_id(parts[0]), body, data)
            else:
                body, _ = request_body(h, 'score')
                if parts == ['open']:
                    state = store.open(body['material'])
                elif parts == ['from-export']:
                    state = store.open_export(body.get('source'), body.get('revision'))
                elif len(parts) == 2:
                    key = value_id(parts[0])
                    if parts[1] == 'export':
                        return h.json(201, store.export(key, body))
                    fn = {
                        'preview': store.save,
                        'attach': store.attach,
                        'detach': store.detach,
                        'restore': store.restore,
                        'undo': store.undo,
                        'fork': store.fork,
                    }.get(parts[1])
                    if not fn:
                        raise ValueError('未知配乐操作')
                    state = fn(key, body)
                else:
                    raise ValueError('配乐请求地址无效')
            return h.json(200, store.public(state))
        finally:
            SLOT.release()
    except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
        h.close_connection = True
    except (TypeError, KeyError, IndexError, json.JSONDecodeError, OverflowError, UnicodeError):
        return h.json(400, {'error': '配乐参数不完整，请检查输入'})
    except ValueError as exc:
        return h.json(400, {'error': str(exc)[:230]})
    except (OSError, http.client.HTTPException, sf.LibsndfileError):
        return h.json(400, {'error': '本机素材无法读写，请检查格式、服务和磁盘空间'})
    except RuntimeError as exc:
        return h.json(409, {'error': str(exc)[:215]})
