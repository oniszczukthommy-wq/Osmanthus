// Local timing estimates for music videos. All public times are absolute song
// seconds. The decoded PCM is limited to the user-selected audio range.
export const PCM_RATE = 8000;
const FPS = 100;
const HOP = PCM_RATE / FPS;
const round = n => Math.round(n * 1000) / 1000;
const clamp = n => Math.min(1, Math.max(0, n));
const noPulse = () => ({bpm: null, confidence: 0, beats: [], accents: []});

function envelope(buf) {
  // Split out bass and upper transients: a kick need not raise full-band RMS.
  const frames = Math.floor(buf.length / (2 * HOP));
  const rms = new Float32Array(frames), low = new Float32Array(frames), high = new Float32Array(frames);
  let peak = 0, bass = 0, smooth = 0;
  for (let i = 0, pos = 0; i < frames; ++i) {
    let full = 0, bottom = 0, top = 0;
    for (let j = 0; j < HOP; ++j, pos += 2) {
      const x = buf.readInt16LE(pos) / 32768;
      bass += .11 * (x - bass);
      smooth += .63 * (x - smooth);
      full += x*x;
      bottom += bass*bass;
      top += (x-smooth)**2;
    }
    low[i] = Math.sqrt(bottom / HOP);
    high[i] = Math.sqrt(top / HOP);
    rms[i] = Math.sqrt(full / HOP);
    peak = Math.max(peak, rms[i]);
  }
  return {rms,low,high,peak};
}

function attacks({rms, low, high, peak}) {
  if (peak < 1e-4) return [];
  const flux = new Float32Array(rms.length);
  for (const [level,weight] of [[low,.43],[rms,.33],[high,.24]]) {
    // Compare two adjacent 30 ms windows. Ignore low-level ripples in held tones.
    const floor = peak * (level === high ? .014 : .09);
    for (let i = 3; i + 2 < level.length; ++i) {
      const before = level[i-3] + level[i-2] + level[i-1];
      const after = level[i] + level[i+1] + level[i+2];
      flux[i] += weight * Math.max(0, Math.log((floor+after)/(floor+before)) - .15);
    }
  }
  const peaks = [];
  for (let i = 3; i + 2 < flux.length; ++i) {
    if (flux[i] < .09 || flux[i] < flux[i-1] || flux[i] <= flux[i+1]) continue;
    const last = peaks.at(-1);
    if (last && i-last.i < 7) {
      if (last.weight >= flux[i]) continue;
      peaks.pop();
    }
    peaks.push({i,weight:flux[i]});
  }
  return peaks;
}

