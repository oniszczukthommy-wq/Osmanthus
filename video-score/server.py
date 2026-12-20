"""桂花本地视频配乐台。"""
import hashlib
import json
import math
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4
import ark_score
import studio_score
import scene_brief
import scene_vision
import mixing
import smart_cut

ROOT = Path(__file__).resolve().parent
WORKBENCH = Path(os.environ.get('OSMANTHUS_SCENE_LIBRARY',
    ROOT.parent/'music-workbench'/'validation'/'track-edit-e2e-20261024')).resolve()
MEDIA = ROOT / 'media'
LIMIT = 80 * 1024 * 1024
PORT = int(os.environ.get('MUSIC_SCORE_PORT', '8626'))
EDITOR_PORT = int(os.environ.get('MUSIC_EDITOR_PORT', '8603'))
LOCK = threading.Lock()
ALLOWED_INPUT = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mov,matroska,webm,avi,mp3,wav,aac,flac,ogg,asf,png_pipe,jpeg_pipe,webp_pipe']
VIDEO_ID = r'[0-9a-f]{32}'
AUDIO_FILE = mixing.TRACK


def run(command):
    proc = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120,
                          creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if proc.returncode:
        raise ValueError('无法解码这份素材，请尝试标准 MP4、MOV 或音频文件。')
    return proc.stdout


def ffmpeg(*args):
    return run(['ffmpeg', '-v', 'error', '-nostdin', '-y', *map(str, args)])


def info(path):
    return json.loads(run(['ffprobe', '-v', 'error', *ALLOWED_INPUT, '-show_format', '-show_streams', '-of', 'json', str(path)]))


def stream(metadata, kind):
    return next((s for s in metadata['streams'] if s['codec_type'] == kind and not s.get('disposition', {}).get('attached_pic')), None)


def seconds(metadata, track):
    for candidate in (track.get('duration'), metadata['format'].get('duration')):
        try:
            value = float(candidate)
            if math.isfinite(value) and value > 0:
                return value
        except (TypeError, ValueError):
            pass
    raise ValueError('无法取得素材时长。')


def enrich(folder, video):
    # Reuse offline analysis too, but refresh if optional models change.
    models = [name for name in ('vision.onnx', 'scenes.npz', 'silero_vad.onnx')
              if (scene_vision.MODEL/name).is_file()]
    if video.get('analysisVersion') == scene_brief.VERSION and video.get('analysisModels') == models:
        return video
    result = {**video, **scene_brief.analyze(folder,video['id'],video['duration'])}
    result['analysisModels'] = models
    result['speech'] = mixing.speech(ffmpeg,folder/'video.mp4',video['duration']) if video['hasOriginal'] else []
    if video.get('image'):
        result['suggestion'] = result['suggestion'].replace('的视频写','的静态照片短片写')
    tmp = folder/('info-'+uuid4().hex+'.tmp')
    try:
        tmp.write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8')
        tmp.replace(folder/'info.json')
    finally:
        tmp.unlink(missing_ok=True)
    return result


def analyze(source, digest, image_seconds=12, *, excerpt=None):
    with source.open('rb') as handle:
        header = handle.read(12)
    image = header.startswith((b'\xff\xd8\xff', b'\x89PNG\r\n\x1a\n')) or header[8:] == b'WEBP'
    if image:
        if not 4 <= image_seconds <= 60:
            raise ValueError('照片配乐时长支持 4 至 60 秒。')
        digest = hashlib.sha256(f'{digest}-image-{image_seconds}'.encode()).hexdigest()[:32]
    folder = MEDIA / digest
    with LOCK:
        if (folder/'info.json').is_file():
            return enrich(folder,json.loads((folder/'info.json').read_text(encoding='utf-8')))
        m = info(source)
        v = stream(m,'video')
        if not v:
            raise ValueError('需要含画面的视频。')
        if image and m['format']['format_name'] not in ('jpeg_pipe','png_pipe','webp_pipe'):
            raise ValueError('请选择 JPG、PNG 或 WebP 静态图片。')
        dur = excerpt["duration"] if excerpt else image_seconds if image else seconds(m,v)
        if not 4 <= dur <= 60.001:
            raise ValueError('请选择 4 至 60 秒的视频。')
        if max(v['width'],v['height']) > 8192 or v['width']*v['height'] > 35000000:
            raise ValueError('请先缩小视频画幅。')
        temp = Path(tempfile.mkdtemp(dir=MEDIA))
        try:
            rotation = next((s['rotation'] for s in v.get('side_data_list',[]) if 'rotation' in s), 0)
            w,h = v['width'],v['height']
            if abs(rotation)%180 == 90:
                w,h = h,w
            bw,bh = (960,960) if 0.82 <= w/h <= 1.22 else ((1280,720) if w>h else (720,1280))
            vf = f'fps=24,scale={bw}:{bh}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad={bw}:{bh}:(ow-iw)/2:(oh-ih)/2,setsar=1'
            out = temp/'video.mp4'
            if image:
                vf += f',tpad=stop_mode=clone:stop_duration={dur}'
            ffmpeg(*ALLOWED_INPUT,'-i',source,'-map',f"0:{v['index']}",'-map','0:a:0?', '-t', dur, '-vf',vf,'-pix_fmt','yuv420p','-c:v','libx264','-preset','veryfast','-crf','19','-c:a','aac','-ac','2','-ar','48000','-movflags','+faststart',out)
            norm = info(out)
            dur = round(seconds(norm,stream(norm,'video')),3)
            video = dict(id=digest,duration=dur,image=image,video=f'/media/{digest}/video.mp4',hasOriginal=bool(stream(norm,'audio')))
            if excerpt:
                video.update(parent=excerpt["id"],image=excerpt["image"])
            result = enrich(temp, video)
            temp.rename(folder)
            return result
        finally:
            if temp.exists():
                shutil.rmtree(temp)


