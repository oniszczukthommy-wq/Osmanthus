"""Local video import, lightweight grayscale sampling and bounded MP4 export."""
import json
import math
from pathlib import Path
import subprocess
import tempfile
import threading
import wave

import numpy as np
from PIL import Image

from p2_reactive import process_frame
from runtime_support import media_binary

_FPS = 30
_SR = 48000
_MAX_SECONDS = 60
_MAX_EDGE = 1280
_VIDEO_FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm'
_AUDIO_FORMATS = _VIDEO_FORMATS + ',wav,mp3,flac,ogg,aac,aiff'
_LOCAL = ['-protocol_whitelist', 'file']
_MAX_ALLOC = ['-max_alloc', str(256 * 1024**2)]
_H264 = ['-c:v', 'libx264', '-threads:v', '4', '-preset', 'veryfast', '-crf', '18',
         '-pix_fmt', 'yuv420p', '-movflags', '+faststart']
_NO_TAGS = ['-map_metadata', '-1', '-map_chapters', '-1', '-sn', '-dn']
_TIMEOUT = 180


def _local(path):
    path = Path(path).resolve()
    if not path.is_file() or not path.stat().st_size:
        raise ValueError('未找到可读取的本地媒体文件')
    return path


def _ffmpeg():
    return [media_binary('ffmpeg'), '-v', 'error', '-nostdin', '-xerror', '-y', *_MAX_ALLOC]


def _input(path, formats=_VIDEO_FORMATS, threads=2):
    # Restrict demuxers too: a local file with a video suffix can be a playlist.
    return [*_LOCAL, '-format_whitelist', formats, '-threads', str(threads), '-i', path]


def _run(cmd, message, timeout=_TIMEOUT):
    try:
        return subprocess.run(cmd, check=True, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              timeout=timeout).stdout
    except subprocess.TimeoutExpired as exc:
        raise ValueError('媒体处理超时，请缩短视频或降低分辨率') from exc
    except FileNotFoundError as exc:
        raise ValueError('缺少 FFmpeg 或 ffprobe，请检查本地媒体工具') from exc
    except (subprocess.CalledProcessError, OSError) as exc:
        raise ValueError(message) from exc


def _duration(value):
    if (isinstance(value, bool) or not isinstance(value, (int, float, np.floating)) or
            not 0 < value <= _MAX_SECONDS):
        raise ValueError('请使用时长不超过 60 秒的有效视频')
    return float(value)


def probe(file):
    """Inspect one local video. Width and height respect its display rotation."""
    path = _local(file)
    if path.suffix.lower() not in {'.mp4', '.mov', '.webm'}:
        raise ValueError('视频仅支持 MP4、MOV 和 WebM 格式')
    fields = ('format=format_name,duration:stream=codec_type,width,height,duration:'
              'stream_tags=rotate:stream_disposition=attached_pic:stream_side_data_list')
    raw = _run([media_binary('ffprobe'), '-v', 'error', *_MAX_ALLOC, *_LOCAL,
                '-format_whitelist', _VIDEO_FORMATS, '-show_entries', fields,
                '-of', 'json', path], '视频无法读取，请检查文件格式与完整性', timeout=15)
    try:
        info = json.loads(raw)
        streams = info['streams']
        video = next(s for s in streams if s.get('codec_type') == 'video'
                     and not s.get('disposition', {}).get('attached_pic'))
        w, h = int(video['width']), int(video['height'])
        rotation = next((side['rotation'] for side in video.get('side_data_list', [])
                         if 'rotation' in side), video.get('tags', {}).get('rotate', 0))
        if round(float(rotation) / 90) % 2:
            w, h = h, w
        duration = float(info['format'].get('duration') or video['duration'])
        stream_duration = float(video.get('duration') or duration)
    except (ValueError, KeyError, TypeError, StopIteration, OverflowError) as exc:
        raise ValueError('视频缺少可用的画面或时长信息') from exc
    if min(w, h) < 2 or max(w, h) > 8192 or w * h > 8192 * 4320:
        raise ValueError('视频分辨率无效或过大，请先降低分辨率')
    _duration(stream_duration)
    return dict(duration=_duration(duration), width=w, height=h,
                has_audio=any(s.get('codec_type') == 'audio' for s in streams))