function detectPulse(peaks, frames, start) {
  if (peaks.length < 6 || frames < 350) return noPulse();
  // Compute periodicity from the sparse onset pairs. Each lag is smoothed
  // across ±30 ms to handle slightly early or late performances.
  const pairs = new Float64Array(560);
  const power = peaks.reduce((sum,p) => sum + p.weight**2,0);
  for (let i=0;i<peaks.length;++i) {
    for (let j=i+1; j<peaks.length; ++j) {
      const delta = peaks[j].i - peaks[i].i;
      if (delta >= pairs.length) break;
      pairs[delta] += peaks[i].weight * peaks[j].weight / power;
    }
  }
  const ac = new Float64Array(pairs.length);
  for (let lag=6;lag<ac.length-6;lag++) {
    for (let k=-6;k<=6;k++) ac[lag] += pairs[lag+k] * Math.exp(-.5*(k/2)**2);
  }
  const at = lag => {
    const i = Math.floor(lag);
    return ac[i] + (ac[i+1] - ac[i]) * (lag-i);
  };
  const volume = peaks.reduce((sum,p)=>sum+p.weight,0);
  let best = null;
  // Fine tempo search prevents a rounded BPM drifting off by a whole beat.
  for (let step=900;step<=4100;step++) {
    const bpm = step/20;
    const period = 60*FPS/bpm;
    const correlation = (at(period)+.62*at(2*period)+.39*at(3*period)+.31*at(4*period))/2.32;
    if (correlation < .075) continue;
    let x=0,y=0,u=0,v=0,w=0,z=0;
    for (const p of peaks) {
      const a=2*Math.PI*p.i/period, c=Math.cos(a), s=Math.sin(a);
      x+=p.weight*c;
      y+=p.weight*s;
      const c2=c*c-s*s, s2=2*s*c;
      u+=p.weight*c2;
      v+=p.weight*s2;
      w+=p.weight*(c2*c2-s2*s2);
      z+=p.weight*2*c2*s2;
    }
    const fundamental=Math.hypot(x,y)/volume;
    const coherence = fundamental + (.35*Math.hypot(u,v)+.23*Math.hypot(w,z))/volume;
    // Eighth-note percussion often wins by a narrow margin in dense tracks.
    // Prefer the half-tempo alternative only when adjacent beats aren't
    // individually clear and every second beat has equally strong evidence.
    const dense = fundamental < .72 && bpm > 145 && at(2*period) >= .86*at(period);
    const prior = fundamental>.8 ? .52 : 1.18;
    const score = (correlation + .51 * coherence) * Math.exp(-prior*Math.log(bpm/108)**2) * (dense ? .84 : 1);
    if (!best || best.score < score) best={score,period,bpm,correlation,coherence};
  }
  if (!best) return noPulse();

  // Align phase to observed onsets, rather than assuming the excerpt begins
  // on a beat. For syncopated tracks this is an estimate, not a time signature.
  const {period,bpm,correlation,coherence} = best;
  let phase=0, max=-1;
  for (let k=0;k<100;k++) {
    const offset = period*k/100;
    let score=0;
    for (const p of peaks) {
      const dist = p.i-offset-period*Math.round((p.i-offset)/period);
      score+=p.weight * Math.exp(-.5*(dist/3.5)**2);
    }
    if (score > max) {phase=offset; max=score;}
  }
  const beats=[], strength=[];
  let j=0, supported=0;
  for (let i=phase;i<frames;i+=period) {
    while (j<peaks.length && peaks[j].i < i-7) j++;
    let weight = 0;
    for (let k=j; k<peaks.length && peaks[k].i<=i+7; ++k)
      weight=Math.max(weight,peaks[k].weight*Math.exp(-.5*((peaks[k].i-i)/4)**2));
    if (weight>.075) supported++;
    strength.push(weight);
    beats.push(round(start+i/FPS));
  }
  const support = supported / Math.max(beats.length,1);
  const confidence = round(clamp(.43*correlation + .37*coherence + .36*support));
  if (supported<5 || support<.36 || confidence<.46 || coherence < .16) return noPulse();
  const sorted = [...strength].sort((a,b)=>a-b);
  const threshold = Math.max(sorted[Math.floor(strength.length*.65)], sorted[Math.floor(strength.length*.90)]*.72);
  const accents = beats.filter((_,k)=>strength[k]>=Math.max(.09, threshold));
  return {bpm, confidence, beats, accents};
}

export function musicFeatures(bytes, range) {
  const start = range.start;
  const audio=envelope(bytes), energy=[];
  for(let i=0; i<audio.rms.length; i+=50) {
    const block=audio.rms.subarray(i,i+50);
    energy.push({time:round(start+i/FPS),value:round(block.reduce((a,b)=>a+b,0)/block.length/Math.max(.00001,audio.peak))});
  }
  const peaks=attacks(audio);
  const rhythm=detectPulse(peaks,audio.rms.length,start);
  const accents=[];
  for (const p of peaks) {
    const time=round(start+p.i/FPS);
    if (p.weight>.19 && (!accents.length || time-accents.at(-1)>.28)) accents.push(time);
  }
  return {basis:'local-energy-and-accent-estimates', energy, accents, rhythm,
    note: rhythm.bpm ? '节奏来自选段内声学重音估计，未校验拍号。' : '节拍证据不足，沿用乐句和响度估计。'};
}
