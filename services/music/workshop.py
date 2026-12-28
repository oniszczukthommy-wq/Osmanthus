"""Local arrangements. Audio, editable parts and cue maps share a Refine version."""

from __future__ import annotations

from studio_paths import WEB
import io
import json
import shutil
import threading
import time
import uuid
from pathlib import Path

import numpy as np
import soundfile as sf

from media_paths import media_file
from mv_bridge import atomic
from refine import MIB, checked_lines, number, request_body, value_id, wav_info

ASSETS = (
    '/workshop',
    '/workshop.css',
    '/workshop.js',
    '/singers.css',
    '/singers.js',
    '/hum-recorder.js',
    '/vocal.js',
    '/vocal.css',
)
INSTRUMENTS = {'piano': '钢琴', 'guitar': '吉他', 'lead': '主旋律', 'bass': '贝斯', 'sample': '人声采样'}
STYLES = {'pop': '流行', 'folk': '民谣', 'waltz': '圆舞曲'}
SLOT = threading.BoundedSemaphore(1)


def folder(store, s, vid):
    return store.folder(s['id']) / 'workshop' / value_id(vid)


def details(store, s, vid):
    if s['versions'].get(vid, {}).get('provider') != 'workshop':
        return {}
    f = media_file(folder(store, s, vid), 'score.json', ('.json',))
    return json.loads(f.read_text(encoding='utf-8'))


def checked_notes(items, duration):
    if not isinstance(items, list) or not 1 <= len(items) <= 4096:
        raise ValueError('请提供 1 至 4096 个音符')
    result = []
    total = 0
    for item in items:
        if not isinstance(item, dict):
            raise ValueError('音符格式错误')
        a, b = number(item['start']), number(item['end'])
        p, v = item['pitch'], item['velocity']
        if (
            type(p) is not int
            or not 0 <= p <= 127
            or type(v) is not int
            or not 1 <= v <= 127
            or not (0 <= a < b <= duration + 0.0001)
            or b - a < 0.004
        ):
            raise ValueError('音符超出选区，或音高、力度、时长无效')
        total += b - a
        if total > 2400:
            raise ValueError('同时发声的音符过多，请缩短选区')
        result.append(dict(start=a, end=min(b, duration), pitch=p, velocity=v))
    return sorted(result, key=lambda n: (n['start'], n['pitch']))


def native_scores(store, origin):
    """Only offer editable notation for this project's completed authoring jobs."""
    jobs = store.root.parent.parent / 'arrangement-jobs'
    output = {}
    for f in jobs.glob('*/state.json'):
        try:
            job = json.loads(f.read_text(encoding='utf-8'))
            if job['project_id'] != origin or job['stage'] != 'ready':
                continue
            track = job['result']['track']
            a, b = track['range_seconds']
            notes = json.loads(media_file(f.parent, 'notes.json', ('.json',)).read_text(encoding='utf-8'))
            rows = [
                dict(
                    start=max(0, n['start_seconds'] - a),
                    end=min(b - a, n['end_seconds'] - a),
                    pitch=n['pitch'],
                    velocity=n['velocity'],
                )
                for n in notes
            ]
            output[track['id']] = dict(
                notes=checked_notes(rows, b - a),
                start=a,
                end=b,
                instrument='guitar' if track.get('instrument') == 'acoustic_guitar' else 'piano',
                label=track.get('label') or '新增伴奏',
            )
        except (ValueError, KeyError, TypeError, OSError):
            continue
    return output


def catalog(store, s):
    info = details(store, s, s['active'])
    tracks = info.get('tracks', []).copy()
    snap = None
    warning = ''
    if s['origin'] and (s['active'] == 'original' or info.get('native')):
        try:
            meta = store.resolve_song(s['origin'])
            if meta.get('snapshot') and meta.get('fingerprint') != s['fingerprint']:
                warning = '原混音已更新。请从工作台重新打开歌曲，再编辑原有分轨。'
            else:
                snap = meta.get('snapshot')
        except (RuntimeError, ValueError, OSError, KeyError):
            warning = '原曲分轨暂时不可用。仍可编辑本地新增的声部。'
    if snap:
        scores = native_scores(store, s['origin'])
        names = {
            'vocals': '主唱',
            'drums': '鼓',
            'bass': '贝斯',
            'other': '其他乐器',
            'piano': '钢琴',
            'guitar': '吉他',
        }
        settings = snap.state['tracks']
        solo = any(t['solo'] and not t.get('removed') for t in settings.values())
        for name, t in settings.items():
            if t.get('removed') or t['muted'] or solo and not t['solo'] or name in info.get('replaced', []):
                continue
            row = dict(
                id='native:' + name,
                label=t.get('label') or names.get(name, name),
                start=0,
                end=s['duration'],
                notes=[],
                instrument='piano',
            )
            row.update(scores.get(name, {}))
            tracks.append(row)
    return tracks, snap, warning


