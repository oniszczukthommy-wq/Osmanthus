// Only the rendered picture travels back to the local mixer. It cuts the
// original audio with the same start and duration, independent of playback.
function jpeg(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.type === 'image/jpeg') resolve(blob);
      else reject(new Error('浏览器无法输出 JPEG 画面。'));
    }, 'image/jpeg', 0.9);
  });
}

function h264Encoder(canvas, fps, append) {
  const { width, height } = canvas;
  let failure;
  const encoder = new VideoEncoder({
    output(chunk) {
      if (failure) return;
      try {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        // A length-prefixed AVC stream cannot be read as raw Annex B.
        if (bytes[0] || bytes[1] || !(bytes[2] === 1 || (bytes[2] === 0 && bytes[3] === 1))) {
          throw new Error('浏览器未输出 Annex B 视频流。');
        }
        append(new Blob([bytes]));
      } catch (error) {
        failure = error;
      }
    },
    error(error) { failure = error; },
  });
  try {
    encoder.configure({
      codec: 'avc1.420028',
      avc: { format: 'annexb' },
      width, height, framerate: fps,
      bitrate: Math.max(2_000_000, Math.round(width * height * fps * 0.15)),
      latencyMode: 'realtime',
    });
  } catch (error) {
    if (encoder.state !== 'closed') encoder.close();
    throw error;
  }
  return {
    async push(index) {
      if (failure) throw failure;
      const timestamp = Math.round(index * 1e6 / fps);
      const frame = new VideoFrame(canvas, {
        timestamp, duration: Math.round((index + 1) * 1e6 / fps) - timestamp,
      });
      try {
        encoder.encode(frame, { keyFrame: index % (fps * 2) === 0 });
      } finally {
        frame.close();
      }
      // Bound queued GPU surfaces even if drawing outruns the encoder.
      if (encoder.encodeQueueSize >= 8) await encoder.flush();
    },
    async finish() {
      await encoder.flush();
      if (failure) throw failure;
    },
    close() {
      if (encoder.state !== 'closed') encoder.close();
    },
  };
}

async function render(canvas, { fps, duration, draw, signal }, format, progress) {
  const parts = [];
  let size = 0;
  function append(blob) {
    size += blob.size;
    if (size > 512 * 1024 * 1024) {
      throw new RangeError('视频数据过大，请截取较短的片段或降低分辨率。');
    }
    parts.push(blob);
  }
  const encoder = format === 'h264' ? h264Encoder(canvas, fps, append) : null;
  if (encoder) signal?.addEventListener('abort', encoder.close, { once: true });
  const count = Math.ceil(duration * fps - 1e-8);
  try {
    for (let i = 0; i < count; i++) {
      signal?.throwIfAborted();
      try {
        await draw(canvas, i / fps);
      } catch (cause) {
        throw new Error(cause?.message || '模板画面绘制失败。', { cause });
      }
      signal?.throwIfAborted();
      if (encoder) await encoder.push(i);
      else append(await jpeg(canvas));
      progress(0.92 * (i + 1) / count);
      if (encoder && i % 12 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    await encoder?.finish();
    if (parts.length !== count) throw new Error('视频编码缺帧。');
    return new Blob(parts, { type: 'application/octet-stream' });
  } finally {
    if (encoder) {
      signal?.removeEventListener('abort', encoder.close);
      encoder.close();
    }
  }
}

export async function exportVideo(options) {
  const { width, height, fps, duration, start, songId, title, onProgress, signal } = options;
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n % 2 === 0)
      || !Number.isFinite(duration) || duration <= 0 || !Number.isFinite(start) || start < 0
      || !Number.isInteger(fps) || fps <= 0 || !songId) {
    throw new Error('请检查歌曲、画幅、帧率和选区。');
  }
  signal?.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  let last = -1;
  function progress(fraction) {
    if (fraction <= last) return;
    last = fraction;
    onProgress?.(fraction);
  }
  progress(0);
  let format = 'h264';
  let body;
  try {
    if (globalThis.VideoEncoder && globalThis.VideoFrame) {
      try {
        body = await render(canvas, options, format, progress);
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof RangeError || error.name === 'SecurityError' || error.cause) throw error;
        console.warn('H.264 编码失败，改用 JPEG 帧。', error);
      }
    }
    if (!body) {
      format = 'mjpeg';
      body = await render(canvas, options, format, progress);
    }
  } finally {
    canvas.width = canvas.height = 0;
  }
  signal?.throwIfAborted();
  progress(0.94);
  const query = new URLSearchParams({ id: songId, start, duration, fps, format, title: title || '' });
  const response = await fetch('./api/export?' + query, { method: 'POST', body, signal });
  const result = await response.json().catch(() => null);
  signal?.throwIfAborted();
  if (!response.ok || !result?.url) {
    throw new Error(result?.error || '本地视频合成失败，请检查服务是否可用。');
  }
  progress(1);
  return result;
}
