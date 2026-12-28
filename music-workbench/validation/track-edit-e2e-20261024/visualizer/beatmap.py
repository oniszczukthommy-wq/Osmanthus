"""Music cues for local MV editing. All offsets are on the source audio clock."""
import math
import re

import numpy as np

RATE = 8000
HZ = 100


def _onsets(samples):
    """Positive spectral changes across drums, mid-range and treble at 10 ms."""
    size = 384
    window = np.hanning(size).astype('f4')
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(samples, size//2), size)[::RATE//HZ]
    levels = np.empty((len(frames), 3))
    prev = np.zeros(size//2+1)
    for pos in range(0, len(frames), 512):
        bins = np.log1p(12*np.abs(np.fft.rfft(frames[pos:pos+512]*window)))
        delta = np.maximum(0, np.diff(bins, axis=0, prepend=prev[None, :]))
        prev = bins[-1]
        levels[pos:pos+len(delta)] = np.column_stack(
            [delta[:, a:b].mean(1) for a,b in ((1,10), (10,100), (100,190))])
    levels /= np.maximum(np.percentile(levels,95,axis=0), .035)
    flux = levels.clip(0, 6) @ np.array([.32, .42, .26])
    baseline = np.convolve(flux, np.ones(17)/17, mode='same')
    return np.maximum(0, flux-.78*baseline)


def _tempo(flux):
    """Estimate one global pulse. Abstain on sparse, diffuse or contradictory evidence."""
    unknown = (None, 0., [])
    peaks = np.flatnonzero((flux[1:-1] > flux[:-2]) & (flux[1:-1] >= flux[2:])
                          & (flux[1:-1] > max(.2, np.percentile(flux, 75))))+1
    if peaks.size < 5:
        return unknown
    # Evaluate the periodicity of the attack curve and its first few harmonics.
    smooth = np.convolve(flux, np.exp(-.5*(np.arange(-4,5)/1.2)**2), mode='same')
    n = max(65536, 1 << (len(flux)*5).bit_length())
    spectrum = np.abs(np.fft.rfft(smooth-smooth.mean(), n))
    ac = np.fft.irfft(spectrum**2)[:len(flux)]
    ac /= max(ac[0],1e-8)
    scale = np.arange(45.,205.001,.01)
    lag = HZ*60/scale
    lags = np.arange(len(ac))
    vote = sum(w*np.interp(lag*i,lags,ac,right=0) for i,w in ((1,1.),(2,.67),(3,.4),(4,.43),(.5,.24)))
    frequencies = np.fft.rfftfreq(n,1/HZ)
    power = sum(w*np.interp(scale*i/60,frequencies,spectrum) for i,w in ((1,1.),(2,.65),(4,.2)))
    # A sharp fundamental at the faster candidate discourages cutting at
    # half-time on sparse, fast music with identical repeated accents.
    score = vote + .65*power/max(1e-8,power.max())
    if len(peaks) < len(flux)*4/HZ and np.percentile(flux,75)<.05:
        fundamental = np.interp(scale/60, frequencies, spectrum)
        score += .55*fundamental/max(1e-8,fundamental.max())
    score *= np.exp(-.6*np.log(scale/112)**2)
    idx = int(np.argmax(score))
    bpm = float(scale[idx])
    if abs(bpm-round(bpm)) < min(.2,12*HZ/len(flux)):
        bpm = round(bpm)
    step = HZ*60/bpm
    # Fold transients into one cycle. Smooth around the wrap point as well.
    phase = np.rint(peaks%step/step*100).astype(int)%100
    hist = np.bincount(phase, weights=flux[peaks], minlength=100)
    sigma = 3.5/step*100
    mode = np.argmax(np.convolve(np.tile(hist,3),np.exp(-.5*(np.arange(-50,51)/sigma)**2),'same')[100:200])
    offset = mode*step/100
    if step-offset < 1.2:
        offset = 0.
    # Reject non-periodic audio. A short run of clicks in a long track is
    # insufficient evidence to project a grid throughout the whole recording.
    grid = np.arange(offset,len(flux)-1,step)
    hit = np.abs((peaks-offset+step/2)%step-step/2)<min(.14*step,5)
    coverage = len(np.unique(np.rint((peaks[hit]-offset)/step)))/max(1, len(grid))
    strength = float(np.interp(step,lags,ac))
    if strength < .105 or coverage < .34 or len(grid)<5:
        return unknown
    confidence = np.clip(.65*min(1.,strength*2.4)+.35*coverage,0,1)
    return round(float(bpm),2), round(float(confidence),3), np.round(grid/HZ,4).tolist()


def _choruses(rows, limit):
    """Use source chorus tags, then matching runs of independently timed lines."""
    lines = []
    for row in rows[:1000]:
        if not isinstance(row,dict) or row.get('estimated'):
            continue
        start, end = row.get('start'), row.get('end')
        if type(start) not in (int,float) or type(end) not in (int,float) or not 0<=start<end<=limit+.05:
            continue
        text = ''.join(c.lower() for c in str(row.get('text') or '') if c.isalnum())
        if not text or lines and start <= lines[-1][0]:
            continue
        section = str(row.get('section') or '').strip().lower()
        tagged = bool(re.fullmatch(r'(副歌|chorus|hook|refrain)[ _-]*[0-9]*',section))
        lines.append((start,min(end,limit),text,tagged))
    sections = []
    for i,(start,end,_,tag) in enumerate(lines):
        if not tag:
            continue
        if sections and lines[i-1][3] and start-sections[-1][1]<8:
            sections[-1][1] = end
        else:
            sections.append([start,end])
    inferred = not sections
    if inferred:
        pairs = {}
        for i in range(len(lines)-1):
            a,b = lines[i:i+2]
            if a[2]!=b[2] and len(a[2])+len(b[2])>=6 and b[0]-a[1]<8:
                pairs.setdefault((a[2], b[2]), []).append(i)
        repeated = sorted(i for ids in pairs.values() if len(ids)>1 for i in ids)
        previous = -2
        for i in repeated:
            if i==previous+1:
                sections[-1][1] = lines[i+1][1]
            else:
                sections.append([lines[i][0],lines[i+1][1]])
            previous = i
    cues = []
    for start,end in sections:
        if end-start<4 or end-start>60:
            continue
        name = '重复段' if inferred else '副歌'
        cues.append(dict(start=round(start,3),end=round(end,3),kind='chorus', label=f'{name} {len(cues)+1}'))
    return cues[:4]


def _energy(samples, limit, bpm, beats):
    # Prefer full beat groups and avoid the last seconds when no duration
    # metadata is available to distinguish the music from a spoken end tag.
    span = min(limit, 32*60/bpm if bpm else 15.)
    if span<4:
        return []
    block = RATE//10
    samples = samples[:int(limit*RATE)]
    count = len(samples)//block
    power = np.mean(samples[:count*block].reshape(count,block)**2,axis=1,dtype='f8')
    if np.max(power)<1e-7:
        return []
    cumulative = np.r_[0,np.cumsum(np.sqrt(power))]
    starts = [t for t in beats if t+span<=limit] or [0.]
    if not bpm:
        starts = np.arange(0.,limit-span+.001,.25)
    lo = np.rint(np.array(starts)*10).astype(int)
    hi = np.minimum(count,np.rint((np.array(starts)+span)*10).astype(int))
    index = int(np.argmax((cumulative[hi]-cumulative[lo])/(hi-lo)))
    start = float(starts[index])
    return [dict(start=round(start,3),end=round(start+span,3),kind='energy',label='高能片段')]


def analyze(samples, duration, lyrics, music_duration=None):
    if not samples.size or not np.isfinite(samples).all() or not math.isfinite(duration) or duration<=0:
        raise ValueError('音频没有可分析的采样')
    duration = min(len(samples)/RATE, duration)
    known = type(music_duration) in (int,float) and 0<music_duration<=duration and duration-music_duration<=5.
    limit = music_duration if known else duration
    audio = samples[:int(limit*RATE)]
    bpm, confidence, beats = (None,0.,[])
    if limit>=4 and np.max(np.abs(audio)) > .0002:
        bpm,confidence,beats = _tempo(_onsets(audio))
    highlights = _choruses(lyrics or [],limit)
    if not highlights:
        stop = limit if known or limit<12 else limit-3.
        highlights = _energy(audio,stop,bpm,beats)
    return dict(bpm=bpm,confidence=confidence,beats=beats,highlights=highlights)