def previous_map(store, s):
    """A MIDI overdub or lyric edit does not move earlier arrangement boundaries."""
    seen = set()
    vid = s['active']
    while vid != 'original' and vid not in seen:
        seen.add(vid)
        item = s['versions'][vid]
        if item.get('operation') == 'sections':
            return details(store, s, vid).get('mapping')
        vid = item['base']
    return None


def inspect_song(store, s):
    import p1_sections

    tracks, _, warning = catalog(store, s)
    return dict(
        sections=p1_sections.sections(s['lines'], s['duration'], previous_map(store, s)),
        tracks=tracks,
        warning=warning,
        revision=s['revision'],
    )


def segment(s, body, limit=180):
    a, b = number(body['start']), number(body['end'])
    if not 0 <= a < b <= s['duration'] or b - a < 0.099 or b - a > limit + 0.00001:
        raise ValueError(f'选区须在歌曲内，时长介于 0.1 和 {limit} 秒之间')
    return a, b


def detect(store, s, body):
    import p1_melody

    a, b = segment(s, body, 120)
    with sf.SoundFile(store.audio(s)) as f:
        f.seek(round(a * f.samplerate))
        notes = p1_melody.detect(
            f.read(round((b - a) * f.samplerate), dtype='float32', always_2d=True), f.samplerate
        )
    if not notes:
        raise ValueError('没找到稳定音高。请换一段清晰的单人哼唱，或手动添加音符。')
    return {
        'notes': checked_notes(
            [{**n, 'end': min(n['end'], b - a)} for n in notes if n['start'] < b - a - 0.005], b - a
        )
    }


def read_layer(data, frames, sr, channels):
    stream = io.BytesIO(data)
    wav_info(stream)
    stream.seek(0)
    with sf.SoundFile(stream) as f:
        if f.frames * f.channels > 40_000_000:
            raise ValueError('分轨解码体积过大，请先降低采样率或转成单声道。')
        if abs(f.frames / f.samplerate - frames / sr) > 0.035:
            raise ValueError('分轨长度须与选区一致，允许误差 35 毫秒。请先对齐再导入。')
        samples = f.read(round((frames / sr + 0.05) * f.samplerate), dtype='float32', always_2d=True)
        if not len(samples) or not np.isfinite(samples).all():
            raise ValueError('分轨数据无效')
        if sr != f.samplerate or len(samples) != frames:
            # Anchor at t=0; never stretch a part to fill an unrelated region.
            result = np.empty((frames, samples.shape[1]), dtype='float32')
            for i in range(0, frames, 65536):
                grid = np.arange(i, min(frames, i + 65536)) * f.samplerate / sr
                a = max(0, int(grid[0]) - 1)
                b = min(len(samples), int(grid[-1]) + 2)
                if b <= a:
                    result[i : i + len(grid)] = 0
                    continue
                for channel, x in enumerate(samples.T):
                    result[i : i + len(grid), channel] = np.interp(grid, np.arange(a, b), x[a:b], right=0)
            samples = result
        if channels == 1:
            samples = samples.mean(axis=1, keepdims=True)
        elif samples.shape[1] == 1:
            samples = np.repeat(samples, 2, axis=1)
        return samples


def fit_layer(base, part):
    """Keep retained samples intact. Only reduce the new part where headroom requires it."""
    if not np.isfinite(part).all() or not np.isfinite(base).all() or np.max(np.abs(part)) < 1e-7:
        raise ValueError('新声部没有可听内容')
    if np.max(np.abs(base)) > 1.000001:
        raise ValueError('移除该轨后混音会削波，请先降低原工程音量')
    scale = 1.0
    for i in range(0, len(base), 65536):
        x = part[i : i + 65536]
        y = base[i : i + 65536]
        over = np.abs(y + x * scale) > 1.0
        if np.any(over):
            scale = min(scale, float(np.min((1 - np.sign(x[over]) * y[over]) / np.abs(x[over]))))
    if scale < 0.001:
        raise ValueError('选区没有足够的混音余量，先调低原曲音量再试')
    return min(1.0, scale)


def authorized_sample(store, key, body):
    from p1_singers import bound_asset

    path = bound_asset(store, key, 'voice')
    if path.parent.name != body.get('singer') or body.get('sample_consent') is not True:
        raise ValueError('请核对当前歌手并确认人声采样的使用授权')
    return path


