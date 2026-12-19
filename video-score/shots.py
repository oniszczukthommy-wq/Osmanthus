"""Detect likely hard cuts, then extract real frames for local visual recognition."""
import math
import statistics
import subprocess


FPS = 12
MAX_SECTIONS = 12


def _decode(video, duration, filters):
    cmd = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-nostdin',
           '-protocol_whitelist', 'file,pipe', '-i', str(video), '-map', '0:v:0',
           '-an', '-sn', '-dn', '-t', str(duration), '-vf', filters,
           '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']
    proc = subprocess.run(cmd, capture_output=True, timeout=90,
                          creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if proc.returncode or not proc.stdout:
        raise ValueError('无法取得镜头画面，请检查视频文件。')
    return proc.stdout


def _difference(a, b):
    return sum(abs(x-y) for x,y in zip(a,b)) / len(a)


def _boundaries(frames, changes):
    edges = [0]
    for i in range(2,len(frames)-1):
        near = changes[max(1,i-5):i] + changes[i+1:i+6]
        if changes[i] < max(9, 2.8 * statistics.median(near)):
            continue
        # A single-frame flash returns to the same image on the next sample.
        flash_start = _difference(frames[i-1],frames[i+1]) < 0.28*changes[i]
        flash_end = _difference(frames[i-2],frames[i]) < 0.28*changes[i]
        if flash_start or flash_end:
            continue
        if i - edges[-1] < 3:
            if edges[-1] and changes[i] > changes[edges[-1]]:
                edges[-1] = i
        else:
            edges.append(i)
    if len(edges)>1 and len(frames)-edges[-1]<3:
        edges.pop()
    return edges+[len(frames)]


def _groups(edges):
    # Preserve a continuous timeline while limiting the encoder cost on rapid montages.
    groups = [(a,b,1) for a,b in zip(edges,edges[1:])]
    while len(groups) > MAX_SECTIONS:
        i = min(range(len(groups)-1), key=lambda j: groups[j+1][1]-groups[j][0])
        a,_,left_n = groups[i]
        _,b,right_n = groups[i+1]
        groups[i:i+2] = [(a,b,left_n+right_n)]
    return groups


def sample_shots(video, duration):
    """Return ordered scoring sections; shotCount > 1 denotes a grouped montage."""
    if not math.isfinite(duration) or not 0 < duration <= 60.01:
        raise ValueError('镜头分析支持 60 秒以内的视频。')
    fps = f'fps={FPS}:start_time=0'
    small_size = 32*18*3
    raw = _decode(video,duration,f'{fps},scale=32:18:flags=area')
    frames = [raw[i:i+small_size] for i in range(0,len(raw)-small_size+1,small_size)]
    if not frames:
        raise ValueError('没有可分析的画面。')
    changes = [0]+[_difference(a,b) for a,b in zip(frames,frames[1:])]
    edges = _boundaries(frames,changes)
    cuts = set(edges)
    sections = []
    samples = []
    for start,end,count in _groups(edges):
        length = end-start
        num = 1 if length < FPS else 3 if count>2 or length>=FPS*12 else 2
        idx = [start+int(length*(k+0.5)/num) for k in range(num)]
        samples.extend(idx)
        movement = [changes[i] for i in range(start+1,end) if i not in cuts]
        # Pixel speed is a proxy for activity, not a classification of camera movement.
        motion = min(1, (statistics.median(movement) if movement else 0) / 22)
        light = statistics.mean(
            (0.2126*sum(frames[i][0::3])+0.7152*sum(frames[i][1::3])+0.0722*sum(frames[i][2::3])) /
            (32*18*255) for i in idx)
        sections.append(dict(start=round(start/FPS,3),
                             end=duration if end==len(frames) else round(end/FPS,3),
                             shotCount=count, motion=round(motion,3), brightness=round(light,3),
                             frameTimes=[round(i/FPS,3) for i in idx]))
    select = '+'.join(f'eq(n\\,{i})' for i in samples)
    filters = f'{fps},select={select},scale=224:224:force_original_aspect_ratio=increase,crop=224:224,setsar=1'
    rgb = _decode(video,duration,filters)
    stride = 224*224*3
    if len(rgb) != len(samples)*stride:
        raise ValueError('镜头关键帧不完整，请重新读取视频。')
    offset = 0
    for section in sections:
        section['frames'] = []
        for _ in section['frameTimes']:
            section['frames'].append(rgb[offset:offset+stride])
            offset += stride
    return sections
