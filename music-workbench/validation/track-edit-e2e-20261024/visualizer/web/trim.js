import {highlight} from './captions.js';
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

function clock(ticks) {
  const two = n => String(n).padStart(2, '0');
  return two(Math.floor(ticks / 6000)) + ':' + two(Math.floor(ticks / 100) % 60)
    + '.' + two(ticks % 100);
}

// Aggregate the loudest RMS frame in each column of the full song.
function waveform(canvas, spectrum) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const scale = Math.min(devicePixelRatio, 2);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  const frames = spectrum?.frames || [];
  const count = Math.max(1, Math.floor(width / 3.5));
  const peaks = new Float32Array(count);
  for (let i = 0; i < count && frames.length; i++) {
    const first = Math.floor(i * frames.length / count);
    const last = Math.ceil((i + 1) * frames.length / count);
    for (let j = first; j < last; j++) {
      const frame = frames[j];
      const power = frame.reduce((sum, value) => sum + value * value, 0);
      peaks[i] = Math.max(peaks[i], Math.sqrt(power / frame.length));
    }
  }
  const max = Math.max(...peaks) || 1;
  const accent=getComputedStyle(canvas).getPropertyValue('--rt-spot').trim()||'#d4ff59';
  return (from, to) => {
    ctx.clearRect(0, 0, width, height);
    peaks.forEach((peak, index) => {
      const position = (index + 0.5) / count;
      const radius = peak / max * height * 0.32;
      ctx.strokeStyle = position >= from && position <= to ? accent : '#667590';
      ctx.beginPath();
      ctx.moveTo(position * width, height / 2 - radius);
      ctx.lineTo(position * width, height / 2 + radius + 0.5);
      ctx.stroke();
    });
  };
}

