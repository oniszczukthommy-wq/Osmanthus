"""Local-only music visualizer. Run with python -B server.py."""
import argparse
from datetime import datetime
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from threading import BoundedSemaphore
from urllib.parse import parse_qs, unquote, urlencode, urlsplit
import uuid

import numpy as np

if __package__:
    from . import beatmap, library, film_review
    from .pv_assets import JIZURA_CSP, PV_ASSETS
    from .transcribe import transcribe
else:
    import beatmap
    import film_review
    import library
    from pv_assets import JIZURA_CSP, PV_ASSETS
    from transcribe import transcribe

ROOT = Path(__file__).resolve().parent
if not __package__ and (library.ROOT / "native_lyrics.py").is_file():
    # Standalone CLI also needs the workbench's timing and handoff adapters.
    sys.path.append(str(library.ROOT))
WEB = ROOT / "web"
DATA = ROOT / "data"
UPLOADS = DATA / "uploads"
EXPORTS = DATA / "exports"
ENCODERS = BoundedSemaphore(2)
AUDIO_TYPES = {".mp3": "audio/mpeg", ".wav": "audio/wav", ".flac": "audio/flac",
               ".m4a": "audio/mp4", ".aac": "audio/aac", ".ogg": "audio/ogg",
               ".opus": "audio/ogg", ".webm": "audio/webm"}
FPS, BANDS = 30, 48


def media_tool(command, timeout):
    result = subprocess.run(
        [command[0], "-v", "error", *command[1:]], capture_output=True,
        stdin=subprocess.DEVNULL, timeout=timeout, cwd=ROOT,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)
    )
    if result.returncode:
        print(result.stderr.decode("utf-8", "replace")[-700:], file=sys.stderr, flush=True)
        raise ValueError("媒体处理失败，请检查音频或视频格式")
    return result.stdout


def probe(path, audio=False):
    args = ["ffprobe", "-protocol_whitelist", "file", "-show_entries",
            "format=duration,format_name:stream=codec_type,codec_name,duration,nb_frames",
            "-of", "json"]
    if audio:
        args.extend(["-format_whitelist", "mp3,wav,flac,mov,mp4,m4a,3gp,3g2,mj2,aac,ogg,matroska,webm"])
    return json.loads(media_tool([*args, str(path)], 30))


def save_metadata(directory, key, record):
    temporary = directory / (key + ".tmp")
    temporary.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
    temporary.replace(directory / (key + ".json"))


