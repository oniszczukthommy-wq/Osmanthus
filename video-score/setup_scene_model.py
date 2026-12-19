"""Prepare local CLIP and Silero VAD assets. Requires NumPy and ONNX Runtime."""
import hashlib
import json
import re
from urllib.request import urlopen
import shutil
from scene_vision import MODEL, SCENES, session

SOURCE = 'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/'
SILERO = 'https://raw.githubusercontent.com/snakers4/silero-vad/v6.2/'
FILES = (
    ('silero_vad.onnx', SILERO+'src/silero_vad/data/silero_vad.onnx', '1a153a22f4509e292a94e67d6f9b85e8deb25b4988682b7e174c65279d8788e3'),
    ('LICENSE-silero-vad.txt', SILERO+'LICENSE', '2e63e9a38b6e8fc0c7bc37ce174caca1862870856c6daf5697cfb785e925520b'),
    ('vision.onnx', 'onnx/vision_model_int8.onnx', '0ab0c1b3ace708e539633af1744d5a95247fe4e14d3e08ff197ef82a6cb9bd93'),
    ('text.onnx', 'onnx/text_model_int8.onnx', '18845f2ccc35223bb7fec403383a131154b11ac0918df25cf51986df5efd3a21'),
    ('tokenizer.json', 'tokenizer.json', 'f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd'),
    ('LICENSE', 'https://raw.githubusercontent.com/openai/CLIP/main/LICENSE', '987e63b32f6c89ff5160e429458a872ff048e6860b590a3912e938f9da8f14db'),
)


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()


def fetch():
    MODEL.mkdir(exist_ok=True)
    for name, remote, sha in FILES:
        local = MODEL / name
        if local.is_file() and digest(local) == sha:
            continue
        partial = local.with_suffix('.part')
        try:
            url = remote if remote.startswith('https://') else SOURCE+remote+'?download=true'
            with urlopen(url, timeout=90) as response, partial.open('wb') as f:
                shutil.copyfileobj(response, f)
            if digest(partial) != sha:
                raise ValueError('模型文件校验失败：'+name)
            partial.replace(local)
        finally:
            partial.unlink(missing_ok=True)


def tokens(text, vocab, ranks):
    # All scene prompts are fixed lower-case ASCII words. This is CLIP BPE on
    # that restricted vocabulary, including its start and end tokens.
    out = [49406]
    for word in re.findall(r'[a-z]+|[^\w\s]',text.lower()):
        units = list(word[:-1]) + [word[-1]+'</w>']
        while len(units)>1:
            pairs = set(zip(units,units[1:]))
            first = min(pairs, key=lambda pair: ranks.get(pair, float('inf')))
            if first not in ranks:
                break
            merged = []
            i=0
            while i<len(units):
                if i+1 < len(units) and (units[i],units[i+1]) == first:
                    merged.append(units[i]+units[i+1])
                    i+=2
                else:
                    merged.append(units[i])
                    i+=1
            units = merged
        out.extend(vocab[u] for u in units)
    return out+[49407]


def build():
    import numpy as np
    fetch()
    model = json.loads((MODEL/'tokenizer.json').read_text(encoding='utf8'))['model']
    ranks = {tuple(line.split()): i for i,line in enumerate(model['merges'])}
    phrases = [scene[2] for scene in SCENES]
    prompts = [t+p for p in phrases for t in ('a photo of ', 'a video frame showing ')]
    inputs = [tokens(p,model['vocab'],ranks) for p in prompts]
    text_model = session('text.onnx')
    vecs = []
    for start in range(0,len(inputs),8):
        batch = inputs[start:start+8]
        width = max(map(len,batch))
        ids = np.array([x+[49407]*(width-len(x)) for x in batch],dtype=np.int64)
        vecs.extend(text_model.run(['text_embeds'], {'input_ids':ids})[0])
    raw = np.stack(vecs)
    raw /= np.linalg.norm(raw, axis=1, keepdims=True)
    vectors = raw.reshape(len(phrases),2,-1).mean(axis=1)
    vectors /= np.linalg.norm(vectors,axis=1,keepdims=True)
    target = MODEL/'scenes.npz'
    partial = target.with_suffix('.tmp')
    with partial.open('wb') as f:
        np.savez_compressed(f, phrases=phrases, vectors=vectors)
    partial.replace(target)
    print('Prepared',len(phrases),'scene embeddings.')


if __name__ == '__main__':
    build()
