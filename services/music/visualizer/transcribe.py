"""Draft lyric timings for a local clip, using FFmpeg's whisper.cpp filter."""
import math
from functools import lru_cache
from pathlib import Path
import re
import subprocess


if not __package__:
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from studio_paths import LEGACY

ROOT = LEGACY / 'visualizer'
MODEL = "models/ggml-small-q5_1.bin"


@lru_cache(maxsize=1)
def available():
    """Report this engine only when both the local model and filter exist."""
    if not (ROOT / MODEL).is_file():
        return False
    try:
        result = subprocess.run(
            ["ffmpeg", "-hide_banner", "-filters"], capture_output=True, timeout=5,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)
        )
        return result.returncode == 0 and b" whisper " in result.stdout
    except (OSError, subprocess.TimeoutExpired):
        return False


def _seconds(stamp):
    hours, minutes, seconds, millis = map(int, re.split("[:,]", stamp))
    return ((hours * 3600 + minutes * 60 + seconds) * 1000 + millis) / 1000


def transcribe(path, start, duration, language="auto"):
    """Return editable lyric candidates timed relative to the selection."""
    start, duration = float(start), float(duration)
    if not math.isfinite(start) or start < 0 or not 0 < duration <= 60:
        raise ValueError("请选择不超过 60 秒的音乐片段")
    if not isinstance(language, str) or not re.fullmatch(r"auto|[a-z]{2,3}", language):
        raise ValueError("请选择有效的识别语言")
    if not (ROOT / MODEL).is_file():
        raise ValueError("未安装本地歌词识别模型")
    audio = Path(path).resolve(strict=True)
    # Input trim bounds decoding. Reset the time base before running Whisper
    # so every segment uses the same clip-relative clock as the preview.
    filters = (
        "aresample=16000,aformat=channel_layouts=mono,asetpts=PTS-STARTPTS,"
        f"whisper=model={MODEL}:language={language}:queue=20:max_len=14:"
        "use_gpu=0:destination=-:format=srt"
    )
    result = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
         "-ss", str(start), "-t", str(duration), "-i", str(audio),
         "-map", "0:a:0", "-af", filters, "-f", "null", "-"],
        cwd=ROOT, capture_output=True, timeout=150,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)
    )
    if result.returncode:
        raise ValueError("本地识别失败，请检查音频或手动添加歌词")

    segments = []
    srt = result.stdout.decode("utf-8", errors="replace").replace("\r", "")
    for block in re.split(r"\n\s*\n", srt.strip()):
        lines = block.strip().splitlines()
        if len(lines) < 3 or " --> " not in lines[1]:
            continue
        begin, end = map(_seconds, lines[1].split(" --> "))
        begin = max(begin, segments[-1]["end"] if segments else 0)
        end = min(end, duration)
        text = " ".join(lines[2:]).strip()
        if text and end > begin:
            segments.append({"start": begin, "end": end, "text": text})
    return segments
