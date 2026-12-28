"""Infer a single tempo grid, bar phase and key signature from the actual recording."""
import math
import numpy as np
from scipy import signal, ndimage


def _attacks(audio):
    # Spectral flux at 100 Hz. Bound transform memory even on ten-minute tracks.
    hop, size = 441, 2048
    win = signal.windows.hann(size, sym=False).astype(np.float32)
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(audio, size//2), size)[::hop]
    levels = []
    last = np.zeros(size//2+1)
    for start in range(0, len(frames), 512):
        spectrum = np.log1p(4*np.abs(np.fft.rfft(frames[start:start+512]*win)))
        changes = np.maximum(0, np.diff(spectrum, axis=0, prepend=last[None,:]))
        last = spectrum[-1]
        levels.append(np.c_[changes[:,1:10].mean(1), changes[:,10:140].mean(1), changes[:,140:400].mean(1)])
    values = np.vstack(levels)
    values /= np.percentile(values,95,axis=0).clip(.02)
    values = np.maximum(0, values - .75*ndimage.uniform_filter1d(values, size=17, axis=0))
    return values.clip(0,4)


def beat_grid(audio, notes, requested=0, meter='4/4'):
    bands = _attacks(audio)
    duration = len(audio)/44100
    flux = bands @ np.array([.32,.42,.26])
    peaks = signal.find_peaks(flux, distance=8, height=max(.035,np.percentile(flux,68)))[0]
    if len(peaks) < 3:
        peaks = np.array([round(x['start']*100) for x in notes], int).clip(0,len(flux)-1)
        flux[peaks] += .8
    bpm = float(requested or 100)
    numerator, unit = map(int,meter.split('/'))
    subdivision = 1.5 if unit == 8 else 1.
    # Score whole-song periodicity and local autocorrelation together. Estimate at
    # sub-BPM resolution so a long track cannot drift a full beat from rounding.
    if not requested and len(peaks) >= 3 and duration > 2:
        env = ndimage.gaussian_filter1d(flux,1.2)
        centered = env-env.mean()
        ac = signal.correlate(centered,centered,mode='full',method='fft')[len(env)-1:]
        ac /= max(1e-9,ac[0])
        lags = np.arange(len(ac))
        scale = np.arange(45.,205.01,.05)
        periods = 6000 * subdivision / scale
        rating = sum(w*np.interp(periods*n,lags,ac) for n,w in [(1,1.), (2,.67), (3,.4), (4,.43),(.5,.24)])
        length = max(65536, 1<<(len(env)*5).bit_length())
        spectrum = np.abs(np.fft.rfft(centered, length))
        hz = np.fft.rfftfreq(length,.01)
        freq = scale/(60*subdivision)
        global_pulse = sum(w*np.interp(freq*n,hz,spectrum) for n,w in [(1.,1.),(2.,.65),(4.,.2)])
        rating += .65*global_pulse/max(1e-8,global_pulse.max())
        rating *= np.exp(-.6*np.log(scale/(112*subdivision))**2)
        bpm = round(float(scale[np.argmax(rating)]),2)
        if abs(bpm-round(bpm)) < min(.2,12/duration):bpm = float(round(bpm))
    beat = 60*subdivision/bpm
    per_bar = numerator//3 if unit==8 else numerator
    width = beat * per_bar
    # Loops starting on an attack and spanning whole bars have an explicit
    # boundary. Accent strength alone can otherwise insert a false pickup.
    if (notes and notes[0]['start'] < min(.08, beat*.14)
            and duration >= width - .02
            and abs(duration - round(duration / width)*width) < .025):
        return bpm, 0.
    times = peaks/100
    weights = flux[peaks]
    positions = np.arange(100)*beat/100
    score = np.zeros(len(positions))
    for time, weight in zip(times,weights):
        distance = (time-positions+beat/2)%beat-beat/2
        score += weight*np.exp(-.5*(distance/.035)**2)
    pulse = positions[np.argmax(score)]
    # Prefer bars that begin on a bass attack or near the opening of a phrase.
    phrases = []
    for i, note in enumerate(notes):
        if not i or note['start']-notes[i-1]['end'] > beat*.9:
            phrases.append(note['start'])
    candidates = (pulse+beat*np.arange(per_bar))%width
    strengths = []
    for first in candidates:
        distances = (times-first+width/2)%width-width/2
        bass = np.sum((bands[peaks,0] + .35*weights)*np.exp(-.5*(distances/.06)**2))
        phrase_dist = (np.asarray(phrases)-first+width/2)%width-width/2
        strengths.append(bass+1.6*np.exp(-.5*(phrase_dist/.15)**2).sum())
    downbeat = float(candidates[np.argmax(strengths)])
    pad = (-downbeat) % width
    if min(pad, width-pad) < min(.09,beat*.14):pad = 0.
    return bpm,pad


def signature(notes):
    hist = np.zeros(12)
    for note in notes:
        hist[note['pitch']%12] += min(2.,note['end']-note['start'])**.8
    hist /= max(hist.sum(),.001)
    major = np.array([6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88])
    minor = np.array([6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17])
    choices = []
    for fifths in range(-6,7):
        root = 7*fifths%12
        outside = hist[[(root+k)%12 for k in [1,3,6,8,10]]].sum()
        for is_minor, pattern in enumerate((major,minor)):
            offset = (root + 9*is_minor)%12
            score = hist @ np.roll(pattern,offset) - outside*2.0 - abs(fifths)*.015
            if notes[-1]['pitch']%12 == offset: score += .1
            choices.append((score, fifths, bool(is_minor)))
    return max(choices)[1:]


def prepare(notes, bpm, pad, duration, mode, transpose):
    """Round gently towards eighths and avoid isolated slivers of silence."""
    grid = 60/bpm/4
    result=[]
    def snap(time):
        value = (time+pad)/grid
        even = round(value/2)*2
        return (even if abs(even-value) <= .64 else round(value))*grid
    if mode == 'piano':
        # Align releases only when attacks coincide and the model's deviations
        # are less than a sixteenth. Preserve distinctly held notes.
        grouped = {}
        for n in notes:
            grouped.setdefault(snap(n['start']), []).append(n.copy())
        for group in grouped.values():
            if len(group) < 3: continue
            end = float(np.median([n['end'] for n in group]))
            for n in group:
                if abs(n['end']-end) < min(grid*.65, .125):
                    n['end'] = end
        notes = [n for group in grouped.values() for n in group]
    for note in notes:
        start=snap(note['start'])
        stop=min(duration+pad,max(start+grid,snap(note['end'])))
        key=note['pitch']+transpose
        if not 0 <= key <= 127 or start>=stop: continue
        if mode!='piano' and result:
            prev = result[-1]
            if prev['start'] >= start-1e-4:
                if prev['velocity'] >= note['velocity']: continue
                result.pop()
            elif start-prev['end'] <= 1.05*grid:
                prev['end']=start
        result.append(dict(note,pitch=key,start=start,end=stop))
    return result
