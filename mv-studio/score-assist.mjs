// Cloud assistance is separate from local scoring. A request never falls back to a different service.
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { createScoreCue } from './score-cue.mjs';
import { createScoreAsr, inspectWav } from './score-asr.mjs';
import { extractFrame } from './video-scoring.mjs';
import { createLocalScoreAsr } from './score-local-asr.mjs';
import { MATERIAL_LIMITS } from './materials.mjs';

const execute = promisify(execFile);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const round = (n) => Math.round(n * 1000) / 1000;
const allowed = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

export function sampleTimes(time, duration) {
  if (!Number.isFinite(time) || time < 0 || time > duration) throw fail('请先定位到一个动作附近');
  // Keep the selected frame when the action is close to a cut. For very short
  // clips, spread the samples across the available material.
  const last = Math.max(0, duration - 0.034);
  const width = Math.min(2, last);
  const left = Math.max(0, Math.min(time - width / 2, last - width));
  const values = [0, 0.25, 0.5, 0.75, 1].map((f) => round(left + width * f));
  values.push(round(Math.max(0, Math.min(time, last))));
  return [...new Set(values)].sort((a, b) => a - b);
}

async function audioTrack(ffmpeg, file, duration) {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'guihua-asr-'));
  const target = path.join(directory, 'input.wav');
  try {
    await execute(
      ffmpeg,
      [
        '-nostdin',
        '-v',
        'error',
        '-threads',
        '1',
        '-protocol_whitelist',
        'file',
        '-format_whitelist',
        'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm',
        '-i',
        file,
        '-map',
        '0:a:0',
        '-vn',
        '-sn',
        '-dn',
        '-af',
        'aresample=16000:async=1:first_pts=0',
        '-ar',
        '16000',
        '-ac',
        '1',
        '-t',
        String(duration),
        '-map_metadata',
        '-1',
        '-c:a',
        'pcm_s16le',
        target,
      ],
      { timeout: 25000, maxBuffer: 128000, windowsHide: true }
    );
    const bytes = fs.readFileSync(target);
    if (bytes.length < 64 || bytes.length > 2000000) throw Error();
    return bytes;
  } catch {
    throw fail('没有可转写的原声，请检查视频是否包含音轨。', 422);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

export function createScoreAssist({
  data,
  materials,
  ffmpeg,
  usage,
  environment = process.env,
  fetchImpl = fetch,
  readFrame = extractFrame,
  extractAudio = audioTrack,
  localWorkerRunner,
}) {
  const enabled = environment.MV_DISABLE_MODELS !== '1' && environment.MV_SCORE_ASSIST === '1';
  const arkKey = enabled ? environment.MV_SCORE_ARK_KEY || '' : '';
  const aliKey = enabled ? environment.MV_SCORE_BAILIAN_KEY || '' : '';
  const workspace = environment.MV_SCORE_WORKSPACE || '';
  const root = path.join(data, 'score-assist');
  const pending = new Map();
  const cue = createScoreCue({ arkKey, aliKey, workspace, fetchImpl });
  const asr = createScoreAsr({ key: aliKey, workspace, fetchImpl });
  const localAsr = createLocalScoreAsr({ ffmpeg, environment, workerRunner: localWorkerRunner });
  const localPending = new Map();
  const cloud = { ark: !!arkKey, ali: !!aliKey, asr: !!aliKey };
  function capabilities() {
    return { ...cloud, localAsr: localAsr.available() };
  }
  async function submit(input, cacheOnly = false) {
    const { task, materialId, provider } = input || {};
    const local = task === 'asr' && provider === 'local';
    if (!local && !cacheOnly && input?.approved !== true) throw fail('请确认本次上传和按量计费。', 403);
    if (!local) {
      if (
        !['cue', 'asr'].includes(task) ||
        !['ark', 'ali'].includes(provider) ||
        (task === 'asr' && provider !== 'ali')
      )
        throw fail('请检查云端任务与模型选择。');
      if (!cacheOnly && !cloud[provider]) throw fail('该服务未启用，本地编辑仍可使用。', 503);
    }
    if (typeof materialId !== 'string' || !allowed.test(materialId)) throw fail('请先选择本机视频。');
    const asset = materials.asset(materialId);
    if (!asset || asset.material.kind !== 'video') throw fail('找不到原视频，请从本机素材库重新导入。', 404);
    const { duration, sha256 } = asset.material;
    if (!Number.isFinite(duration) || duration < 0.1 || duration > 60)
      throw fail('请选择 0.1 至 60 秒的视频。');
    if (
      local &&
      (!Number.isSafeInteger(asset.material.bytes) ||
        asset.material.bytes < 1 ||
        asset.material.bytes > MATERIAL_LIMITS.video)
    )
      throw fail('请选择素材库中不超过 80 MB 的视频。', 413);
    const times = task === 'cue' ? sampleTimes(input.time, duration) : [];
    const key = digest([local ? localAsr.engine : 'v1', materialId, sha256, task, provider, times]);
    const inFlight = local ? localPending : pending;
    if (inFlight.has(key)) return inFlight.get(key);
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    if (fs.lstatSync(root).isSymbolicLink()) throw fail('本地缓存目录无效。');
    const ready = path.join(root, key + '.json'),
      ticket = path.join(root, key + '.pending');
    function cached() {
      const st = fs.lstatSync(ready);
      if (!st.isFile() || st.size > 500000) throw fail('本地分析记录不可用。');
      const value = JSON.parse(fs.readFileSync(ready, 'utf8'));
      if (
        local &&
        (value.provider !== provider || value.task !== task || value.result?.model !== localAsr.engine)
      )
        throw fail('本地转写记录与当前模型不匹配。', 409);
      return { ...value, cached: true };
    }
    if (fs.existsSync(ready)) return cached();
    if (cacheOnly) return { cached: false };
    function publish(value) {
      const temp = path.join(root, randomUUID() + '.tmp');
      try {
        fs.writeFileSync(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
        fs.renameSync(temp, ready);
      } finally {
        fs.rmSync(temp, { force: true });
      }
    }
    // Offline inference is independent from billing and cloud concurrency.
    // A failed local job can be retried without an unresolved provider ticket.
    if (local) {
      if (localPending.size) throw fail('本机正在转写另一段视频，请稍后再试。', 429);
      if (!localAsr.available()) throw fail('本机 Whisper 尚未就绪。请检查模型、Python 和音频工具。', 503);
      const work = (async () => {
        const wav = await extractAudio(ffmpeg, asset.file, duration);
        if (fs.existsSync(ready)) return cached();
        const result = await localAsr.transcribe(wav, duration);
        const value = { task, provider, result };
        publish(value);
        return { ...value, cached: false };
      })().finally(() => localPending.delete(key));
      localPending.set(key, work);
      return work;
    }
    const unresolved = () =>
      Object.assign(fail('上次提交状态未确认，请核对平台用量。桂花不会自动重发。', 409), {
        uncertain: true,
        retryBlocked: true,
      });
    if (fs.existsSync(ticket)) throw unresolved();
    if (pending.size >= 2) throw fail('其他分析仍在进行，请稍后再试。', 429);
    usage.check();
    async function run() {
      let frames, wav;
      if (task === 'cue') {
        const signal = AbortSignal.timeout(30000);
        frames = [];
        try {
          for (const time of times)
            frames.push({ time, jpeg: await readFrame(ffmpeg, asset.file, time, signal) });
        } catch {
          throw fail('无法读取选中的画面，未提交模型。', 422);
        }
      } else {
        wav = await extractAudio(ffmpeg, asset.file, duration);
        if (inspectWav(wav, duration).silent)
          return { task, provider, result: await asr.transcribe(wav, duration), cached: false };
      }
      if (fs.existsSync(ready)) return cached();
      try {
        fs.writeFileSync(ticket, 'pending', { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if (error.code === 'EEXIST') throw unresolved();
        throw fail('无法记录本次请求，未调用模型。', 503);
      }
      if (fs.existsSync(ready)) {
        fs.rmSync(ticket, { force: true });
        return cached();
      }
      let started = false;
      try {
        return await usage.run(async () => {
          started = true;
          let result;
          try {
            result =
              task === 'cue'
                ? await cue.analyze({ provider, frames, duration })
                : await asr.transcribe(wav, duration);
          } catch (error) {
            if (error.uncertain || error.retryBlocked || error.status === 504 || !error.status)
              throw unresolved();
            fs.rmSync(ticket, { force: true });
            throw error;
          }
          const value = { task, provider, result };
          try {
            publish(value);
            fs.rmSync(ticket, { force: true });
          } catch {
            throw unresolved();
          }
          return { ...value, cached: false };
        });
      } catch (error) {
        if (!started) fs.rmSync(ticket, { force: true });
        throw error;
      }
    }
    const work = run().finally(() => pending.delete(key));
    pending.set(key, work);
    return work;
  }
  return { capabilities, submit };
}
