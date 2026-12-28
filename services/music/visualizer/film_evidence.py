"""Local observations for short MV exports, in seconds from the start of the film.

Black and stationary intervals are review candidates, not generation failures.
Track timestamps cannot establish meaningful sync between picture and music.
"""

from fractions import Fraction
import json
import math
from pathlib import Path
import re
import subprocess

import numpy as np


_WIDTH, _HEIGHT = 64, 36
_MAX_FRAMES = 60 * 60 + 2
_INPUT = ["-protocol_whitelist", "file", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2"]


def _run(args):
    try:
        return subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                              check=True, timeout=40)
    except (OSError, subprocess.SubprocessError) as exc:
        raise ValueError("无法读取成片的音视频轨或画面") from exc


def _number(value):
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def _tracks(path):
    result = _run(["ffprobe", "-v", "error", *_INPUT, "-show_entries",
                   "format=duration,start_time:stream=codec_type,start_time,duration,"
                   "avg_frame_rate:stream_disposition=attached_pic", "-of", "json", path])
    info = json.loads(result.stdout)
    tracks = info.get("streams", [])
    video = next((s for s in tracks if s["codec_type"] == "video"
                  and not s.get("disposition", {}).get("attached_pic")), None)
    audio = next((s for s in tracks if s["codec_type"] == "audio"), None)
    if not video:
        raise ValueError("成片没有可读的视频轨")
    container = info.get("format", {})
    duration = _number(container.get("duration"))
    # The final encoded frame may extend just past the requested 60 s endpoint.
    if duration is None or not 1.9 <= duration <= 60.25:
        raise ValueError("请选择 2 至 60 秒的成片")
    try:
        fps = float(Fraction(video["avg_frame_rate"]))
    except (KeyError, ValueError, ZeroDivisionError, OverflowError):
        fps = 0.
    if not 1 <= fps <= 60.01:
        raise ValueError("当前成片帧率不支持逐帧检查")
    return duration, _number(container.get("start_time")) or 0., fps, video, audio


def _frames(path, origin):
    # Use each decoded frame's presentation timestamp, not frame index / mean FPS.
    result = _run(["ffmpeg", "-hide_banner", "-v", "info", "-nostats", "-xerror",
                   "-copyts", "-threads", "2", "-filter_threads", "1", *_INPUT, "-i", path,
                   "-map", "0:V:0", "-an", "-sn", "-dn", "-vf",
                   f"scale={_WIDTH}:{_HEIGHT}:flags=area,format=rgb24,showinfo",
                   "-fps_mode", "passthrough", "-frames:v", str(_MAX_FRAMES + 1),
                   "-f", "rawvideo", "pipe:1"])
    pixels = np.frombuffer(result.stdout, dtype=np.uint8).reshape(-1, _HEIGHT, _WIDTH, 3)
    stamps = re.findall(rb"\bn:\s*\d+\s+pts:\s*-?\d+\s+pts_time:(\S+)", result.stderr)
    if not 2 <= len(pixels) <= _MAX_FRAMES or len(stamps) != len(pixels):
        raise ValueError("成片帧数或时间戳异常")
    times = np.array(stamps, dtype=float) - origin
    if not np.isfinite(times).all() or np.any(np.diff(times) <= 0):
        raise ValueError("无法核实成片的帧时间")
    return times, pixels


def _difference(first, second):
    # Subtraction on uint8 would wrap and turn small darkening into a large jump.
    return np.abs(np.subtract(first, second, dtype=np.int16)).mean(axis=(-3, -2, -1)) / 2.55


def _cuts(shots, frames, times, motion):
    changes = []
    edges = times[1:]
    for prev, shot in zip(shots, shots[1:]):
        target = float(shot["start"])
        radius = min(.25, .48 * (target - prev["start"]), .48 * (shot["end"] - target))
        nearby = np.flatnonzero(np.abs(edges - target) <= radius)
        hit = None
        if nearby.size:
            # A cut must rise above both the absolute noise floor and local motion.
            baseline = np.median(motion[np.abs(edges - target) <= .5])
            for k in nearby[np.argsort(-motion[nearby])]:
                if motion[k] < max(4., 2.6 * baseline):
                    break
                if ((k + 2 < len(frames) and _difference(frames[k], frames[k+2]) < .45 * motion[k]) or
                        (k > 0 and _difference(frames[k-1], frames[k+1]) < .45 * motion[k])):
                    continue  # reject both edges of a single-frame flash
                hit = int(k)
                break
        changes.append({
            "id": shot["id"], "planned": round(target, 3),
            "observed": round(float(edges[hit]), 3) if hit is not None else None,
            "deltaMs": round((float(edges[hit]) - target) * 1000) if hit is not None else None,
            "changePct": round(float(motion[hit]), 2) if hit is not None else None,
        })
    return changes