export async function trimSong(song, spectrum, range = {}) {
  const dialog = document.querySelector('#trim');
  const find = selector => dialog.querySelector(selector);
  const wave = find('#wave'), bounds = find('#bounds'), needle = find('#needle');
  const from = find('#from'), to = find('#to'), play = find('#audition'), next = find('#useClip');
  const presets = dialog.querySelectorAll('[data-length]');
  const listeners = new AbortController();
  const { signal } = listeners;
  const audio = new Audio(song.audio);
  const status = document.createElement('small');
  status.setAttribute('role', 'status');
  status.style.cssText = 'max-width:65%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
  find('#fullTime').before(status);

  // Keep input, dragging and preset arithmetic in hundredths of a second.
  const total = Math.max(1, Math.floor(song.duration * 100 + 1e-8));
  const min = Math.min(10, total);
  let start = clamp(Math.round((range?.start ?? 0) * 100), 0, total - min);
  let end = clamp(Math.round((range?.end ?? (start / 100 + 30)) * 100), start + min, total);
  let cursor = start, result = null, drag = null, animation;
  dialog.showModal();
  find('#fullTime').textContent = clock(total);
  from.max = (total - min) / 100;
  to.min = min / 100;
  to.max = total / 100;
  let paint = waveform(find('#waveform'), spectrum);

  function seek(tick) {
    cursor = clamp(tick, start, end);
    needle.style.left = cursor / total * 100 + '%';
  }

  function playbackIcon(playing) {
    play.title = playing ? '暂停试听' : '试听选区';
    play.setAttribute('aria-label', play.title);
    play.innerHTML = playing ? '<i data-lucide="pause">Ⅱ</i>' : '<i data-lucide="play">▶</i>';
    window.lucide?.createIcons();
  }

  function stop() {
    cancelAnimationFrame(animation);
    if (!audio.paused) audio.pause();
    if (play.title !== '试听选区') playbackIcon(false);
  }

  function updateCursor() {
    if (audio.ended || audio.currentTime * 100 >= end) {
      stop();
      seek(start);
    } else {
      seek(audio.currentTime * 100);
    }
  }

  function tick() {
    updateCursor();
    if (!audio.paused) animation = requestAnimationFrame(tick);
  }

  audio.addEventListener('timeupdate', () => {
    if (!audio.paused) updateCursor();
  }, { signal });
  audio.addEventListener('ended', updateCursor, { signal });
  play.addEventListener('click', async () => {
    if (!audio.paused) return stop();
    audio.currentTime = (cursor >= end ? start : cursor) / 100;
    playbackIcon(true);
    try {
      await audio.play();
      if (!signal.aborted && !audio.paused) tick();
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError') return;
      stop();
      status.textContent = '试听失败，请检查音频后重试';
    }
  }, { signal });

  function refresh(writeInputs = true) {
    stop();
    seek(start);
    bounds.style.left = start / total * 100 + '%';
    bounds.style.width = (end - start) / total * 100 + '%';
    paint(start / total, end / total);
    find('#length').textContent = clock(end - start);
    if (writeInputs) {
      from.value = (start / 100).toFixed(2);
      to.value = (end / 100).toFixed(2);
    }
    status.textContent = song.title;
    status.style.color = '';
    play.disabled = next.disabled = false;
    for (const preset of presets) {
      const active = end - start === Number(preset.dataset.length) * 100;
      preset.classList.toggle('active', active);
      preset.setAttribute('aria-pressed', String(active));
    }
  }

  find('#clipLanguage').value = song.language||(song.instrumental?'none':'auto');
  find('#highlight').addEventListener('click',()=>{
    const best=highlight(song,spectrum,(end-start)/100);
    const ticks=end-start;
    start=clamp(Math.round(best.start*100),0,total-ticks);
    end=start+ticks;
    refresh();
    status.textContent='按实际能量和重复歌词推荐 · 可拖动微调';
  },{signal});
  for (const preset of presets) {
    preset.addEventListener('click', () => {
      const length = Math.min(total, Number(preset.dataset.length) * 100);
      start = Math.min(start, total - length);
      end = start + length;
      refresh();
    }, { signal });
  }

  for (const input of [from, to]) {
    input.addEventListener('input', () => {
      const left = Math.round(from.valueAsNumber * 100);
      const right = Math.round(to.valueAsNumber * 100);
      if (!from.validity.valid || !to.validity.valid || !(right - left >= min)) {
        stop();
        next.disabled = play.disabled = true;
        status.textContent = '请填写有效起止时间，至少保留 ' + min / 100 + ' 秒';
        status.style.color = '#bf384d';
        return;
      }
      start = left;
      end = right;
      refresh(false);
    }, { signal });
  }

  wave.addEventListener('pointerdown', event => {
    if (drag || event.button !== 0) return;
    event.preventDefault();
    stop();
    wave.setPointerCapture(event.pointerId);
    const rect = wave.getBoundingClientRect();
    const position = Math.round((event.clientX - rect.left) / rect.width * total);
    const edge = event.target.dataset.edge;
    if (!edge && (position < start || position > end)) {
      const length = end - start;
      start = clamp(position - Math.floor(length / 2), 0, total - length);
      end = start + length;
      refresh();
    }
    if (!edge) seek(position);
    drag = { id: event.pointerId, x: event.clientX, width: rect.width, edge, start, end };
  }, { signal });
  wave.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const delta = Math.round((event.clientX - drag.x) / drag.width * total);
    if (drag.edge === 'left') start = clamp(drag.start + delta, 0, end - min);
    else if (drag.edge === 'right') end = clamp(drag.end + delta, start + min, total);
    else {
      const length = drag.end - drag.start;
      start = clamp(drag.start + delta, 0, total - length);
      end = start + length;
    }
    refresh();
  }, { signal });
  wave.addEventListener('lostpointercapture', () => { drag = null; }, { signal });
  find('#back').addEventListener('click', () => {
    result = 'back';
    dialog.close();
  }, { signal });
  next.addEventListener('click', () => {
    result = { start: start / 100, end: end / 100, language:find('#clipLanguage').value };
    dialog.close();
  }, { signal });
  const observer = new ResizeObserver(() => {
    paint = waveform(find('#waveform'), spectrum);
    paint(start / total, end / total);
  });
  observer.observe(wave);
  playbackIcon(false);
  refresh();
  play.focus({ preventScroll: true });
  await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
  listeners.abort();
  observer.disconnect();
  stop();
  audio.removeAttribute('src');
  audio.load();
  status.remove();
  return result;
}
