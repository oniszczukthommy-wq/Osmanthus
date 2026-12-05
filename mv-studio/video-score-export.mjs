import {CANVAS_VIDEO_LIMITS} from './canvas-video-editor.mjs';
import {getOutputFormat, OUTPUT_RATIOS} from './public/output-format.js';

const error = (message, status = 400) => Object.assign(new Error(message), {status});

function closestOutputRatio(stream) {
  const [w, h] = String(stream.display_aspect_ratio ?? '').split(':').map(Number);
  let aspect = w > 0 && h > 0 ? w / h : stream.width / stream.height;
  const rotation = stream.side_data_list?.find(side => Number.isFinite(side.rotation))?.rotation
    ?? Number(stream.tags?.rotate ?? 0);
  if (Math.abs(rotation) % 180 === 90) aspect = 1 / aspect;
  const distance = ratio => {
    const format = getOutputFormat(ratio);
    return Math.abs(Math.log(format.width / format.height / aspect));
  };
  return OUTPUT_RATIOS.reduce((best, ratio) => distance(ratio) < distance(best) ? ratio : best);
}

export async function exportVideoScore(input, {materials, probe, editor}) {
  if (!input || typeof input.keepOriginal !== 'boolean'
      || !Number.isFinite(input.musicGain) || input.musicGain < 0 || input.musicGain > 1) {
    throw error('请选择是否保留原声，并将配乐音量设置在 0 到 100% 之间');
  }
  const source = materials.asset(input.materialId);
  if (source?.material?.kind !== 'video') throw error('找不到所选视频素材', 404);
  if (materials.get(input.audioMaterialId)?.kind !== 'audio') throw error('找不到所选配乐素材', 404);
  const info = await probe(source.file);
  const stream = info.streams?.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!stream) throw error('素材缺少可导出的画面');
  const duration = Number(stream.duration) > 0 ? Number(stream.duration) : source.material.duration;
  if (duration > CANVAS_VIDEO_LIMITS.duration) throw error('当前可合成不超过 60 秒的视频，较长视频可以单独下载配乐');
  const job = await editor.render({
    request_id: input.requestId,
    project_id: source.material.id,
    clips: [{id: source.material.id, start: 0, end: duration, mute: !input.keepOriginal}],
    audio: {id: input.audioMaterialId, start: 0, gain: input.musicGain},
    ratio: closestOutputRatio(stream),
  });
  if (job.status !== 'ready') throw error(job.error || '本地视频导出未完成', 500);
  return {url: job.generated.url, duration: job.duration};
}
