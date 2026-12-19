"""Build a single instrumental brief from locally observed frames and cut times."""
from collections import Counter
import subprocess
import sys

from shots import sample_shots


VERSION = 2
# Each palette is an editorial suggestion; scene labels are produced separately by CLIP.
PALETTES = {
    'nature': ('自然风景', '木吉他和弦与柔和长音', '让木吉他分解和弦自然展开，句尾留白'),
    'water': ('水景', '起伏的电钢琴和弦与弦乐长音', '让和弦缓慢起伏，以连贯长音延展空间'),
    'urban': ('城市环境', '电钢琴与轻电子脉冲', '把低音脉冲带到前景，让短音勾出律动'),
    'transit': ('交通场景', '重复的低音动机与轻打击乐', '让均匀的低音型往前走，叠入轻巧的节拍'),
    'sport': ('运动场景', '短促贝斯与紧凑鼓组', '用短贝斯和有弹性的鼓点推进，重拍保持清楚'),
    'interior': ('室内空间', '贴近的电钢琴与稀疏低音', '收窄混响，缩短乐句，让节拍退后一层'),
    'food': ('食物或饮品', '暖色电钢琴与刷奏打击乐', '用短小的拨弦回应旋律，刷奏轻点弱拍'),
    'people': ('人物画面', '钢琴短句与克制的弦乐', '减少伴奏层数，将旋律收成一句清晰的回应'),
    'stage': ('舞台表演', '有律动的贝斯与层次分明的鼓组', '用鼓组回应节拍，和声打开后再回到主旋律'),
    'animals': ('动物画面', '柔软的木质拨弦与轻低音', '用轻巧的音型呼应画面，留出乐句间的呼吸'),
    'other': ('场景待确认', '简洁的钢琴动机与低音', '延续主旋律，先以轻伴奏铺底'),
}

MOODS = {
    'nature':'舒展、通透', 'water':'平静、有流动感', 'urban':'有步伐感',
    'transit':'带着向前的期待', 'sport':'紧凑、有弹性', 'interior':'安静、贴近',
    'food':'轻松、温暖', 'people':'亲近、克制', 'stage':'明亮、有张力',
    'animals':'轻盈、好奇', 'other':'平稳、留白',
}


def observe(predictions):
    accepted = [(i,p) for i,p in enumerate(predictions) if p.get('scene')]
    if not accepted:
        return 'other','场景待确认',True,len(predictions)//2
    categories = Counter(p['category'] for _,p in accepted)
    category, votes = categories.most_common(1)[0]
    if len(categories)>1 and votes*2 <= len(accepted):
        return 'other','取样画面内容不一致',True,accepted[0][0]
    matches = [(i,p) for i,p in accepted if p['category']==category]
    names = Counter(p['scene'] for _,p in matches)
    label,count = names.most_common(1)[0]
    index = next(i for i,p in matches if p['scene']==label)
    if len(names)>1 and count*2 <= votes:
        label = PALETTES.get(category,PALETTES['other'])[0]
    return category,label,votes*2 <= len(predictions),index


def analyze(folder, ident, duration):
    raw = sample_shots(folder/'video.mp4',duration)
    images = [frame for shot in raw for frame in shot['frames']]
    vision_ok = True
    try:
        from scene_vision import classify
        predictions = classify(images)
        if len(predictions) != len(images):
            raise RuntimeError('Incomplete vision result')
    except Exception as exc:
        # ONNX Runtime exposes several provider-specific exception types.
        print('Local scene recognition unavailable:',type(exc).__name__,file=sys.stderr)
        predictions = [{} for _ in images]
        vision_ok = False
    rows, thumbs = [], []
    offset = 0
    weights = Counter()
    for shot in raw:
        frames = shot['frames']
        category, label, uncertain, index = observe(predictions[offset:offset+len(frames)])
        offset += len(frames)
        if not uncertain and category != 'other':
            weights[category] += shot['end']-shot['start']
        thumb_name = f'scene-{VERSION}-{len(rows)+1:02d}.jpg'
        thumbs.append(frames[index])
        rows.append(dict(start=shot['start'], end=shot['end'], shotCount=shot['shotCount'],
                         scene=label, category=category, needsReview=uncertain,
                         motion=shot['motion'], brightness=shot['brightness'],
                         frameTime=shot['frameTimes'][index], thumbnail=f'/media/{ident}/{thumb_name}'))
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24',
                    '-video_size','224x224','-i','pipe:0','-vf','scale=112:112','-q:v','4',
                    str(folder/f'scene-{VERSION}-%02d.jpg')],input=b''.join(thumbs),capture_output=True,
                   check=True, timeout=25,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    anchor = weights.most_common(1)[0][0] if weights else 'other'
    prompt = [f'为这段 {duration:g} 秒的视频写一首连续的纯器乐配乐，以{PALETTES.get(anchor,PALETTES["other"])[1]}为底色。全程不加人声、歌词和音效。']
    previous = None
    for row in rows:
        category = row['category'] if not row['needsReview'] else 'other'
        movement = row['motion']
        if row['shotCount']>1:
            cue = '用同一节拍串起连续切换，在这一组画面末尾作一次重音'
        elif category == previous:
            cue = '接续上一段音色，让短音在原拍点间穿插' if movement>=0.35 else '保留前一段音色，拉长主旋律尾音'
        else:
            cue = PALETTES.get(category,PALETTES['other'])[2]
            if movement>=0.55:
                cue += '，逐渐加密节奏'
        visual = row['scene']
        if row['needsReview']:
            visual = '画面变化较快' if movement>=0.35 else '画面较平稳'
        mood = MOODS.get(category,MOODS['other'])
        if row['brightness']<0.22 and movement<0.35:
            mood = '内敛、留白'
        elif row['shotCount']>1 or movement>0.65:
            mood = '紧凑、向前'
        row['music'] = f'配乐{mood}，{cue}'
        prompt.append(f'{row["start"]:g}–{row["end"]:g} 秒｜{visual}。{row["music"]}。')
        previous = category
    prompt.append('保持同一旋律动机，最后一句回落到稳定和弦，在片尾自然结束。')
    # Keep the old cues shape for clients using the original change-point navigation.
    cues = [dict(time=row['start'],energy=row['motion']) for row in rows[1:]]
    return dict(analysisVersion=VERSION,visionAvailable=vision_ok,shots=rows,cues=cues,suggestion='\n'.join(prompt))