def _spans(mask):
    edges = np.flatnonzero(np.diff(np.r_[False, mask, False]))
    return zip(edges[::2], edges[1::2])


def _holds(frames, times, motion, video_end):
    # Stay conservative on dark night scenes and slow camera moves. A dim but
    # detailed image is not a blackout. Disjoint runs must not be merged.
    dark = (frames.max(axis=3) <= 8).mean(axis=(1, 2)) >= .995
    fixed = (motion <= .13) & ~dark[1:] & ~dark[:-1]
    boundaries = np.r_[times, video_end]

    def span(first, stop):
        return {"start": round(float(times[first]), 3), "end": round(float(boundaries[stop]), 3)}

    black = [span(i, j) for i, j in _spans(dark) if boundaries[j] - times[i] >= .49]
    still = []
    for i, j in _spans(fixed):
        # motion[k] compares frames k and k+1. Test drift against the first
        # frame as well, so a slow fade is not reported as a freeze.
        if boundaries[j+1] - times[i] < .99:
            continue
        probes = frames[np.linspace(i, j, min(12, j - i + 1), dtype=int)]
        if _difference(probes, frames[i]).max() <= .6:
            still.append(span(i, j+1))
    return black, still


def inspect_film(path, shots):
    """Measure local MP4 tracks and cuts without reading source audio or user prompts.

    shots contain id/start/end on a contiguous timeline relative to the film.
    Positive audio deltas mean audio starts/ends later than video. changePct is
    the mean absolute RGB change across the detected transition, scaled 0–100.
    A null observed time means no clear abrupt cut, not a missing shot.
    """
    if not isinstance(shots, list) or not 1 <= len(shots) <= 150:
        raise ValueError("请选择有效的分镜时间表")
    previous = 0.
    for shot in shots:
        if not isinstance(shot, dict) or not isinstance(shot.get("id"), str):
            raise ValueError("分镜信息不完整")
        start, end = shot.get("start"), shot.get("end")
        if not all(type(x) in (int, float) and math.isfinite(x) for x in (start, end)) or \
                abs(start - previous) > .002 or not 0 <= start < end:
            raise ValueError("分镜须从成片 0 秒开始且时间连续")
        previous = end

    source = str(Path(path).resolve())
    duration, origin, fps, video, audio = _tracks(source)
    times, frames = _frames(source, origin)
    motion = _difference(frames[1:], frames[:-1])
    v_start = _number(video.get("start_time"))
    v_duration = _number(video.get("duration"))
    video_end = (v_start + v_duration - origin if v_start is not None and v_duration is not None
                 else min(duration, float(times[-1]) + 1 / fps))
    black, still = _holds(frames, times, motion, video_end)
    flags = []
    tolerance = max(.12, 2 / fps)
    start_delta = end_delta = None
    if audio is None:
        flags.append("missing_audio")
    else:
        a_start = _number(audio.get("start_time"))
        a_duration = _number(audio.get("duration"))
        if a_start is not None and v_start is not None:
            offset = a_start - v_start
            start_delta = round(offset * 1000)
            if abs(offset) > tolerance:
                flags.append("av_start_offset")
            if a_duration is not None and v_duration is not None:
                end_delta = round((offset + a_duration - v_duration) * 1000)
                if abs(end_delta) > tolerance * 1000:
                    flags.append("av_end_offset")
    if abs(video_end - previous) > tolerance:
        flags.append("timeline_mismatch")
    return {"duration": round(duration, 3), "fps": round(fps, 3), "hasAudio": audio is not None,
            "audioStartDeltaMs": start_delta, "audioEndDeltaMs": end_delta,
            "cuts": _cuts(shots, frames, times, motion), "black": black, "still": still, "flags": flags}


def silent_intervals(path):
    """Report sustained near-silence instead of inferring it from a missing lyric."""
    from array import array
    import sys
    run = _run(['ffmpeg','-nostdin','-v','error', *_INPUT, '-i',str(path),
                '-map','0:a:0','-t','60.2','-vn','-ac','2','-ar','16000','-f','s16le','pipe:1'])
    samples=array('h',run.stdout)
    if sys.byteorder!='little':
        samples.byteswap()
    steps=640  # 20 ms, two channels
    spans=[]
    start=None
    for i in range(0,len(samples),steps):
        block=samples[i:i+steps]
        if max(abs(max(block)),abs(min(block)))<33:
            if start is None:
                start=i
        elif start is not None:
            if i-start>=16000:
                spans.append({'start':round(start/32000,3),'end':round(i/32000,3)})
            start=None
    if start is not None and len(samples)-start>=16000:
        spans.append({'start':round(start/32000,3),'end':round(len(samples)/32000,3)})
    return spans
