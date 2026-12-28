"""Create one instrumental take from the confirmed video scoring brief."""
import happyshrimp
import music_providers as music
import time

import workflow as w


def start_video_score_music(workflow, body):
    if not isinstance(body, dict):
        raise ValueError('视频配乐请求格式无效')
    identifier = body.get('request_id')
    if not isinstance(identifier, str) or not w.valid_id(identifier):
        raise ValueError('缺少有效的配乐请求标识')
    prompt = body.get('prompt')
    if not isinstance(prompt, str) or not 3 <= len(prompt.strip()) <= 3000:
        raise ValueError('配乐描述需填写 3 至 3000 字')
    prompt = prompt.strip()
    with workflow.lock:
        previous = workflow.jobs.get(identifier)
        if previous:
            if (previous.get('origin') != 'video_score' or previous.get('prompt') != prompt
                    or ('provider' in body and body['provider'] != previous.get('provider', 'yinchao'))):
                raise RuntimeError('这条请求已用于其他创作内容')
            return workflow.public(previous)
        if identifier in workflow.recovery_issues or (w.RUNS / identifier).exists():
            raise RuntimeError('已有配乐请求记录，需要先核对原任务')
        if workflow.creation_busy():
            raise RuntimeError('已有音乐任务正在处理，请稍后生成配乐')
        provider = body.get('provider', 'bailian' if happyshrimp.configured() else 'yinchao')
        if provider not in ('bailian', 'yinchao'):
            raise ValueError('请选择音乐模型')
        music.require({'provider': provider, 'instrumental': True})
        job = {
            'id': identifier, 'title': '视频配乐', 'provider': provider,
            'model': happyshrimp.MODEL if provider == 'bailian' else 'v4.5',
            'origin': 'video_score', 'instrumental': True, 'prompt': prompt,
            'stage': 'generating', 'status': 'pending', 'created_at': time.time(),
            'submission_started': False, 'download_ready': False,
            'buffering_events': 0, 'events': [],
        }
        w.STREAM.persist(job)
        workflow.jobs[identifier] = job
        try:
            workflow.launch(job)
        except RuntimeError:
            workflow.running.discard(identifier)
            workflow.stage(job, 'error', error='配乐任务未能启动，请稍后恢复')
        return workflow.public(job)
