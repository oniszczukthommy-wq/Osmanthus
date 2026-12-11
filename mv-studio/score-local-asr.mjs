// The canvas tool only sees a private 16 kHz WAV. Its input and output copies
// are temporary, separate from both the original material and canvas projects.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { canvasAsrEngine, CANVAS_AUDIO_LIMITS, createCanvasAudioTools } from './canvas-audio-tools.mjs';
import { createMediaProcessing } from './media-processing.mjs';
import { mediaTools } from './runtime-config.mjs';
import { inspectWav } from './score-asr.mjs';

const fail = (message, status) => Object.assign(new Error(message), { status });

export function createLocalScoreAsr({ ffmpeg, environment, workerRunner }) {
  const variant = environment.MV_ASR_VARIANT || 'base';
  const engine = canvasAsrEngine(variant);
  const empty = () => ({ text: '', segments: [], model: engine });
  const { ffprobe } = mediaTools();
  const { probe } = createMediaProcessing({ ffmpeg, ffprobe, environment });
  function open() {
    const data = fs.mkdtempSync(path.join(tmpdir(), 'guihua-whisper-'));
    const remove = () => fs.rmSync(data, { recursive: true, force: true });
    try {
      const file = path.join(data, 'original.wav');
      const tools = createCanvasAudioTools({
        data,
        ffmpeg,
        probe,
        resolveAsset: (id) => (id === 'original' ? { file } : null),
        python: environment.MV_ASR_PYTHON || undefined,
        modelPath: environment.MV_ASR_MODEL || undefined,
        workerPath: environment.MV_ASR_WORKER || undefined,
        workerRunner,
        variant,
      });
      return { tools, file, remove };
    } catch (error) {
      remove();
      throw error;
    }
  }

  function available() {
    if (!ffmpeg || !fs.existsSync(ffmpeg) || !fs.existsSync(ffprobe)) return false;
    try {
      const { tools, remove } = open();
      try {
        return tools.capabilities().transcribeAvailable;
      } finally {
        remove();
      }
    } catch {
      return false;
    }
  }

  async function transcribe(wav, duration) {
    const { seconds, silent } = inspectWav(wav, duration);
    if (silent) return empty();
    if (seconds < CANVAS_AUDIO_LIMITS.minSeconds)
      throw fail('本机转写需要至少 0.2 秒原声。请手动添加字幕。', 422);
    const { tools, file, remove } = open();
    try {
      fs.writeFileSync(file, wav, { flag: 'wx', mode: 0o600 });
      const job = await tools.transcribe({
        request_id: randomUUID(),
        project_id: randomUUID(),
        asset_id: 'original',
        start: 0,
        end: seconds,
        language: 'auto',
      });
      if (job.status !== 'ready') {
        if (job.error?.includes('未识别到清晰语音')) return empty();
        throw fail(job.error || '本机转写失败，请检查本机 Whisper 环境。', 422);
      }
      const segments = job.segments.map(({ start, end, text }) => ({
        start,
        end: Math.min(end, seconds),
        text,
      }));
      // Never invent timings when a worker emits coincident segment starts.
      for (let i = 0; i < segments.length; i++) {
        if (i + 1 < segments.length) segments[i].end = Math.min(segments[i].end, segments[i + 1].start);
        if (segments[i].end <= segments[i].start) return { text: job.text, segments: [], model: job.engine };
      }
      return { text: job.text, segments, model: job.engine };
    } finally {
      remove();
    }
  }
  return { available, transcribe, engine };
}