def _audio_filter(duration):
    # Preserve the track's timestamp relative to the container, including a
    # delayed audio start. Pad/trim to a sample count, not a codec packet count.
    count = round(duration * _SR)
    return f'aresample={_SR}:async=1:first_pts=0,apad=whole_len={count},atrim=end_sample={count}'


def _publish_pair(stage, folder):
    """Only replace a complete pair. Restore previous imports if a move fails."""
    changes = []
    try:
        for name in ('original.wav', 'preview.mp4'):
            target, backup = folder / name, stage / ('old-' + name)
            if target.is_file() or target.is_symlink():
                target.replace(backup)
            changes.append((target, backup))
            (stage / name).replace(target)
    except OSError:
        for target, backup in reversed(changes):
            if backup.is_file() or backup.is_symlink():
                backup.replace(target)
            elif target.is_file():
                target.unlink()
        raise


def extract(file, folder):
    """Normalize display orientation, timestamps and output sizes before editing."""
    source = _local(file)
    meta = probe(source)
    folder = Path(folder).resolve()
    folder.mkdir(parents=True, exist_ok=True)
    duration = meta['duration']
    count = math.ceil(duration * _FPS)
    # Transcoding lets FFmpeg apply the display matrix exactly once. Correct
    # anamorphic footage to square pixels and never upscale beyond 1280.
    vf = (f'fps={_FPS}:start_time=0:round=near,'
          f"scale=w='max(2,2*round(min(iw*sar,min({_MAX_EDGE},{_MAX_EDGE}*dar))/2))':"
          f"h='max(2,2*round(min(ih,min({_MAX_EDGE},{_MAX_EDGE}/dar))/2))',"
          "setsar=1,tpad=stop_mode=clone:stop_duration=60,"
          f'trim=end_frame={count},setpts=N/({_FPS}*TB)')
    with tempfile.TemporaryDirectory(dir=folder, prefix='.import-') as tmp:
        stage = Path(tmp)
        audio, video = stage / 'original.wav', stage / 'preview.mp4'
        cmd = [*_ffmpeg(), *_input(source), '-map', '0:V:0', *_NO_TAGS, '-an',
               '-vf', vf, *_H264, video]
        if meta['has_audio']:
            cmd += ['-map', '0:a:0', *_NO_TAGS, '-vn', '-af', _audio_filter(duration),
                    '-ar', str(_SR), '-ac', '2', '-c:a', 'pcm_s16le', audio]
        _run(cmd, '视频转码失败，请检查画面和原声是否可以正常解码')
        if not meta['has_audio']:
            with wave.open(str(audio), 'wb') as wav:
                wav.setparams((2, 2, _SR, 0, 'NONE', 'not compressed'))
                wav.writeframes(bytes(round(duration * _SR) * 4))
        with wave.open(str(audio), 'rb') as wav:
            if wav.getnframes() != round(duration * _SR):
                raise ValueError('原声时长与画面不一致，请更换视频')
        check = probe(video)
        if (check['has_audio'] or max(check['width'], check['height']) > _MAX_EDGE
                or round(check['duration'] * _FPS) != count):
            raise ValueError('视频预览转码不完整，请更换视频')
        _publish_pair(stage, folder)
    return meta


def frames(folder):
    """At most 720 reduced grayscale frames, keeping raw data under 4 MB."""
    source = _local(Path(folder) / 'preview.mp4')
    raw = _run([*_ffmpeg(), *_input(source, threads=6), '-map', '0:V:0', '-an', '-vf',
                'fps=12:start_time=0:round=near:eof_action=pass,scale=96:54:flags=area,format=gray',
                '-threads', '1',
                '-frames:v', str(12 * _MAX_SECONDS), '-f', 'rawvideo', 'pipe:1'],
               '无法提取画面分析样本', timeout=60)
    if not raw or len(raw) % (54 * 96):
        raise ValueError('视频画面不完整')
    return np.frombuffer(raw, dtype=np.uint8).reshape(-1, 54, 96)


def _curves(controls, count):
    if not isinstance(controls, dict):
        raise ValueError('缺少视频动效设置')
    curves = []
    for name, cap in [('zoom', 1.06), ('brightness', 1.12)]:
        curve = controls.get(name)
        if not isinstance(curve, (list, tuple, np.ndarray)) or len(curve) != count:
            raise ValueError('动效曲线与视频长度不一致')
        values = np.asarray(curve)
        if (values.ndim != 1 or values.dtype.kind not in 'fiu' or not np.isfinite(values).all()
                or values.min() < 1 or values.max() > cap):
            raise ValueError('视频动效曲线超出有效范围')
        curves.append(values)
    return curves


