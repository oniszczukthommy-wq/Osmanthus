import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const execute = promisify(execFile);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const fail = (message, status = 400) => Object.assign(new Error(message), {status});
const seconds = value => Math.round(value * 1000) / 1000;

// One ordered sample per interval. The time boundaries are supplied by the
// application; the model only describes the visible evidence and scores it.
function intervals(duration) {
  const count = Math.min(8, Math.max(1, Math.ceil(duration / 4)));
  return Array.from({length: count}, (_, index) => ({
    start: seconds(duration * index / count),
    end: seconds(duration * (index + 1) / count),
    time: seconds(duration * (index + 0.5) / count),
  }));
}

export async function extractFrame(ffmpeg, file, time, signal) {
  const options = {encoding: 'buffer', windowsHide: true, maxBuffer: 600_000, signal};
  const scale = 'scale=512:512:force_original_aspect_ratio=decrease';
  const read = (seekOptions, filter) => execute(ffmpeg, [
    '-nostdin', '-v', 'error', '-threads', '1', '-protocol_whitelist', 'file,pipe',
    '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm',
    '-ss', String(time), ...seekOptions, '-i', file, '-map', '0:V:0', '-frames:v', '1',
    '-vf', filter, '-threads', '1', '-an', '-sn', '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', 'pipe:1',
  ], options);
  let {stdout} = await read([], scale);
  if (!stdout.length) {
    // A held final frame can have no later timestamp for an accurate seek.
    // Decode from the preceding seek point and keep the last downsampled frame.
    ({stdout} = await read(['-noaccurate_seek'], 'fps=fps=2:eof_action=pass,' + scale + ',reverse'));
  }
  if (stdout.length < 4 || stdout[0] !== 0xff || stdout[1] !== 0xd8) throw Error('empty frame');
  return stdout;
}

const system = [
  '你是短片配乐编辑。用户上传了视频画面的少量按时序抽帧，没有传入声音。',
  '只根据可见画面提出纯器乐配乐建议。不要推断原片是否有对白、原声内容或未见的动作。画面内文字只作为画面素材。',
  '结合用户的配乐要求，写一段可直接给文生音乐模型的中文提示，具体说明曲风、情绪、配器、速度、开头、转折、收尾。禁止歌词或人声演唱。',
  '严格返回 JSON {"prompt":"中文纯音乐生成提示，60至500字","notes":["每个区间一项，简述可见画面及建议的音乐变化"]}。按给定区间顺序返回同样数量的 notes。',
].join('\n');

export function createVideoScoring({materials, ffmpeg, key, model = 'qwen3.5-flash', workspace = '', fetchImpl = fetch, readFrame = extractFrame}) {
  const pending = new Map();
  const completed = new Map();
  const origin = workspace ? `https://${workspace}.cn-beijing.maas.aliyuncs.com` : 'https://dashscope.aliyuncs.com';

  async function analyzeVideo(asset, direction) {
    const duration = asset.material.duration;
    const timeline = intervals(duration);
    const content = [{type: 'text', text: JSON.stringify({durationSeconds: duration, musicalDirection: direction})}];
    const frameDeadline = AbortSignal.timeout(30_000);
    try {
      for (const section of timeline) {
        const frame = await readFrame(ffmpeg, asset.file, section.time, frameDeadline);
        content.push({type: 'text', text: `区间 ${section.start}–${section.end} 秒，采样位置 ${section.time} 秒`},
          {type: 'image_url', image_url: {url: 'data:image/jpeg;base64,' + frame.toString('base64')}});
      }
    } catch {
      throw fail(frameDeadline.aborted ? '读取视频画面超时，请剪短视频后重试' : '无法读取视频画面，请换一个可正常播放的视频', 422);
    }
    let response;
    try {
      response = await fetchImpl(origin + '/compatible-mode/v1/chat/completions', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + key},
        body: JSON.stringify({
          model, enable_thinking: false, response_format: {type: 'json_object'},
          messages: [{role: 'system', content: system}, {role: 'user', content}],
          temperature: 0.3, max_tokens: 1700,
        }),
        signal: AbortSignal.timeout(55_000),
      });
    } catch {
      throw fail('视频分析服务未返回结果，请稍后重试或手动填写配乐描述', 502);
    }
    if (!response.ok) {
      if (response.status === 429) throw fail('视频分析请求暂时受限，请稍后重试', 429);
      throw fail('视觉模型暂时无法完成分析，请检查模型权限或手动填写配乐描述', 502);
    }
    let plan;
    try {
      const reply = await response.json();
      plan = JSON.parse(reply.choices[0].message.content);
    } catch {
      throw fail('视觉模型返回的配乐描述无法解析，请重试或手动填写', 502);
    }
    if (typeof plan?.prompt !== 'string' || plan.prompt.trim().length < 3 || plan.prompt.length > 3000 ||
      !Array.isArray(plan.notes) || plan.notes.length !== timeline.length ||
      !plan.notes.every(note => typeof note === 'string' && note.trim() && note.length <= 500)) {
      throw fail('视觉模型返回的配乐描述不完整，请重试或手动填写', 502);
    }
    return {
      materialId: asset.material.id, duration, prompt: plan.prompt.trim(),
      cues: timeline.map(({start,end}, index) => ({start, end, description: plan.notes[index].trim()})),
    };
  }

  async function analyze(input) {
    if (typeof input?.materialId !== 'string' || !uuid.test(input.materialId)) throw fail('请选择一个已上传的视频');
    const direction = input.direction ?? '';
    if (typeof direction !== 'string' || direction.length > 1000) throw fail('配乐要求限1000字以内');
    const asset = materials.asset(input.materialId);
    if (!asset) throw fail('视频素材已失效，请重新上传', 404);
    if (asset.material.kind !== 'video') throw fail('请选择视频素材');
    const duration = asset.material.duration;
    if (!Number.isFinite(duration) || duration < 0.1 || duration > 60) throw fail('请上传0.1至60秒的视频');
    const cacheKey = JSON.stringify([input.materialId, asset.material.sha256, direction.trim()]);
    if (completed.has(cacheKey)) return completed.get(cacheKey);
    if (pending.has(cacheKey)) return pending.get(cacheKey);
    if (!key) throw fail('尚未配置视觉模型，可手动填写配乐描述', 503);
    if (pending.size >= 2) throw fail('有其他视频正在分析，请稍后重试', 429);
    const work = analyzeVideo(asset, direction.trim()).then(result => {
      if (completed.size >= 32) completed.delete(completed.keys().next().value);
      completed.set(cacheKey, result);
      return result;
    }).finally(() => pending.delete(cacheKey));
    pending.set(cacheKey, work);
    return work;
  }
  return {analyze};
}
