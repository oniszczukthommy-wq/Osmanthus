"""Read completed Osmanthus songs without launching the workbench or any jobs."""

from functools import lru_cache
from hashlib import file_digest, sha256
import json
import math
from pathlib import Path
from uuid import UUID


ROOT = Path(__file__).resolve().parent.parent
if not (ROOT / 'studio.js').is_file():
    ROOT = ROOT / 'Osmanthus/music-workbench/validation/track-edit-e2e-20261024'


def _states(directory):
    for path in (ROOT / directory).glob("*/state.json"):
        try:
            identifier = UUID(path.parent.name)
            state = json.loads(path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            continue
        if isinstance(state, dict) and state.get("id") == str(identifier):
            yield path.parent, state


@lru_cache(maxsize=64)
def _audio_digest(audio, modified_ns, size):
    # A cover or Range request must not reread every complete song in the library.
    with audio.open("rb") as handle:
        return file_digest(handle, "sha256").hexdigest()


def _aligned_lines(job, audio, candidates):
    if not candidates:
        return []
    stat = audio.stat()
    audio_hash = _audio_digest(audio, stat.st_mtime_ns, stat.st_size)
    lyrics_hash = sha256((job.get("lyrics") or "").encode()).hexdigest()
    for folder, state in sorted(candidates, key=lambda item: item[1].get("created_at", 0), reverse=True):
        if state.get("source_sha256") != audio_hash or state.get("lyrics_sha256") != lyrics_hash:
            continue
        try:
            raw = (folder / "timing.json").read_bytes()
            if sha256(raw).hexdigest() != state.get("timing_sha256"):
                continue
            lines = []
            previous_end = 0
            for line in json.loads(raw)["lines"]:
                start, end = float(line["start"]), float(line["end"])
                if not previous_end <= start < end <= job["duration_seconds"] + 0.05:
                    raise ValueError("Invalid lyric interval")
                lines.append({"start": start, "end": end, "text": line["text"]})
                previous_end = end
            return lines
        except (OSError, KeyError, ValueError, TypeError):
            continue
    return []


def songs():
    """Return absolute media paths for the local server, never for direct API output."""
    covers = {}
    title_covers = {}
    for folder, state in _states("artwork"):
        cover = folder / "cover.png"
        if state.get("stage") == "ready" and cover.is_file():
            covers[state.get("project_id")] = str(cover)
            title_covers[state.get("title")] = str(cover)

    timings = {}
    for folder, state in _states("lyric-jobs"):
        if state.get("stage") == "ready":
            timings.setdefault(state.get("project_id"), []).append((folder, state))

    result = []
    for folder, job in _states("workflow/runs"):
        audio = folder / "complete.mp3"
        duration = job.get("duration_seconds")
        if not job.get("download_ready") or not audio.is_file():
            continue
        if not isinstance(duration, (int, float)) or not math.isfinite(duration) or duration <= 0:
            continue
        title = job.get("title") or "未命名歌曲"
        identifier = job["id"]
        try:
            lines = _aligned_lines(job, audio, timings.get(identifier))
        except OSError:
            continue
        result.append({
            "id": UUID(identifier).hex[:12],
            "title": title + (" · B版" if job.get("candidate_slot") == "B" else ""),
            "artist": job.get("artist") or "Osmanthus",
            "instrumental": bool(job.get("instrumental")),
            "duration": duration,
            "audio": str(audio),
            "cover": covers.get(identifier) or title_covers.get(title, ""),
            "lyrics": [] if job.get("instrumental") else lines,
        })
    # Projects imported from external four-stem audio keep the lossless source.
    import wave
    for entry in (ROOT / 'projects').glob('*/upload.json'):
        try:
            key = UUID(entry.parent.name).hex[:12]
            info = json.loads(entry.read_text(encoding='utf-8-sig'))
            source = entry.parent / 'data/original.wav'
            if source.is_symlink() or not source.is_file():
                continue
            try:
                with wave.open(str(source)) as stream:
                    duration = stream.getnframes()/stream.getframerate()
            except wave.Error:
                import soundfile as sf
                duration = sf.info(str(source)).duration
            result.append({'id':key,'title':info.get('title') or '导入歌曲',
                'artist':'Studio · 分轨工程','duration':duration,'audio':str(source),'lyrics':[],'cover':''})
        except (OSError,ValueError,ImportError,RuntimeError,EOFError):
            continue
    return sorted(result, key=lambda s: (
        not s["lyrics"], not s["cover"], s["title"] != "绕远路回家", s["title"].endswith(" · B版"), s["title"]
    ))
