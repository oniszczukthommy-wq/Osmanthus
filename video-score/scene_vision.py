"""Local frame recognition using CLIP ViT-B/32 and a fixed, editable scene vocabulary."""
from functools import lru_cache
from pathlib import Path
import sys
import threading

ROOT = Path(__file__).resolve().parent
MODEL = ROOT / 'vision-model'
sys.path.insert(0, str(ROOT / 'vision-runtime'))

# The English phrases are compared to actual frame embeddings. Short Chinese names
# describe visible content only. Atmosphere and instrumentation are decided separately.
SCENES = (
    ('transit', '列车与铁轨', 'a passenger train traveling on railway tracks'),
    ('transit', '列车车厢内景', 'the inside of a subway train or passenger train carriage'),
    ('transit', '站台或铁道车站', 'a train station platform beside railway tracks'),
    ('transit', '道路上的车辆', 'cars and buses driving on a paved road'),
    ('transit', '车内视角', 'the dashboard and steering wheel from inside a car'),
    ('transit', '空中的飞机', 'an airplane in flight in the sky'),
    ('transit', '水上的船只', 'a boat or ship traveling on the water'),
    ('transit', '航天发射设施或火箭', 'a space rocket on the launch pad or lifting off'),
    ('urban', '城市楼宇天际线', 'a city skyline with tall buildings'),
    ('urban', '夜间城市灯光', 'a cityscape illuminated by street lights at night'),
    ('urban', '街道与沿街建筑', 'a downtown street lined with buildings and shops'),
    ('urban', '桥梁与道路', 'a long bridge spanning a river or valley'),
    ('urban', '乡间公路', 'a country road or highway winding through the landscape'),
    ('nature', '树林与植被', 'a green forest of trees and woodland plants'),
    ('nature', '草地与田野', 'open countryside with green fields or grassland'),
    ('nature', '山地或岩壁', 'a mountain range with rocky peaks and cliffs'),
    ('nature', '雪地与冰雪景观', 'a snowy landscape covered with ice and snow'),
    ('nature', '沙漠与沙丘', 'a desert landscape with sand dunes'),
    ('nature', '花朵与植物特写', 'a close up view of flowers or leaves of a plant'),
    ('nature', '云层与天空', 'clouds floating in a wide blue sky'),
    ('nature', '晚霞或晨曦', 'a sunset or sunrise glowing along the horizon'),
    ('water', '海浪与海岸', 'ocean waves along a sandy beach or rocky coast'),
    ('water', '湖面或河流', 'a lake or river surrounded by landscape'),
    ('water', '瀑布与流水', 'a waterfall cascading down rocks'),
    ('water', '水下景观', 'an underwater scene with coral and fish'),
    ('sport', '场地球类运动', 'athletes playing a ball sport on a court or playing field'),
    ('sport', '跑步运动', 'a runner jogging or running a race on a track'),
    ('sport', '自行车骑行', 'a cyclist riding a bicycle'),
    ('sport', '雪上运动', 'a skier or snowboarder on a snowy slope'),
    ('sport', '冲浪或滑板', 'a person surfing a wave or riding a skateboard'),
    ('sport', '游泳或跳水', 'a swimmer in a pool or a diver diving into water'),
    ('interior', '室内居住空间', 'the interior of a living room or a bedroom with furniture'),
    ('interior', '办公室或课堂', 'the inside of an office or classroom with desks'),
    ('interior', '室内走廊', 'a hallway or corridor inside a building'),
    ('interior', '室内商铺', 'inside a retail store or an indoor market'),
    ('interior', '展馆或画廊', 'artwork on the walls of a museum or gallery'),
    ('food', '食物与餐桌', 'a close up of a meal or food on a plate'),
    ('food', '咖啡或茶饮', 'a close up of a cup of coffee or tea'),
    ('food', '厨房备餐', 'hands preparing food or cooking in a kitchen'),
    ('people', '人物近景', 'a close up portrait of a person with their face filling the frame'),
    ('people', '人群聚集', 'a group of people gathered together in a crowd'),
    ('people', '人物步行', 'people walking along a path or a street'),
    ('people', '穿戴防护装备的人物', 'a person wearing protective gear such as an astronaut in a spacesuit'),
    ('people', '人物与摄影设备', 'a photographer standing behind a camera on a tripod'),
    ('stage', '舞台演出', 'performers on a concert or theater stage under stage lights'),
    ('stage', '乐器演奏', 'a musician playing a guitar or piano or violin'),
    ('stage', '舞蹈表演', 'a dancer performing a dance on a stage'),
    ('animals', '猫', 'a pet cat or kitten'),
    ('animals', '狗', 'a pet dog or puppy'),
    ('animals', '鸟类', 'a bird perched on a branch or flying'),
    ('animals', '马匹', 'a horse or pony standing or galloping'),
    ('animals', '野生动物', 'a wild animal such as a deer or an elephant in its habitat'),
    ('other', '桌面物品或商品特写', 'a close up product shot of an object on a tabletop'),
    ('other', '电子设备', 'a close up of a smartphone, laptop, or electronic device'),
    ('other', '文字或界面', 'a computer screen with text, a slide, or a software interface'),
    ('other', '抽象色块或图案', 'an abstract geometric pattern with blocks of color'),
)
_load_lock = threading.Lock()


def session(name):
    import onnxruntime as ort
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 3
    opts.inter_op_num_threads = 1
    return ort.InferenceSession(str(MODEL / name), opts, providers=['CPUExecutionProvider'])


@lru_cache(maxsize=1)
def _assets():
    import numpy as np
    vectors = np.load(MODEL/'scenes.npz', allow_pickle=False)
    with vectors as data:
        if list(data['phrases']) != [s[2] for s in SCENES]:
            raise ValueError('场景词向量版本不匹配。')
        embeddings = data['vectors']
    if embeddings.shape != (len(SCENES), 512):
        raise ValueError('场景词向量不完整。')
    return session('vision.onnx'), embeddings


def classify(frames):
    """Classify center-cropped 224x224 RGB24 frames without any network requests."""
    import numpy as np
    if not frames:
        return []
    if any(len(frame) != 224*224*3 for frame in frames):
        raise ValueError('画面识别输入必须为 224×224 RGB。')
    with _load_lock:
        vision, words = _assets()
    results = []
    mean = np.array([.48145466, .4578275, .40821073], dtype='float32')
    std = np.array([.26862954, .26130258, .27577711], dtype='float32')
    for frame in frames:
        img = np.frombuffer(frame,np.uint8).reshape(224,224,3)
        if img.std(axis=(0,1)).max() < 8:
            results.append(dict(scene='',category='other',similarity=0.0))
            continue
        # Dynamic int8 scales depend on the input. Infer independently so a
        # scene's score does not change when neighboring frames are reordered.
        pixels = ((img.astype('float32') / 255 - mean) / std).transpose(2,0,1)
        feat = vision.run(['image_embeds'], {'pixel_values':np.ascontiguousarray(pixels[None])})[0][0]
        cosines = words @ (feat / max(np.linalg.norm(feat),1e-8))
        first = int(np.argmax(cosines))
        category, scene, _ = SCENES[first]
        score = float(cosines[first])
        rival = max(float(cosines[i]) for i,s in enumerate(SCENES) if s[0] != category)
        # A fixed vocabulary always yields a winner. Ambiguous frames have
        # either a weak best match or similarly good matches from other classes.
        if score < 0.213 or score-rival < 0.012:
            scene, category = '', 'other'
        results.append(dict(scene=scene, category=category, similarity=round(score,3)))
    return results
