import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const script = fs.readFileSync(new URL('./hum-recorder.js', import.meta.url), 'utf8');
const flush = () => new Promise((cb) => setImmediate(cb));
function fixture({ worklet = false, permission = 'ok', broken = false } = {}) {
  let ask = 0,
    resolve,
    context,
    processor;
  const timers = new Map(),
    files = [],
    messages = [];
  const button = new EventTarget(),
    window = new EventTarget();
  button.textContent = '录制哼唱';
  button.setAttribute = (k, v) => (button[k] = v);
  const track = {
    stop() {
      this.stopped = true;
      this.readyState = 'ended';
    },
  };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  function node() {
    return {
      gain: { value: 1 },
      connect() {},
      disconnect() {
        this.closed = true;
      },
    };
  }
  class AC {
    constructor() {
      context = this;
      this.sampleRate = 8000;
      this.state = 'running';
      if (worklet)
        this.audioWorklet = {
          addModule: async () => {
            if (broken) throw Error('blocked');
          },
        };
    }
    async resume() {}
    async close() {
      this.state = 'closed';
    }
    createMediaStreamSource() {
      return node();
    }
    createGain() {
      return node();
    }
    createScriptProcessor() {
      return (processor = node());
    }
  }
  window.AudioContext = AC;
  window.AudioWorkletNode = class {
    constructor() {
      processor = this;
      this.port = {
        close() {
          this.closed = true;
        },
      };
    }
    connect() {}
    disconnect() {
      this.closed = true;
    }
  };
  const navigator = {
    mediaDevices: {
      async getUserMedia(opts) {
        ask++;
        assert.equal(opts.video, false);
        if (permission === 'wait') return new Promise((done) => (resolve = () => done(stream)));
        if (permission === 'deny') throw Object.assign(Error('denied'), { name: 'NotAllowedError' });
        return stream;
      },
    },
  };
  const timer = (fn, ms) => {
      timers.set(ms, fn);
      return ms;
    },
    clear = (id) => timers.delete(id);
  vm.runInNewContext(script, {
    window,
    navigator,
    File,
    Blob,
    URL,
    Date,
    Float32Array,
    ArrayBuffer,
    DataView,
    setTimeout: timer,
    clearTimeout: clear,
    setInterval: timer,
    clearInterval: clear,
  });
  const dispose = window.setupHumRecorder(
    button,
    (f) => files.push(f),
    (m, e = false) => messages.push({ m, e })
  );
  const click = async () => {
    button.dispatchEvent(new Event('click'));
    await flush();
  };
  const push = (n = 2500, volume = 0.42) => {
    const frames = Float32Array.from(
      { length: n },
      (_, i) => volume * Math.sin((2 * Math.PI * i * 220) / 8000)
    );
    if (processor.port) processor.port.onmessage({ data: frames });
    else processor.onaudioprocess({ inputBuffer: { getChannelData: () => frames } });
  };
  const exit = () => {
    assert.equal(context.state, 'closed');
    assert.equal(timers.size, 0);
    assert.equal(button.textContent, '录制哼唱');
  };
  return {
    button,
    window,
    track,
    files,
    messages,
    timers,
    click,
    push,
    dispose,
    get count() {
      return ask;
    },
    grant: () => resolve(),
    exit,
  };
}
for (const config of [{ worklet: true }, { worklet: true, broken: true }, { worklet: false }]) {
  test('click-only mic capture, RIFF and cleanup ' + JSON.stringify(config), async () => {
    const f = fixture(config);
    assert.equal(f.count, 0);
    await f.click();
    assert.equal(f.count, 1);
    assert.match(f.button.textContent, /停止录音/);
    f.push();
    await f.click();
    assert.ok(f.track.stopped);
    f.exit();
    assert.equal(f.files.length, 1);
    const file = f.files[0];
    const b = Buffer.from(await file.arrayBuffer());
    assert.equal(b.subarray(0, 4).toString(), 'RIFF');
    assert.equal(b.subarray(8, 12).toString(), 'WAVE');
    assert.equal(b.readUInt32LE(24), 8000);
    assert.equal(b.readUInt16LE(22), 1);
    assert.equal(b.readUInt16LE(34), 16);
    assert.equal(b.readUInt32LE(40), 5000);
    assert.equal(b.length, 5044);
    f.dispose();
    await f.click();
    assert.equal(f.count, 1);
  });
}
test('permission rejection, cancel late grant, and no empty output', async () => {
  const a = fixture({ permission: 'deny' });
  await a.click();
  a.exit();
  assert.match(a.messages.at(-1).m, /允许/);
  const b = fixture({ permission: 'wait' });
  await b.click();
  await b.click();
  b.grant();
  await flush();
  b.exit();
  assert.ok(b.track.stopped);
  const c = fixture();
  await c.click();
  c.push(5000, 0);
  await c.click();
  c.exit();
  assert.equal(c.files.length, 0);
  assert.ok(c.messages.at(-1).e);
});
test('pagehide, Escape and disconnect discard audio and stop tracks', async () => {
  for (const action of ['pagehide', 'Escape', 'ended']) {
    const f = fixture();
    await f.click();
    f.push();
    if (action === 'pagehide') f.window.dispatchEvent(new Event('pagehide'));
    if (action === 'Escape') f.window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    if (action === 'ended') f.track.onended();
    assert.ok(f.track.stopped);
    f.exit();
    assert.equal(f.files.length, 0);
  }
});
test('120s sample bound and deadline timer independently finish exactly once', async () => {
  const a = fixture();
  await a.click();
  a.push(8000 * 121);
  assert.equal(a.files[0].size, 44 + 2 * 8000 * 120);
  a.exit();
  const b = fixture();
  await b.click();
  b.push(4096);
  b.timers.get(120000)();
  await flush();
  b.exit();
  assert.equal(b.files.length, 1);
});