def current(ident):
    if not isinstance(ident,str) or not re.fullmatch(VIDEO_ID,ident) or not (MEDIA/ident/'info.json').is_file():
        raise ValueError('请先上传或选择示例视频。')
    folder = MEDIA/ident
    return folder,json.loads((folder/'info.json').read_text(encoding='utf-8'))


def import_track(ident, source):
    folder,video = current(ident)
    metadata = info(source)
    a = stream(metadata,'audio')
    if not a:
        raise ValueError('这个文件没有音轨，请选择从即梦导出的音频或有声视频。')
    length = seconds(metadata,a)
    dur = video['duration']
    name = f'track-{uuid4().hex}.m4a'
    note = ''
    filters = ['aresample=48000','asetpts=PTS-STARTPTS']
    if length > dur+0.1:
        filters += [f'afade=t=out:st={max(0,dur-0.35)}:d=0.35']
        note = '配乐较长，已按画面时长截取并在末尾淡出。'
    if length < dur-0.1:
        note = f'配乐比视频短 {dur-length:.1f} 秒，末尾已补静音。'
    filters += ['apad',f'atrim=duration={dur}']
    extra = []
    if length > dur+0.1:
        # Non-public source copy for phrase-aware edits. Don't archive uploaded video.
        extra = ['-map',f"0:{a['index']}",'-vn','-ar','48000','-t',smart_cut.MAX_SOURCE,
                 '-c:a','aac','-b:a','192k','-ac','2',folder/('source-'+name)]
        note += f' 智能卡点可使用原音乐前 {smart_cut.MAX_SOURCE} 秒。' if length > smart_cut.MAX_SOURCE else ' 智能卡点可利用原曲尾段。'
    ffmpeg(*ALLOWED_INPUT,'-i',source,'-map',f"0:{a['index']}",'-vn','-af',','.join(filters),'-c:a','aac','-b:a','192k','-ac','2','-movflags','+faststart',folder/name,*extra)
    return dict(id=ident,audio=f'/media/{ident}/{name}',providerLabel='导入的音轨',hasVideo=bool(stream(metadata,'video')),note=note)


def save_version(result, base=None):
    folder, video = current(result['id'])
    track = mixing.track_path(folder, result['audio'])
    if base:
        original = studio_score._read(base.with_suffix('.json'))
        for key in ('hasVideo','credit','title'):
            if key in original:
                result[key] = original[key]
    if video.get('speech'):
        result['ducked'] = mixing.duck(ffmpeg, folder, video, track)
    studio_score._write(track.with_suffix('.json'), result)
    return result


def versions(video):
    folder = MEDIA/video['id']
    paths = sorted(folder.glob('track-*.json'), key=lambda f:f.stat().st_mtime, reverse=True)
    history = [studio_score._read(f) for f in paths if f.with_suffix('.m4a').is_file()]
    latest = studio_score.with_latest(folder,video).get('latestScore')
    if latest and not any(v['audio']==latest['audio'] for v in history):
        history.append(save_version(latest))
    if history:
        return {**video,'versions':history,'latestScore':history[0]}
    return video


def smart_version(params):
    folder, video = current(params.get('id'))
    track = mixing.track_path(folder,params.get('audio'))
    duration, marks = smart_cut.options(video, params)
    target = folder
    clip = None
    if duration < video['duration']:
        ident = hashlib.sha256(f"{folder.name}-trim-{int(duration)}".encode()).hexdigest()[:32]
        clip = analyze(folder/'video.mp4',ident,
                       excerpt=dict(id=folder.name, duration=duration, image=video.get('image',False)))
        target = MEDIA/ident
    result = smart_cut.render(ffmpeg,target,track,duration,marks)
    result['smart']['source'] = params['audio']
    save_version(result,track)
    return dict(score=result, clip=versions(clip) if clip else None)


