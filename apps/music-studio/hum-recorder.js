// A recording begins only from the user's click. No upload or other network I/O.
(() => {
  'use strict';
  const LIMIT = 120;
  const setups = new WeakMap();

  // Keep the processor in this asset so a separately mounted workbench needs no
  // additional route. Unconnected outputs remain silent, avoiding mic feedback.
  const worklet = `
    class HumInput extends AudioWorkletProcessor {
      process(inputs) {
        const channel = inputs[0]?.[0];
        if (channel?.length) {
          const copy = channel.slice();
          this.port.postMessage(copy, [copy.buffer]);
        }
        return true;
      }
    }
    registerProcessor('hum-input', HumInput);
  `;

  function waveFile(op) {
    const data = new ArrayBuffer(44 + 2 * op.length);
    const view = new DataView(data);
    const text = (at, value) => {
      for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i));
    };
    text(0, 'RIFF');
    view.setUint32(4, data.byteLength - 8, true);
    text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, op.rate, true);
    view.setUint32(28, op.rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, 'data');
    view.setUint32(40, op.length * 2, true);
    let at = 44;
    for (const chunk of op.chunks) {
      for (const x of chunk) {
        view.setInt16(at, Math.round(x * (x < 0 ? 32768 : 32767)), true);
        at += 2;
      }
    }
    return new File([data], '哼唱-' + Date.now() + '.wav', {type: 'audio/wav'});
  }

  function release(op) {
    clearInterval(op.timer);
    clearTimeout(op.deadline);
    const node = op.processor;
    if (node?.port) {
      node.port.onmessage = null;
      node.port.close();
      node.onprocessorerror = null;
    } else if (node) node.onaudioprocess = null;
    for (const item of [op.source, node, op.silent]) {
      try { item?.disconnect(); } catch { /* Already closed. */ }
    }
    for (const track of op.stream?.getTracks() || []) {
      track.onended = null;
      track.stop();
    }
    if (op.context && op.context.state !== 'closed') {
      try { void op.context.close().catch(() => {}); } catch { /* Already closed. */ }
    }
    if (op.objectUrl) URL.revokeObjectURL(op.objectUrl);
    op.chunks.length = 0;
  }

  window.setupHumRecorder = function setupHumRecorder(button, onFile, onMessage) {
    if (!button) return () => {};
    setups.get(button)?.();
    let current = null, disposed = false;
    const idleText = button.textContent.trim() || '录制哼唱';
    const label = (text, active = false) => {
      button.textContent = text;
      button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-label', text);
      button.title = active ? '点击停止并使用录音，按 Esc 放弃' : '录制单人哼唱，最长 120 秒';
    };
    label(idleText);

    function abandon(op, message = '', error = false) {
      if (!op || current !== op) return;
      current = null;
      release(op);
      label(idleText);
      if (message) onMessage(message, error);
    }

    async function finish(op) {
      if (op !== current || !op?.recording) return;
      if (op.length < .25 * op.rate || op.energy < op.length * 1e-7) {
        abandon(op, '录音太短或没有收到声音，请靠近麦克风重新哼唱。', true);
        return;
      }
      let file;
      try {
        file = waveFile(op);
      } catch {
        abandon(op, '无法保存这段录音，请缩短时长后再试。', true);
        return;
      }
      abandon(op);
      onMessage('录音已完成，正在读取哼唱。');
      try {
        await onFile(file);
      } catch (error) {
        if (!disposed && !current) onMessage(error?.message || '无法读取录音，请重新录制。', true);
      }
    }

    function capture(op, samples) {
      if (current !== op || !op.recording) return;
      const n = Math.min(samples.length, op.rate * LIMIT - op.length);
      if (n <= 0) return;
      const chunk = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = Number.isFinite(samples[i]) ? Math.min(1, Math.max(-1, samples[i])) : 0;
        chunk[i] = x;
        op.energy += x * x;
      }
      op.chunks.push(chunk);
      op.length += n;
      if (op.length >= LIMIT * op.rate) void finish(op);
    }

    async function begin() {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!navigator.mediaDevices?.getUserMedia || !Context) {
        onMessage('当前浏览器无法录音，请在本机浏览器打开，或导入已有录音。', true);
        return;
      }
      const op = {chunks: [], length: 0, energy: 0, recording: false};
      current = op;
      label('取消录音');
      onMessage('请允许使用麦克风。录音在本机处理，可按 Esc 取消。');
      try {
        const context = op.context = new Context();
        // Resume during the activation gesture. Do not wait for permission
        // before calling resume(), as Safari can lose the gesture meanwhile.
        const resumed = Promise.resolve(context.resume()).then(() => true, () => false);
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false},
          video: false,
        });
        if (current !== op) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        op.stream = stream;
        const tracks = stream.getAudioTracks();
        if (!tracks.length || tracks.every(track => track.readyState === 'ended')) {
          abandon(op, '没有可用的麦克风，请检查设备连接。', true);
          return;
        }
        tracks.forEach(track => {
          track.onended = () => abandon(op, '麦克风已断开，录音已取消。', true);
        });
        if (!await resumed) throw Error('audio unavailable');
        if (current !== op) return;
        op.rate = context.sampleRate;
        if (!Number.isInteger(op.rate) || op.rate < 8000 || op.rate > 96000) {
          abandon(op, '麦克风采样率不支持，请改用 44.1 或 48 kHz。', true);
          return;
        }
        op.source = context.createMediaStreamSource(stream);
        op.silent = context.createGain();
        op.silent.gain.value = 0;
        if (context.audioWorklet && window.AudioWorkletNode) {
          try {
            op.objectUrl = URL.createObjectURL(new Blob([worklet], {type: 'text/javascript'}));
            await context.audioWorklet.addModule(op.objectUrl);
            if (current !== op) return;
            op.processor = new window.AudioWorkletNode(context, 'hum-input', {channelCount: 1, channelCountMode: 'explicit'});
            op.processor.port.onmessage = event => capture(op, event.data);
            op.processor.onprocessorerror = () => abandon(op, '录音处理已中断，请重试。', true);
          } catch {
            if (current !== op) return;
            // Older Safari or local policies that do not allow blob modules.
          } finally {
            if (op.objectUrl) {
              URL.revokeObjectURL(op.objectUrl);
              op.objectUrl = null;
            }
          }
        }
        if (!op.processor) {
          op.processor = context.createScriptProcessor(2048, 1, 1);
          op.processor.onaudioprocess = e => capture(op, e.inputBuffer.getChannelData(0));
        }
        op.source.connect(op.processor);
        op.processor.connect(op.silent);
        op.silent.connect(context.destination);
        op.recording = true;
        op.start = Date.now();
        const refresh = () => {
          if (current !== op) return;
          const elapsed = Math.min(LIMIT, Math.floor((Date.now() - op.start) / 1000));
          const clock = [Math.floor(elapsed / 60), elapsed % 60].map(n => String(n).padStart(2, '0')).join(':');
          label('停止录音 ' + clock, true);
        };
        refresh();
        op.timer = setInterval(refresh, 500);
        op.deadline = setTimeout(() => void finish(op), LIMIT * 1000);
        onMessage('正在录音，请单独哼唱旋律。点击停止，按 Esc 放弃，最长 120 秒。');
      } catch (error) {
        const reason = {NotAllowedError: '请在浏览器中允许使用麦克风后重试。',
                        SecurityError: '浏览器未允许使用麦克风，请检查站点权限。',
                        NotFoundError: '没有找到麦克风，请检查设备连接。',
                        NotReadableError: '麦克风被占用或无法读取，请检查设备。'}[error?.name];
        abandon(op, reason || '无法启动录音，请检查麦克风或导入已有录音。', true);
      }
    }

    function click(event) {
      event.preventDefault();
      if (!current) void begin();
      else if (current.recording) void finish(current);
      else cancel();
    }
    function cancel() { abandon(current, '录音已取消。'); }
    function key(event) { if (event.key === 'Escape' && current) cancel(); }
    function hide() { abandon(current); }
    function dispose() {
      disposed = true;
      hide();
      button.removeEventListener('click', click);
      window.removeEventListener('keydown', key);
      window.removeEventListener('pagehide', hide);
      setups.delete(button);
    }
    button.addEventListener('click', click);
    window.addEventListener('keydown', key);
    window.addEventListener('pagehide', hide);
    setups.set(button, dispose);
    dispose.cancel = cancel;
    return dispose;
  };
})();