def _transcode(source, size, curves, encode, painter=None):
    # Stream only a single frame at a time. A watchdog covers both blocking
    # reads/writes and process waits, including failure of the other pipe.
    width, height = size
    nbytes = width * height * 3
    zoom, brightness = curves
    decode = [*_ffmpeg(), *_input(source), '-map', '0:V:0', '-an',
              '-frames:v', str(len(zoom)), '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']
    processes = []
    expired = threading.Event()

    def abort():
        for proc in processes:
            if proc.poll() is None:
                proc.kill()

    def timeout():
        expired.set()
        abort()

    timer = threading.Timer(_TIMEOUT, timeout)
    try:
        dec = subprocess.Popen(decode, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL)
        processes.append(dec)
        enc = subprocess.Popen(encode, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL)
        processes.append(enc)
        timer.start()
        for frame, (scale, gain) in enumerate(zip(zoom, brightness)):
            data = dec.stdout.read(nbytes)
            if len(data) != nbytes:
                raise ValueError('预览帧不足，请重新导入视频')
            overlay = painter.overlay(frame) if painter else None
            if scale != 1 or gain != 1 or overlay:
                image = Image.frombytes('RGB', size, data)
                if scale != 1 or gain != 1:
                    image = process_frame(image, scale, gain)
                if overlay:
                    strip, position = overlay
                    image.paste(strip, position, strip)
                data = image.tobytes()
            enc.stdin.write(data)
        enc.stdin.close()
        if dec.wait() or enc.wait():
            raise ValueError('视频编码未完成，请检查混音文件与磁盘空间')
    except OSError as exc:
        raise ValueError('视频编码失败，请检查 FFmpeg、混音文件与磁盘空间') from exc
    finally:
        timer.cancel()
        abort()
        for proc in processes:
            proc.wait()
            for pipe in (proc.stdin, proc.stdout):
                if pipe is not None and not pipe.closed:
                    try:
                        pipe.close()
                    except BrokenPipeError:
                        pass
        if expired.is_set():
            raise ValueError('视频渲染超时，请缩短片段再试')


def render(folder, mix_path, controls, output, duration, *, captions=None):
    """Mux only the chosen mix, without adding the source audio a second time."""
    duration = _duration(duration)
    count = math.ceil(duration * _FPS)
    curves = _curves(controls, count)
    source = _local(Path(folder) / 'preview.mp4')
    mix = _local(mix_path)
    meta = probe(source)
    size = meta['width'], meta['height']
    preview_count = round(meta['duration'] * _FPS)
    if max(size) > _MAX_EDGE or preview_count < count:
        raise ValueError('视频预览长度或尺寸无效，请重新导入')
    output = Path(output).absolute()
    if output.resolve() in {source, mix, source.parent / 'original.wav'}:
        raise ValueError('导出路径不能覆盖输入媒体')
    output.parent.mkdir(parents=True, exist_ok=True)
    painter = None
    if captions and captions.get('rows'):
        from score_captions import Painter
        painter = Painter(size, captions, _FPS)
    reuse = painter is None and preview_count == count and all(np.all(c == 1) for c in curves)
    with tempfile.TemporaryDirectory(dir=output.parent, prefix='.render-') as tmp:
        target = Path(tmp) / 'video.mp4'
        video_input = (_input(source) if reuse else
                       ['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-video_size', f'{size[0]}x{size[1]}',
                        '-framerate', str(_FPS), '-protocol_whitelist', 'pipe', '-i', 'pipe:0'])
        codec = ['-c:v', 'copy', '-movflags', '+faststart'] if reuse else _H264
        encode = [*_ffmpeg(), *video_input, *_input(mix, _AUDIO_FORMATS), '-map', '0:v:0',
                  '-map', '1:a:0', *_NO_TAGS, *codec, '-af', _audio_filter(duration),
                  '-c:a', 'aac', '-ar', str(_SR), '-ac', '2', '-b:a', '192k', target]
        if reuse:
            _run(encode, '无法合成视频，请检查混音文件与磁盘空间')
        else:
            _transcode(source, size, curves, encode, painter)
        check = probe(target)
        if not check['has_audio'] or abs(check['duration'] - duration) > 1 / _FPS + .001:
            raise ValueError('视频或混音输出不完整')
        target.replace(output)
    return output