def export(params):
    ident = params.get('id')
    folder,video = current(ident)
    track = mixing.track_path(folder,params.get('audio'))
    vol = params.get('volume')
    original = params.get('original')
    if type(vol) not in (int,float) or not 0 <= vol <= 1 or type(original) is not bool:
        raise ValueError('请检查混音设置。')
    if params.get('duck') is True and original and video.get('speech'):
        track = folder / Path(mixing.duck(ffmpeg,folder,video,track)).name
    name = f'mix-{uuid4().hex}.mp4'
    af = f'[1:a]volume={vol}[bgm];[0:a][bgm]amix=inputs=2:duration=longest:normalize=0:dropout_transition=0,alimiter=level=0:latency=1[mix]' if original and video['hasOriginal'] else f'[1:a]volume={vol}[mix]'
    ffmpeg('-i',folder/'video.mp4','-i',track,'-filter_complex',af,'-map','0:v:0','-map','[mix]','-c:v','copy','-c:a','aac','-b:a','192k','-t',video['duration'],'-movflags','+faststart',folder/name)
    return {'video':f'/media/{ident}/{name}'}


class Studio(BaseHTTPRequestHandler):
    def parse_request(self):
        if not super().parse_request():
            return False
        host = self.headers.get('Host')
        origin = self.headers.get('Origin')
        trusted = (host in (f'127.0.0.1:{PORT}', f'localhost:{PORT}')
                   and not self.path.startswith('//') and self.path.startswith('/')
                   and (origin is None or origin == 'http://'+host))
        if not trusted or self.headers.get('Sec-Fetch-Site')=='cross-site':
            self.json({'error':'请从本机桂花页面访问。'},403)
            return False
        return True

    def end_headers(self):
        self.send_header('Content-Security-Policy', f"frame-ancestors 'self' http://127.0.0.1:{EDITOR_PORT} http://localhost:{EDITOR_PORT}")
        self.send_header('Referrer-Policy','no-referrer')
        if getattr(self,'path','').startswith(('/api/','/media/')):
            self.send_header('Cross-Origin-Resource-Policy','same-origin')
        super().end_headers()

    def json(self, data, status=200):
        raw = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Content-Length',str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        temp = None
        try:
            path = urlsplit(self.path)
            size = int(self.headers.get('Content-Length','0'))
            if not 0 < size <= LIMIT:
                return self.json({'error':'素材不能为空，单个文件最大 80 MB。'},413)
            if path.path in ('/api/export','/api/ark/score','/api/align','/api/smart-cut'):
                if size > 16384:
                    raise ValueError('请求内容过长。')
                if self.headers.get_content_type() != 'application/json':
                    return self.json({'error':'需要 JSON 格式。'},415)
                params = json.loads(self.rfile.read(size))
                if not isinstance(params,dict):
                    raise ValueError('无效的导出设置。')
                if path.path == '/api/ark/score':
                    result = studio_score.generate(params,current=current,import_track=import_track,ffmpeg=ffmpeg)
                    base = mixing.track_path(current(result['id'])[0],params['audio']) if result.get('partial') else None
                    return self.json(save_version(result,base))
                if path.path == '/api/smart-cut':
                    return self.json(smart_version(params))
                if path.path == '/api/align':
                    folder,meta = current(params.get('id'))
                    base = mixing.track_path(folder,params.get('audio'))
                    return self.json(save_version(mixing.edit(ffmpeg,folder,meta,base,mark=params.get('mark')),base))
                return self.json(export(params))
            if path.path not in ('/api/video','/api/audio','/api/replace'):
                return self.json({'error':'接口不存在。'},404)
            digest = hashlib.sha256()
            with tempfile.NamedTemporaryFile(dir=MEDIA, delete=False) as f:
                temp = Path(f.name)
                while size:
                    part = self.rfile.read(min(size,1024*1024))
                    if not part:
                        raise ValueError('上传中断，请重试。')
                    f.write(part)
                    digest.update(part)
                    size -= len(part)
            query = {k:v[0] for k,v in parse_qs(path.query).items()}
            if path.path == '/api/video':
                result = versions(analyze(temp,digest.hexdigest()[:32],int(query.get('duration',12))))
            elif path.path == '/api/replace':
                folder,meta = current(query.get('id'))
                base = mixing.track_path(folder,query.get('audio'))
                span = mixing.interval(meta,dict(start=float(query.get('start',-1)),end=float(query.get('end',-1))))
                result = save_version(mixing.edit(ffmpeg,folder,meta,base,patch=temp,span=span,extra=ALLOWED_INPUT),base)
            else:
                result = import_track(query.get('id'),temp)
                if query.get('example')=='1':
                    result['providerLabel'] = 'Seed Audio 1.5 官方样音'
                elif query.get('title') and query.get('credit'):
                    result['title'] = query['title'][:120]
                    result['credit'] = query['credit'][:1000]
                    result['providerLabel'] = '场景曲库 · ' + result['title']
                save_version(result)
            self.json(result)
        except ark_score.ArkError as e:
            self.json({'error':str(e)},502)
        except ValueError as e:
            self.json({'error':str(e)},400)
        except (OSError,subprocess.SubprocessError):
            self.json({'error':'本机媒体处理未完成，请检查素材和 FFmpeg 后重试。'},500)
        finally:
            if temp:
                temp.unlink(missing_ok=True)

    def do_GET(self):
        parts = urlsplit(self.path)
        path = parts.path
        if path == '/api/examples':
            return self.json({key: (ROOT/name).is_file() for key, name in
                              [('sample','sample.mp4'), ('station','station.mp4'), ('score','example-score.wav')]})
        if path == '/api/ark/status':
            return self.json(studio_score.settings())
        if path == '/api/video':
            try:
                with LOCK:
                    folder,video = current(parse_qs(parts.query).get('id',[''])[0])
                    video = enrich(folder,video)
                return self.json(versions(video))
            except ValueError as exc:
                return self.json({'error':str(exc)},404)
            except (OSError,subprocess.SubprocessError):
                return self.json({'error':'无法重新分析这段视频，请重试上传。'},500)
        if path in ('/','/index.html','/app.js','/styles.css','/sample.mp4','/station.mp4','/example-score.wav'):
            file = ROOT / (path.lstrip('/') or 'index.html')
        elif path in ('/scene-picker.js','/scene-picker.css','/style-library.js'):
            file = WORKBENCH/path[1:]
        elif re.fullmatch(r'/assets/style-covers/[a-z0-9-]+\.webp',path):
            file = WORKBENCH/path[1:]
        elif re.fullmatch(r'/style-previews/[a-z0-9-]+\.mp3',path):
            file = WORKBENCH/'assets'/path[1:]
        elif re.fullmatch(r'/media/'+VIDEO_ID+r'/(?:video\.mp4|(?:duck-)?'+AUDIO_FILE+r'|mix-[0-9a-f]{32}\.mp4|scene-\d+-\d{2}\.jpg)',path):
            file = MEDIA / path.removeprefix('/media/')
        else:
            return self.send_error(404)
        if file.is_relative_to(WORKBENCH) and not file.resolve().is_relative_to(WORKBENCH.resolve()):
            return self.send_error(404)
        if not file.is_file():
            return self.send_error(404)
        if file.name == 'index.html':
            page = file.read_bytes().replace(b'{{EDITOR_PORT}}',str(EDITOR_PORT).encode())
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Cache-Control', 'no-cache')
            self.send_header('Content-Length', str(len(page)))
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(page)
            return
        total = file.stat().st_size
        first,last = 0,total-1
        byte_range = self.headers.get('Range')
        if byte_range:
            match = re.fullmatch(r'bytes=(\d*)-(\d*)',byte_range)
            if not match or not any(match.groups()):
                return self.send_error(416)
            if match[1]:
                first = int(match[1])
                last = min(last,int(match[2])) if match[2] else last
            else:
                first = max(0,total-int(match[2]))
            if not 0 <= first <= last:
                return self.send_error(416)
        self.send_response(206 if byte_range else 200)
        self.send_header('Content-Type',mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
        self.send_header('Content-Length',str(last-first+1))
        self.send_header('Accept-Ranges','bytes')
        self.send_header('Cache-Control','no-cache')
        if byte_range:
            self.send_header('Content-Range',f'bytes {first}-{last}/{total}')
        self.end_headers()
        if self.command == 'HEAD':
            return
        try:
            with file.open('rb') as f:
                f.seek(first)
                remaining = last-first+1
                while remaining:
                    data = f.read(min(remaining,256*1024))
                    if not data:
                        break
                    self.wfile.write(data)
                    remaining -= len(data)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
            pass

    do_HEAD = do_GET


if __name__ == '__main__':
    MEDIA.mkdir(exist_ok=True)
    if not all(shutil.which(tool) for tool in ('ffmpeg','ffprobe')):
        sys.exit('需要本机已安装的 FFmpeg 和 ffprobe。')
    httpd = ThreadingHTTPServer(('127.0.0.1', PORT), Studio)
    httpd.serve_forever()
