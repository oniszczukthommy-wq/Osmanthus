"""Local score transcription. All times refer to decoded audio, in seconds."""
from pathlib import Path
import math
import os
import numpy as np
from scipy import fft, signal, ndimage

SR = 44100
FRAME = 256 / 22050
MODELS = Path(os.getenv('OSMANTHUS_STAFF_MODELS') or Path(__file__).resolve().parents[2] / 'music-workbench' / '.local' / 'staff-models')
MDX_NAME = 'UVR-MDX-NET-Inst_HQ_3.onnx'


def _session(path):
    import onnxruntime as ort
    opt = ort.SessionOptions()
    opt.intra_op_num_threads = min(4, os.cpu_count() or 1)
    opt.inter_op_num_threads = 1
    opt.enable_mem_pattern = False
    opt.log_severity_level = 3
    return ort.InferenceSession(str(path), sess_options=opt, providers=['CPUExecutionProvider'])


def isolate(stereo):
    """Estimate accompaniment in the complex STFT domain and retain the residual."""
    model = MODELS / MDX_NAME
    if not model.is_file():
        raise ValueError('人声分离模型尚未安装。可先使用主旋律模式，或在本机安装转谱工具。')
    session = _session(model)
    name = session.get_inputs()[0].name
    n, hop, frames = 6144, 1024, 256
    span = (frames - 1) * hop
    border = 12 * hop
    stride = span - 2 * border
    lead = np.empty(len(stereo), np.float32)
    for pos in range(0, len(stereo), stride):
        lo, hi = max(0, pos - border), min(len(stereo), pos + stride + border)
        piece = np.zeros((2, span), np.float32)
        left = lo - pos + border
        piece[:, left:left + hi - lo] = stereo[lo:hi].T
        _, _, bins = signal.stft(piece, nperseg=n, noverlap=n-hop, boundary='even', padded=False)
        bins *= n / 2
        spec = np.stack((bins.real, bins.imag), axis=1)[:, :, :-1, :].reshape(1, 4, -1, frames)
        spec[:, :, :3] = 0
        estimated = session.run(None, {name: np.ascontiguousarray(spec)})[0][0]
        mix = np.zeros((n // 2 + 1, frames), np.complex64)
        mix[:-1] = (estimated[0]+estimated[2]+1j*(estimated[1]+estimated[3])) * (1.022 / n)
        _, backing = signal.istft(mix, nperseg=n, noverlap=n-hop)
        stop = min(len(stereo), pos + stride)
        lead[pos:stop] = stereo[pos:stop].mean(axis=1) - backing[border:border+stop-pos]
    return lead


def _posteriors(y):
    """Basic Pitch ONNX, discarding edge frames and anchoring every window to its audio sample."""
    model = MODELS / 'nmp.onnx'
    if not model.is_file():
        raise ValueError('还没有安装本地音符识别模型，请先安装转谱工具。')
    session = _session(model)
    name = session.get_inputs()[0].name
    y = signal.resample_poly(y, 1, 2)
    window, margin = 43844, 15
    step = (172 - margin * 2) * 256
    padded = np.pad(y, (margin*256, window))
    note, onset = [], []
    for start in range(0, len(y), step):
        block = padded[start:start+window]
        if np.max(abs(block)) < 2e-5:
            rows = np.zeros((172, 88), dtype=np.float32)
            n = a = rows
        else:
            n, a = [r[0] for r in session.run(['StatefulPartitionedCall:1', 'StatefulPartitionedCall:2'],
                                               {name:block[None,:,None].astype(np.float32)})]
        note.append(n[margin:-margin])
        onset.append(a[margin:-margin])
    count = math.ceil(len(y)/256)
    return np.vstack(note)[:count], np.vstack(onset)[:count]


def _events(mask):
    edges = np.diff(np.pad(mask.astype(np.int8), 1))
    return zip(np.flatnonzero(edges == 1), np.flatnonzero(edges == -1))


def _note(a, b, pitch, strength, duration):
    return dict(pitch=int(pitch), start=float(a*FRAME), end=min(duration, float(b*FRAME)),
                velocity=int(np.clip(round(48 + 56*strength), 45, 108)))


def _chords(prob, onset, duration):
    """Independent keys, keeping overlapping attacks without inventing harmonies."""
    result = []
    for i in range(88):
        values = prob[:, i]
        mask = ndimage.binary_closing(values >= .275, structure=np.ones(4), border_value=0)
        attacks = signal.find_peaks(onset[:, i], height=.53, distance=11, prominence=.13)[0]
        for start, stop in _events(mask):
            if stop-start < 7 or np.max(values[start:stop]) < .4:
                continue
            cuts = attacks[(attacks > start+8) & (attacks < stop-7)]
            for a,b in zip([start,*cuts], [*cuts,stop]):
                result.append(_note(a,b,i+21,np.max(values[a:b]),duration))
    return sorted(result,key=lambda row:(row['start'],row['pitch']))


_PARTIAL_RATIOS = {12:.62, 19:.45, 24:.38, 28:.28, 31:.24}


def _reject_partials(events, y):
    """Remove weak, synchronous harmonics. An interval alone never proves a false note."""
    groups = []
    for note in events:
        if not groups or note['start'] - groups[-1][0]['start'] > .125:
            groups.append([])
        groups[-1].append(note)
    kept = []
    for group in groups:
        if len(group) < 2:
            kept.extend(group)
            continue
        # Look after the hammer transient, using a locally windowed spectrum.
        a = int((max(n['start'] for n in group)+.015)*SR)
        chunk = y[a:a+round(.195*SR)]
        if len(chunk)<2000:
            kept.extend(group)
            continue
        scale = 16384/SR
        spectrum = np.abs(fft.rfft(chunk * np.hanning(len(chunk)), n=16384))
        def peak(pitch, harmonic=1):
            index = 440 * 2**((pitch-69)/12)*scale*harmonic
            if index >= len(spectrum):
                return 0.
            radius = max(2,index*.012)
            return spectrum[int(index-radius):int(index+radius)+1].max()
        passed = []
        for n in sorted(group, key=lambda item:item['pitch']):
            pitch = n['pitch']
            strength = peak(pitch)
            # Two notes can contribute partials at the same frequency. Combine
            # their estimated powers, without assuming phase coherence.
            power = 0.
            for lower, level in passed:
                ratio = _PARTIAL_RATIOS.get(pitch-lower['pitch'])
                if not ratio or n['end'] > lower['end'] + .095:
                    continue
                # Velocity here is rounded model confidence, not hammer force.
                # Allow a small tie margin only for low-confidence candidates.
                margin = 2 if n['velocity'] < 80 else -1
                if n['velocity'] <= lower['velocity'] + margin:
                    power += (ratio*level)**2
            if strength**2 < power:
                # Preserve a quieter octave with its own series of upper
                # partials. A much stronger octave above can mimic that series.
                if (n['velocity'] < 85 or n['end']-n['start'] < .18
                        or peak(pitch,2) > 2*strength
                        or sum(k*peak(pitch,k) > .25*strength for k in (3,4,5)) < 2):
                    continue
            passed.append((n,strength))
            kept.append(n)
    return sorted(kept,key=lambda n:(n['start'],n['pitch']))


def _amplitude(y, count):
    frames = np.pad(y,(0, count*512-len(y))).reshape(count,512)
    rms = np.sqrt(np.mean(frames**2, axis=1))
    return ndimage.uniform_filter1d(rms, size=5) / max(1e-6,np.percentile(rms,95))


def _lead(prob, onset, y, vocal):
    # Track one voice over time. Changes of pitch require evidence across several
    # frames, so ordinary vibrato doesn't become a run of chromatic notes.
    duration = len(y)/SR
    lo, hi = (35,87) if vocal else (30,97)
    p = ndimage.gaussian_filter1d(prob[:, lo-21:hi-20], 1.35, axis=0)
    attack = onset[:,lo-21:hi-20]
    loud = _amplitude(y,len(p))
    keys = np.arange(lo,hi+1)
    delta = np.abs(keys[:,None]-keys[None,:])
    size = len(keys)+1
    penalty = np.full((size,size), 1.5, np.float32)
    penalty[:-1,:-1] = np.where(delta,2.45 + .12*np.minimum(delta,12) + .95*(delta==1),0)
    penalty[-1,-1] = 0
    activation = np.maximum(p,.01)
    emission = np.log(activation)
    if not vocal:
        # Favour melodic treble over equally strong bass/chord partials.
        emission += np.clip((keys-55)*.023,-.42,.29)
    unvoiced = np.where(loud < .046,.92, np.where(loud < .105,.42,.24 if vocal else .29))
    emission = np.column_stack((emission, np.log(unvoiced))).astype('float32')
    prev = np.zeros(size,np.float32)
    back = np.empty((len(p),size),np.uint8)
    col = np.arange(size)
    for t, row in enumerate(emission):
        costs = prev[:,None] - penalty
        back[t] = np.argmax(costs,axis=0)
        prev = row + costs[back[t], col]
        prev -= prev.max()
    route = np.empty(len(p),np.int16)
    state = prev.argmax()
    for t in range(len(p)-1,-1,-1):
        route[t]=state
        state=back[t,state]
    edges = np.r_[0, 1+np.where(route[1:]!=route[:-1])[0], len(route)]
    result = []
    for start, end in zip(edges, edges[1:]):
        i = route[start]
        if i == size-1 or end-start < 7 or np.max(p[start:end,i]) < .33:
            continue
        # Adjacent notes of the same pitch still need separate noteheads.
        attacks = signal.find_peaks(attack[start:end,i],height=.48,prominence=.15,distance=10)[0]+start
        cuts = attacks[(attacks-start>=9)&(end-attacks>=8)]
        for a,b in zip([start,*cuts],[*cuts,end]):
            result.append(_note(a,b,i+lo,np.max(p[a:b,i]),duration))
    return result


def transcribe(y, mode):
    if not np.isfinite(y).all() or np.max(np.abs(y)) < .0002:
        raise ValueError('没有检测到可辨认的声音，请换一段清晰录音。')
    prob, onsets = _posteriors(y)
    notes = _reject_partials(_chords(prob,onsets,len(y)/SR), y) if mode=='piano' else _lead(prob,onsets,y,mode=='vocal')
    if not notes:
        raise ValueError('未能提取稳定的音符。纯器乐请选主旋律或钢琴模式。')
    if len(notes)>12000:
        raise ValueError('音符过密，请缩短片段或选择主旋律模式。')
    return notes