def records(directory):
    for path in sorted(directory.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            yield json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue


@lru_cache(maxsize=1)
def library_snapshot(interval):
    # Cover and range requests share the local catalogue's media digest checks.
    songs = library.songs()
    # Keep verified alignments first. Generated originals may already have
    # line timings even when the user has never opened the lyrics editor.
    try:
        import native_lyrics
    except ImportError:  # optional in the standalone visualizer
        return songs
    by_file = {s['audio']: s for s in songs}
    for folder, state in library._states('workflow/runs'):
        song = by_file.get(str(folder / 'complete.mp3'))
        if not song or (state.get("provider") != "bailian" and state.get("model") != "happyshrimp-2.0"):
            continue
        usage = state.get('music_usage')
        if isinstance(usage, dict):
            song['music_duration'] = usage.get('output_audio_duration')
        if not song['lyrics'] and not song['instrumental']:
            result = native_lyrics.result(state)
            if result:
                song['lyrics'] = [{k: line[k] for k in ('start','end','text','section','estimated')}
                                  for line in result['job']['lines']]
    return songs


def all_songs():
    return [*library_snapshot(int(time.monotonic() / 5)), *records(UPLOADS)]


def find_song(key):
    if key and re.fullmatch(r"mix-[0-9a-f-]{36}",key):
        from mv_bridge import MVHandoffs
        store=MVHandoffs(library.ROOT,'ffmpeg')
        identifier=key[4:]
        meta=store.public(store.read(identifier))
        media=store.audio(identifier)
        base=next((s for s in all_songs() if s['id']==meta['project_id'].replace('-','')[:12]),{})
        instrumental = meta.get("instrumental", base.get("instrumental", False))
        lines = meta.get('timed_lyrics') or base.get('lyrics', [])
        if meta.get('timed_lyrics') and base.get('lyrics'):
            # Handoffs can omit section markers. Transfer only on exact
            # timing and text matches, never overwrite revised lyrics.
            def cue(row):
                return row.get('start'), row.get('end'), row.get('text')
            tags = {cue(row): {k:row[k] for k in ('section','estimated') if k in row}
                    for row in base['lyrics']}
            lines = [{**tags.get(cue(row), {}), **row} for row in lines]
        return dict(id=key, title=meta['title'], artist="Studio · 混音 v"+str(meta.get('revision',0)),
                    duration=meta["duration"],audio=str(media),cover=base.get("cover",""),
                    instrumental=instrumental,
                    music_duration=base.get('music_duration') if meta.get('source_kind')=='generated_original' else None,
                    lyrics=[] if instrumental else lines)
    for song in all_songs():
        if song["id"] == key:
            return song
    raise FileNotFoundError


def public_song(song):
    public = {field: song[field] for field in ("id", "title", "artist", "duration", "lyrics")}
    public["instrumental"] = bool(song.get("instrumental"))
    for field in ("audio", "cover"):
        public[field] = "/media?" + urlencode({"id": song["id"], "type": field}) if song.get(field) else ""
    return public


@lru_cache(maxsize=16)
def music_cues(source, mtime, size, duration, lyrics, music_duration):
    raw = media_tool(["ffmpeg", "-protocol_whitelist", "file", "-i", source,
                      "-map", "0:a:0", "-ac", "1", "-ar", str(beatmap.RATE),
                      "-t", "1200", "-f", "f32le", "pipe:1"], 120)
    return beatmap.analyze(np.frombuffer(raw, dtype="<f4"), duration, json.loads(lyrics), music_duration)


@lru_cache(maxsize=8)
def spectrum(source, mtime):
    # Windows overlap the exact visual frame time. The exported frames and
    # realtime player can read the same 30 Hz trace without playback drift.
    rate, size = 24000, 2048
    data = media_tool(["ffmpeg", "-protocol_whitelist", "file", "-i", source,
                       "-map", "0:a:0", "-ac", "1", "-ar", str(rate),
                       "-t", "1200", "-f", "f32le", "pipe:1"], 120)
    samples = np.frombuffer(data, dtype="<f4")
    if not samples.size:
        raise ValueError("音频没有可用采样")
    hop = rate // FPS
    padded = np.pad(samples, size // 2)
    windows = np.lib.stride_tricks.sliding_window_view(padded, size)[::hop]
    hann = np.hanning(size).astype(np.float32)
    edges = np.geomspace(2, size // 2, BANDS + 1).astype(int)
    for k in range(1, len(edges)):
        edges[k] = max(edges[k], edges[k - 1] + 1)
    levels = np.empty((len(windows), BANDS), dtype=np.float32)
    for pos in range(0, len(windows), 256):
        chunk = windows[pos:pos + 256] * hann
        fft = np.abs(np.fft.rfft(chunk, axis=1))
        levels[pos:pos + len(chunk)] = np.maximum.reduceat(fft, edges[:-1], axis=1)
    # A common floor keeps gaps silent while level normalization brings out
    # high-frequency transients even for bass-heavy tracks.
    db = 20 * np.log10(np.maximum(levels / (size / 4), 1e-6))
    ceiling = np.maximum(np.percentile(db, 98, axis=0), -42)
    values = np.clip((db - ceiling + 40) / 40, 0, 1)
    smooth = np.zeros(BANDS)
    for i, frame in enumerate(values):
        smooth += (frame - smooth) * np.where(frame > smooth, 0.78, 0.23)
        values[i] = smooth
    frames = np.rint(values * 255).astype(np.uint8).tolist()
    return json.dumps({"fps": FPS, "bands": BANDS, "frames": frames}, separators=(",", ":")).encode()


def upload(source, name):
    suffix = Path(name).suffix.lower()
    if suffix not in AUDIO_TYPES:
        raise ValueError("请选择 MP3、WAV、FLAC、M4A、AAC、OGG、Opus 或 WebM 音频")
    info = probe(source, audio=True)
    audio = next((s for s in info.get("streams", []) if s["codec_type"] == "audio"), None)
    if not audio:
        raise ValueError("文件中没有可用的音频")
    duration = float(audio.get("duration") or info["format"].get("duration") or 0)
    # Streaming WebM recordings often lack a duration and seek index. Raw AAC
    # and Apple Lossless also fail in some browsers. Use bounded, seekable PCM.
    if not duration or suffix == ".aac" or audio.get("codec_name") == "alac":
        decoded = source.with_suffix(".wav")
        media_tool(["ffmpeg", "-protocol_whitelist", "file", "-i", str(source),
                    "-map", "0:a:0", "-t", "1201", "-ac", "2", "-ar", "44100",
                    "-c:a", "pcm_s16le", str(decoded)], 120)
        source, suffix = decoded, ".wav"
        duration = float(probe(source, audio=True)["format"].get("duration", 0))
    if not 0 < duration <= 1200:
        raise ValueError("请选择时长不超过 20 分钟的音频")
    key = "upload-" + uuid.uuid4().hex
    target = UPLOADS / (key + suffix)
    song = {"id": key, "title": Path(name).stem[:120], "artist": "本地上传",
            "duration": duration, "audio": str(target), "cover": "", "lyrics": []}
    source.replace(target)
    try:
        save_metadata(UPLOADS, key, song)
    except OSError:
        target.unlink(missing_ok=True)
        raise
    return public_song(song)


def render(source, params):
    song = find_song(params.get("id"))
    fmt = params.get("format")
    fps = int(params.get("fps", "24"))
    start = float(params.get("start", "0"))
    duration = float(params.get("duration", "0"))
    if fmt not in ("mjpeg", "h264") or not 1 <= fps <= 60:
        raise ValueError("不支持的视频编码或帧率")
    if not (0 <= start < song["duration"] and 0 < duration <= song["duration"] - start + 0.1):
        raise ValueError("请检查导出片段的起止时间")
    key = uuid.uuid4().hex
    target = EXPORTS / (key + ".mp4")
    output = source.with_suffix(".mp4")
    video = ["-c:v", "copy"] if fmt == "h264" else [
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p"]
    args = ["ffmpeg", "-fflags", "+genpts", "-r", str(fps), "-f", fmt, "-i", str(source),
            "-ss", str(start), "-protocol_whitelist", "file", "-i", song["audio"],
            "-map", "0:v:0", "-map", "1:a:0", *video, "-t", str(duration),
            "-af", "apad", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            "-movflags", "+faststart", str(output)]
    media_tool(args, max(180, int(duration * 5)))
    tracks = {s["codec_type"]: s for s in probe(output)["streams"]}
    if tracks.get("video", {}).get("codec_name") != "h264" or "audio" not in tracks:
        raise ValueError("导出的画面或音频不完整")
    if abs(float(tracks["video"].get("duration", 0)) - duration) > 1.5 / fps:
        raise ValueError("视频帧不足，请重新导出")
    entry = {"url": f"/exports/{key}.mp4", "title": (params.get("title") or song["title"])[:160],
             "created": datetime.now().astimezone().isoformat(timespec="seconds")}
    output.replace(target)
    try:
        save_metadata(EXPORTS, key, entry)
    except OSError:
        target.unlink(missing_ok=True)
        raise
    return entry


class Handler(BaseHTTPRequestHandler):
    def send_data(self, body, status=200, kind="application/json; charset=utf-8"):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_file(self, path):
        if not path.is_file():
            raise FileNotFoundError
        size = path.stat().st_size
        start, end = 0, size - 1
        header = self.headers.get("Range")
        if header:
            match = re.fullmatch(r"bytes=(\d*)-(\d*)", header)
            if match and any(match.groups()):
                left, right = match.groups()
                if left:
                    start = int(left)
                    if right:
                        end = min(end, int(right))
                else:
                    start = max(0, size - int(right))
            else:
                start = size
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
        kind = AUDIO_TYPES.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if path.suffix in (".mjs", ".js"):
            kind = "text/javascript; charset=utf-8"
        if path.parent == library.ROOT:
            kind = PV_ASSETS.get("/" + path.name, kind)
        self.send_response(206 if header else 200)
        self.send_header("Content-Type", kind)
        if path == library.ROOT / "jizura.html":
            self.send_header("Content-Security-Policy", JIZURA_CSP)
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(end - start + 1))
        if header:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if self.command != "HEAD":
            with path.open("rb") as handle:
                handle.seek(start)
                remaining = end - start + 1
                while remaining > 0:
                    chunk = handle.read(min(remaining, 256 * 1024))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)

    def get(self, path, params):
        if path == "/api/film":
            return self.send_data(film_review.info(EXPORTS,params.get('id')))
        if path in PV_ASSETS:
            return self.send_file(library.ROOT / path[1:])
        if re.fullmatch(r"/[a-z0-9-]+\.webp", path):
            return self.send_file(library.ROOT / "assets/style-covers" / path[1:])
        if path == "/icons.js":
            return self.send_file(library.ROOT / "studio-icons.js")
        if path == "/logo.png":
            return self.send_file(library.ROOT / "assets/brand/osmanthus-logo.png")
        if path == "/api/mix":
            return self.send_data(public_song(find_song(params.get('id'))))
        if path == "/api/songs":
            library_snapshot.cache_clear()
            return self.send_data([public_song(s) for s in all_songs()])
        if path == "/api/exports":
            return self.send_data(list(records(EXPORTS)))
        if path == "/api/beatmap":
            song = find_song(params.get("id"))
            audio = Path(song["audio"])
            stat = audio.stat()
            lyrics = [] if song.get("instrumental") else song.get("lyrics", [])
            music_duration = song.get("music_duration")
            with ENCODERS:
                result = music_cues(str(audio), stat.st_mtime_ns, stat.st_size, song["duration"],
                                    json.dumps(lyrics, ensure_ascii=False),
                                    music_duration if type(music_duration) in (int,float) else None)
            return self.send_data(result)
        if path == "/api/spectrum":
            audio = Path(find_song(params.get("id"))["audio"])
            with ENCODERS:
                frames = spectrum(str(audio), audio.stat().st_mtime_ns)
            return self.send_data(frames)
        if path == "/media":
            field = params.get("type")
            if field not in ("audio", "cover"):
                raise FileNotFoundError
            return self.send_file(Path(find_song(params.get("id"))[field]))
        if re.fullmatch(r"/exports/[a-f0-9]{32}\.mp4", path):
            return self.send_file(EXPORTS / Path(path).name)
        asset = (WEB / (path.lstrip("/") or "index.html")).resolve()
        if not asset.is_relative_to(WEB):
            raise FileNotFoundError
        return self.send_file(asset)

    def post(self, path, params):
        if path in ("/api/film","/api/film-review"):
            limit = 512*1024 if path == "/api/film" else 128
            size = int(self.headers.get("Content-Length","0"))
            if self.headers.get_content_type() != "application/json" or not 0 < size <= limit:
                raise ValueError("请检查审片请求格式")
            action = film_review.attach if path=="/api/film" else film_review.review_film
            return self.send_data(action(EXPORTS,params.get('id'),json.loads(self.rfile.read(size))))
        if path == "/api/transcribe":
            song = find_song(params.get("id"))
            start = float(params.get("start", 0))
            duration = float(params.get("duration", 0))
            language = params.get("language", "auto")
            if not (0 <= start < song["duration"] and 0 < duration <= 60
                    and start + duration <= song["duration"] + .01
                    and language in ("auto", "zh", "en", "ja", "ko")):
                raise ValueError("请选择 60 秒以内的片段和有效语言")
            with ENCODERS:
                lines = transcribe(song["audio"], start, duration, language)
            return self.send_data({"lines": lines})
        if path not in ("/api/upload", "/api/export"):
            raise FileNotFoundError
        length = int(self.headers.get("Content-Length", "0"))
        limit = 200 * 1024**2 if path == "/api/upload" else 2 * 1024**3
        if not 0 < length <= limit:
            return self.send_data({"error": f"请求为空或超过 {limit // 1024**2} MB"}, 413)
        # The main app imports Handler without running this module's CLI.
        (UPLOADS if path == "/api/upload" else EXPORTS).mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=DATA) as folder:
            source = Path(folder) / "source.bin"
            with source.open("wb") as handle:
                while length:
                    data = self.rfile.read(min(length, 1024 * 1024))
                    if not data:
                        raise ValueError("文件传输中断")
                    handle.write(data)
                    length -= len(data)
            with ENCODERS:
                if path == "/api/upload":
                    result = upload(source, params.get("name", ""))
                else:
                    result = render(source, params)
        self.send_data(result)

    def dispatch(self):
        port = self.server.server_port
        self.close_connection = True
        allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        if self.headers.get("Host") not in allowed or (origin and origin not in {"http://" + h for h in allowed}):
            return self.send_data({"error": "仅支持本机同源访问"}, 403)
        try:
            request = urlsplit(self.path.removeprefix("/visualizer") if __package__ else self.path)
            params = {k: v[0] for k, v in parse_qs(request.query).items()}
            action = self.post if self.command == "POST" else self.get
            action(unquote(request.path), params)
        except ConnectionError:
            pass
        except FileNotFoundError:
            self.send_data({"error": "找不到指定歌曲或文件"}, 404)
        except ValueError as exc:
            self.send_data({"error": str(exc)}, 400)
        except subprocess.TimeoutExpired:
            self.send_data({"error": "处理超时，请尝试较短片段"}, 504)
        except Exception:
            import traceback
            traceback.print_exc()
            self.send_data({"error": "媒体服务出错，请重新尝试"}, 500)

    do_GET = do_HEAD = do_POST = dispatch


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8636)
    options = parser.parse_args()
    for tool in ("ffmpeg", "ffprobe"):
        if not shutil.which(tool):
            raise SystemExit(f"找不到 {tool}")
    for directory in (UPLOADS, EXPORTS):
        directory.mkdir(parents=True, exist_ok=True)
    with ThreadingHTTPServer(("127.0.0.1", options.port), Handler) as server:
        print(f"http://127.0.0.1:{options.port}/", flush=True)
        server.serve_forever()
