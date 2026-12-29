'use strict';

const tracks = Array.from(document.querySelectorAll('audio'));
const switches = Array.from(document.querySelectorAll('[data-mix]'));
const range = document.querySelector('.seek input');
const toggle = document.querySelector('#toggle');
const cover = document.querySelector('.art');
const repeat = document.querySelector('#repeat');
const time = document.querySelector('#time');
const hint = document.querySelector('.hint');
const duration = Number(range.max);
// B includes 720 ms of lead-in. The scrubber always uses excerpt time.
const offsets = [0, .72];
let index = 0;
let intent = 0;
let frame;
let lastBar = -1;

// Peak amplitude of the original excerpt in 120 equal windows.
const peaks = [8, 24, 24, 27, 18, 21, 21, 16, 24, 19, 16, 17, 16, 14, 15, 12, 7, 14, 13, 21, 18, 15, 14, 14, 11, 12, 10, 8, 8, 32, 38, 32, 34, 27, 34, 23, 44, 35, 46, 37, 35, 27, 36, 35, 40, 41, 31, 31, 30, 29, 25, 25, 28, 30, 25, 25, 33, 30, 26, 25, 35, 34, 17, 21, 23, 20, 22, 26, 24, 13, 11, 12, 11, 13, 17, 18, 12, 11, 20, 11, 12, 12, 12, 11, 9, 8, 10, 7, 21, 17, 33, 24, 31, 21, 23, 23, 23, 31, 29, 26, 21, 18, 18, 25, 36, 31, 26, 25, 31, 36, 29, 31, 31, 27, 21, 9, 12, 22, 24, 18];
const bars = peaks.map((peak, i) => {
  const bar = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bar.setAttribute('x', i * 4);
  bar.setAttribute('y', 24 - peak / 2);
  bar.setAttribute('width', 2.6);
  bar.setAttribute('height', peak);
  bar.setAttribute('rx', 1.3);
  document.querySelector('#wave').append(bar);
  return bar;
});

function paint(t) {
  const value = Math.max(0, Math.min(duration, t));
  range.value = value;
  time.textContent = '0:' + String(Math.floor(value)).padStart(2, '0');
  range.setAttribute('aria-valuetext', value.toFixed(1) + ' 秒');
  const filled = Math.ceil(value / duration * bars.length);
  if (lastBar !== filled) {
    bars.forEach((bar, i) => bar.setAttribute('fill', i < filled ? 'var(--accent)' : 'currentColor'));
    lastBar = filled;
  }
}

function pause() {
  intent++;
  cancelAnimationFrame(frame);
  tracks.forEach(track => track.pause());
  toggle.classList.remove('playing');
  toggle.setAttribute('aria-label', '播放');
  cover.setAttribute('aria-label', '播放唱片');
}

function finish() {
  pause();
  paint(0);
  if (repeat.getAttribute('aria-pressed') === 'true') play();
}

function tick() {
  const track = tracks[index];
  const t = track.currentTime - offsets[index];
  if (track.ended || t >= duration) return finish();
  paint(t);
  frame = requestAnimationFrame(tick);
}

async function play() {
  cancelAnimationFrame(frame);
  const token = ++intent;
  const track = tracks[index];
  const pos = Number(range.value) >= duration ? 0 : Number(range.value);
  toggle.classList.add('playing');
  toggle.setAttribute('aria-label', '暂停');
  cover.setAttribute('aria-label', '暂停唱片');
  try {
    track.currentTime = pos + offsets[index];
    await track.play();
    if (token !== intent) return;
    hint.textContent = '';
    tick();
  } catch {
    if (token !== intent) return;
    playbackError();
  }
}

function playbackError() {
  pause();
  hint.textContent = location.protocol === 'file:'
    ? '无法播放，请确认已完整解压 examples 文件夹。'
    : '音频加载失败，请检查网络后重试。';
}

const playing = () => toggle.classList.contains('playing');
tracks.forEach((track, i) => {
  track.onended = () => {
    if (i === index && playing() && track.ended) finish();
  };
  track.onerror = () => {
    if (i === index && playing()) playbackError();
  };
});
toggle.onclick = cover.onclick = () => playing() ? pause() : play();
repeat.onclick = () => {
  repeat.setAttribute('aria-pressed', String(repeat.getAttribute('aria-pressed') !== 'true'));
};
range.oninput = () => {
  const pos = Number(range.value);
  if (playing()) tracks[index].currentTime = pos + offsets[index];
  paint(pos);
};
switches.forEach((button, i) => {
  button.onclick = () => {
    if (index === i && playing()) return;
    if (playing() && !tracks[index].seeking && tracks[index].readyState >= 2) {
      paint(tracks[index].currentTime - offsets[index]);
    }
    pause();
    index = i;
    switches.forEach((item, j) => item.setAttribute('aria-pressed', String(j === index)));
    play();
  };
});

document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
      event.isComposing || document.querySelector('#listen').hidden) return;
  const key = event.key.toLowerCase();
  if (key === 'a' || key === 'b') {
    switches[key === 'a' ? 0 : 1].click();
  } else if (key === ' ' && !event.target.closest('button, a, input')) {
    event.preventDefault();
    toggle.click();
  }
});

const steps = document.querySelectorAll('.steps button');
steps.forEach((button, i) => {
  button.onclick = () => {
    const img = document.querySelector('#studio img');
    img.src = 'media/' + button.dataset.shot + '.png';
    img.parentElement.href = img.getAttribute('src');
    img.alt = button.textContent;
    steps.forEach((item, j) => item.setAttribute('aria-pressed', String(i === j)));
  };
});

function navigate() {
  pause();
  const section = location.hash === '#studio' ? '#studio' : '#listen';
  document.querySelectorAll('section').forEach(s => { s.hidden = '#' + s.id !== section; });
  document.querySelectorAll('nav a').forEach(link => {
    if (link.hash === section) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', navigate);
window.addEventListener('pagehide', pause);
paint(0);
navigate();