def solo_track(store, s, body, notes, sr, dur, instrument):
    if instrument == 'sample':
        from p1_sampler import render_sample

        return render_sample(authorized_sample(store, s['id'], body), notes, sr, dur)
    import p1_melody

    return p1_melody.render(notes, sr, dur, instrument)


def preview(h, store, s, body):
    a, b = segment(s, body)
    duration = round(b - a, 4)
    notes = checked_notes(body['notes'], duration)
    sr = 24000
    mono = solo_track(store, s, body, notes, sr, duration, body['instrument'])
    stream = io.BytesIO()
    sf.write(stream, mono, sr, format='WAV', subtype='PCM_16')
    with store.lock:
        store.check(s['id'], body['revision'])
        if body['instrument'] == 'sample':
            authorized_sample(store, s['id'], body)
        h.send_response(200)
        h.send_header('Content-Type', 'audio/wav')
        h.send_header('Cache-Control', 'no-store')
        h.send_header('Content-Length', str(stream.tell()))
        h.end_headers()
    h.wfile.write(stream.getbuffer())


def edit_part(store, s, body, data, directory, vid):
    import p1_melody

    tracks, snap, _ = catalog(store, s)
    target = body.get('target', '')
    track = next((t for t in tracks if t['id'] == target), None)
    if target and not track:
        raise ValueError('声部不存在或来源已变化，请刷新')
    mode = body['mode']
    instrument = body.get('instrument', 'piano')
    style = body.get('style', 'pop')
    if (
        mode not in ('notes', 'backing', 'arrange', 'audio')
        or instrument not in INSTRUMENTS
        or style not in STYLES
    ):
        raise ValueError('未知编曲方式')
    if track and mode not in ('notes', 'audio'):
        raise ValueError('替换单轨时请选择音符或音频')
    if instrument == 'sample' and mode != 'notes':
        raise ValueError('人声采样仅用于演奏旋律音符')
    if track and mode == 'notes' and not track['notes']:
        raise ValueError('该轨没有音符，请改用等长音频替换')
    a, b = segment(s, body, 1200 if mode == 'audio' else 180)
    if track and (a, b) != (number(track['start']), number(track['end'])):
        raise ValueError('回写范围与原声部不符，请重新载入声部')
    dur = round(b - a, 4)
    gain = number(body.get('gain', 0.6))
    if not 0.01 <= gain <= 2:
        raise ValueError('请调整声部音量')
    source = store.audio(s)
    with sf.SoundFile(source) as f:
        sr, ch = f.samplerate, f.channels
        i, j = round(a * sr), min(len(f), round(b * sr))
        if (j - i) * ch > 48_000_000:
            raise ValueError('选区解码体积过大，请先降低采样率或缩短选区')
        f.seek(i)
        base = f.read(j - i, dtype='float32', always_2d=True)
    prior = details(store, s, s['active'])
    saved = [t for t in prior.get('tracks', []) if t['id'] != target]
    replaced = prior.get('replaced', []).copy()
    if track and target.startswith('native:'):
        name = target[7:]
        old = (
            snap.render_track(name)[i:j]
            * 10 ** (snap.state['tracks'][name]['gain_db'] / 20)
            * snap.meta['master_gain']
        )
        if snap.sr != sr or old.shape != base.shape:
            raise ValueError('原声部时间轴已变化')
        base -= old
        replaced.append(name)
    elif track:
        oldfile = media_file(folder(store, s, track['version']), track['file'], ('.wav',))
        old, rate = sf.read(oldfile, dtype='float32', always_2d=True)
        if old.shape != base.shape or rate != sr:
            raise ValueError('声部文件不匹配')
        base -= old
    parts = []
    notes = []

    def synth(rows, kind):
        mono = solo_track(store, s, body, rows, sr, dur, kind)
        return np.repeat(np.pad(mono[: j - i], (0, max(0, j - i - len(mono))))[:, None], ch, axis=1)

    if mode == 'audio':
        if not data:
            raise ValueError('请选择音频')
        parts.append(('录音', [], read_layer(data, j - i, sr, ch), instrument))
    else:
        notes = checked_notes(body['notes'], dur)
        if mode == 'notes':
            multiplier = track.get('pattern_gain', 1.0) if track else 1.0
            parts.append((INSTRUMENTS[instrument], notes, synth(notes, instrument) * multiplier, instrument))
        else:
            harmony = checked_notes(p1_melody.arrange(notes, style, dur), dur)
            if mode == 'arrange':
                fade = min(round(sr * 0.005), len(base) // 2)
                base[:fade] *= np.linspace(1, 0, fade)[:, None]
                base[-fade:] *= np.linspace(0, 1, fade)[:, None]
                base[fade:-fade] = 0
                saved = [t for t in saved if t['end'] <= a or t['start'] >= b]
                replaced.extend(
                    t['id'][7:]
                    for t in tracks
                    if t['id'].startswith('native:') and t['start'] < b and t['end'] > a
                )
                parts.append(('旋律', notes, synth(notes, 'lead'), 'lead'))
            parts.append(
                (
                    STYLES[style] + INSTRUMENTS[instrument],
                    harmony,
                    synth(harmony, instrument) * 0.7,
                    instrument,
                )
            )
    for _, _, part, _ in parts:
        part *= gain
        fade = min(round(sr * 0.005), len(part) // 2)
        part[:fade] *= np.linspace(0, 1, fade)[:, None]
        part[-fade:] *= np.linspace(1, 0, fade)[:, None]
    scale = fit_layer(base, sum(p[2] for p in parts))
    for idx, (label, rows, part, kind) in enumerate(parts):
        part *= scale
        base += part
        file = f'part{idx}.wav'
        sf.write(directory / file, part, sr, subtype='FLOAT')
        saved.append(
            dict(
                id=vid + '-' + str(idx),
                version=vid,
                file=file,
                notes=rows,
                instrument=kind,
                label=label,
                start=a,
                end=b,
                gain=gain,
                pattern_gain=0.7
                if mode in ('backing', 'arrange') and idx == len(parts) - 1
                else track.get('pattern_gain', 1.0)
                if track and mode == 'notes'
                else 1.0,
                headroom=scale,
            )
        )
    if len(saved) > 40:
        raise ValueError('单版声部过多，请先导出混音重新打开')
    shutil.copyfile(source, directory / 'mix.wav')
    with sf.SoundFile(directory / 'mix.wav', 'r+') as result:
        result.seek(i)
        result.write(base)
    op = (
        '替换' + track['label']
        if track
        else {
            'notes': '新增' + INSTRUMENTS[instrument],
            'backing': STYLES[style] + '伴奏',
            'arrange': STYLES[style] + '改编',
            'audio': '新增录音',
        }[mode]
    )
    return (
        a,
        b,
        s['duration'],
        s['lines'],
        op,
        dict(
            tracks=saved,
            notes=notes,
            mode=mode,
            style=style,
            scale=scale,
            replaced=replaced,
            native=bool(snap)
            and any(t['id'].startswith('native:') and t['id'][7:] not in replaced for t in tracks),
            mapping=[],
        ),
    )


def candidate(store, key, body, data=None):
    """Publish a complete immutable take or nothing. Never switch the active mix here."""
    vid = value_id(body['request_id'])
    with store.lock:
        s = store.read(key)
        if vid in s['versions']:
            if s['versions'][vid]['provider'] != 'workshop':
                raise ValueError('请求标识已被占用')
            return vid
        s = store.check(key, body['revision'])
    dest = folder(store, s, vid)
    stage = dest.parent / ('.draft-' + str(uuid.uuid4()))
    stage.mkdir(parents=True)
    try:
        if body['mode'] == 'sections':
            import p1_sections

            source = store.audio(s)
            audio = sf.info(source)
            if audio.frames * audio.channels * 4 > 512 * MIB:
                raise ValueError('音频解码后超过 512 MB，请先截短或降采样')
            samples, sr = sf.read(source, dtype='float32', always_2d=True)
            result, lines, mapping = p1_sections.reorder(
                samples, sr, s['lines'], body['order'], previous_map(store, s)
            )
            duration = round(len(result) / sr, 4)
            if duration < 0.1:
                raise ValueError('编排后歌曲不足 0.1 秒')
            a, b, op = 0, duration, '段落重排'
            sf.write(stage / 'mix.wav', result, sr, subtype='FLOAT')
            info = dict(mode='sections', tracks=[], mapping=mapping, order=body['order'])
        else:
            a, b, duration, lines, op, info = edit_part(store, s, body, data, stage, vid)
        lines = checked_lines(lines, duration)
        atomic(stage / 'score.json', info)
        if str(body.get('target', '')).startswith('native:'):
            source_meta = store.resolve_song(s['origin'])
            if not source_meta.get('snapshot') or source_meta.get('fingerprint') != s['fingerprint']:
                raise RuntimeError('原混音在渲染期间已变化，请重新打开原曲')
        with store.lock:
            latest = store.check(key, s['revision'])
            if body.get('instrument') == 'sample':
                authorized_sample(store, key, body)
                info['singer'] = body['singer']
                atomic(stage / 'score.json', info)
            latest.setdefault('original_duration', s['duration'])
            latest['versions'][vid] = dict(
                id=vid,
                base=s['active'],
                start=a,
                end=b,
                lines=lines,
                lyrics='',
                created_at=time.time(),
                status='ready',
                label=op + ' · ' + str(len(latest['versions']) + 1),
                duration=duration,
                provider='workshop',
                operation=body['mode'],
                allow_source_lyrics=body['mode'] != 'sections' and s.get('allow_source_lyrics', False),
            )
            stage.rename(dest)
            try:
                store.save(latest)
            except Exception:
                shutil.rmtree(dest, ignore_errors=True)
                raise
        return vid
    finally:
        shutil.rmtree(stage, ignore_errors=True)


def dispatch(h, store, path, params, post):
    if not post and path in ASSETS:
        return h.serve(WEB / ('workshop.html' if path == '/workshop' else path[1:]))
    if post and (
        h.headers.get('X-Osmanthus-Edit') != '1'
        or h.headers.get('Sec-Fetch-Site') in ('cross-site', 'same-site')
    ):
        h.close_connection = True
        return h.json(403, {'error': '请从桂花工作台提交'})
    parts = path.removeprefix('/api/workshop/').split('/')
    if parts[0] == 'vocal':
        import p1_vocal

        return p1_vocal.handle(h, store, path, params, post)
    if parts[0] == 'singers':
        import p1_singers

        return p1_singers.handle(h, store, path, params, post)
    key = value_id(parts[0])
    if not post:
        s = store.read(key)
        if len(parts) == 1:
            return h.json(200, inspect_song(store, s))
        if len(parts) == 3 and parts[1] == 'score':
            vid = value_id(parts[2])
            info = details(store, s, vid)
            if not info:
                raise ValueError('此版本没有编曲记录')
            return h.json(
                200, dict(info, lines=s['lines'] if vid == s['active'] else s['versions'][vid]['lines'])
            )
        if len(parts) == 4 and parts[1] == 'part':
            vid = value_id(parts[2])
            info = details(store, s, vid)
            track = next((t for t in info.get('tracks', []) if t['id'] == parts[3]), None)
            if not track:
                raise ValueError('找不到这个声部')
            return h.serve(media_file(folder(store, s, track['version']), track['file'], ('.wav',)))
        return h.json(404, {'error': '找不到记录'})
    if len(parts) != 2:
        raise ValueError('无效编曲请求')
    action = parts[1]
    body, data = request_body(h, 'local' if action in ('upload', 'midi-import') else 'workshop')
    s = store.read(key) if action in ('create', 'upload') else store.check(key, body['revision'])
    if action == 'remap':
        import p1_sections

        meta = details(store, s, value_id(body['version']))
        if not meta.get('mapping'):
            raise ValueError('该版本没有段落变化')
        return h.json(200, {'shots': p1_sections.remap_shots(body['shots'], meta['mapping'])})
    if not SLOT.acquire(blocking=False):
        raise RuntimeError('上一项编曲尚未完成，请稍后重试')
    try:
        import p1_melody

        if action == 'preview':
            return preview(h, store, s, body)
        if action == 'detect':
            return h.json(200, detect(store, s, body))
        if action == 'midi-import':
            return h.json(200, dict(notes=p1_melody.from_midi(data)))
        if action == 'midi-export':
            import base64

            a, b = segment(s, body)
            notes = checked_notes(body['notes'], b - a)
            if body.get('absolute') is True:
                notes = [dict(n, start=n['start'] + a, end=n['end'] + a) for n in notes]
            return h.json(200, {'midi': base64.b64encode(p1_melody.to_midi(notes)).decode('ascii')})
        if action in ('create', 'upload'):
            if (body['mode'] == 'audio') != (action == 'upload'):
                raise ValueError('请检查声部文件')
            vid = candidate(store, key, body, data)
            return h.json(201, dict(version=vid, state=store.state(key)))
        raise ValueError('未知编曲请求')
    finally:
        SLOT.release()


def handle(h, store, path, params=None, post=False):
    try:
        return dispatch(h, store, path, params or {}, post)
    except (BrokenPipeError, ConnectionResetError):
        h.close_connection = True
    except (KeyError, TypeError, UnicodeError, json.JSONDecodeError, OverflowError, IndexError):
        return h.json(400, {'error': '编曲数据不完整，请检查输入'})
    except ValueError as exc:
        return h.json(400, {'error': str(exc)[:240]})
    except (OSError, sf.LibsndfileError):
        return h.json(400, {'error': '无法读写音频或工程文件，请检查文件和本机空间'})
    except RuntimeError as exc:
        return h.json(409, {'error': str(exc)[:240]})
