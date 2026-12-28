"""One explicitly approved full-song revision. The source take stays intact."""
import math
import time
import uuid

import soundfile as sf

import happyshrimp
import music_providers as music
import reference_audio
import workflow as w

KINDS = {'lyrics': '改词', 'melody': '旋律', 'arrangement': '编曲'}


def canonical(identifier):
    if not isinstance(identifier, str):
        raise ValueError('请提供有效的修改任务编号')
    valid = uuid.UUID(identifier)
    if identifier not in (str(valid), valid.hex):
        raise ValueError('修改任务编号无效')
    return str(valid)


def _clock(seconds):
    minutes, seconds = divmod(round(seconds * 100), 6000)
    return f'{minutes:02d}:{seconds / 100:05.2f}'


def _params(body):
    if body.get('consent') is not True:
        raise ValueError('请确认有权使用原曲并同意将完整歌曲提交给百炼')
    source = body.get('source_id')
    kind = body.get('kind')
    if not w.valid_id(source) or not isinstance(kind, str) or kind not in KINDS:
        raise ValueError('请选择原曲和修改类型')
    start, end = body.get('start'), body.get('end')
    if (any(type(t) not in (float, int) or not 0 <= t <= 600 or not math.isfinite(t) for t in (start, end))
            or round(start, 2) >= round(end, 2)):
        raise ValueError('请选择有效的时间范围')
    edit = dict(source_id=source, kind=kind, start=start, end=end)
    instruction = body.get('instruction', '')
    if not isinstance(instruction, str) or len(instruction) > 2000:
        raise ValueError('修改要求请控制在 2000 字内')
    if kind == 'lyrics':
        for key in ('original_line', 'replacement_line'):
            line = body.get(key)
            if not isinstance(line, str) or not 1 <= len(line.strip()) <= 500:
                raise ValueError('请填写原词和新词，每段最多 500 字')
            edit[key] = line.strip()
        if edit['original_line'] == edit['replacement_line']:
            raise ValueError('新词和原词相同')
        instruction = instruction.strip() or '保留原有旋律和断句'
    if not instruction.strip():
        raise ValueError('请填写想怎么修改')
    edit['instruction'] = instruction.strip()
    return edit


def _prompt(edit, instrumental):
    kind = edit['kind']
    if kind == 'lyrics':
        action = f"把“{edit['original_line']}”改成“{edit['replacement_line']}”，只唱新句，不保留原句尾字，不加字。保留旋律、音色、和声与伴奏。"
    elif kind == 'melody':
        action = '调整主旋律，保留配器、节奏与音色。'
    else:
        action = '调整编曲与配器，保留主旋律。'
    voice = '保持纯器乐，不加人声。' if instrumental else ('前后两句照旧唱。' if kind == 'lyrics' else '保留原歌词与演唱者的音色。')
    return (f"只修改音频1中 {_clock(edit['start'])} 至 {_clock(edit['end'])} 的片段。"
            f"{action}{edit['instruction']}。{voice}其余部分尽量保持不变，自然衔接，返回完整歌曲。")


def start(workflow, body):
    identifier = canonical(body.get('request_id'))
    edit = _params(body)
    with workflow.lock:
        previous = workflow.jobs.get(identifier)
        if previous:
            if previous.get('music_edit') != edit:
                raise RuntimeError('此次修改编号已用于其他任务')
            return workflow.public(previous)
        if identifier in workflow.recovery_issues or (w.RUNS / identifier).exists():
            raise RuntimeError('已有修改记录，请先核对原任务')
        if workflow.creation_busy():
            raise RuntimeError('请等待当前音乐任务完成后再修改')
        source = workflow.jobs.get(edit['source_id'])
        if not source or not source.get('download_ready') or source.get('origin') == 'video_score':
            raise ValueError('请先选择已下载的歌曲')
        instrumental = bool(source.get('instrumental'))
        if instrumental and edit['kind'] == 'lyrics':
            raise ValueError('纯音乐可以修改旋律或编曲')
        path = w.RUNS / edit['source_id'] / 'complete.mp3'
        if path.is_symlink() or path.parent.is_symlink() or not path.is_file():
            raise ValueError('原曲文件不可用')
        try:
            with reference_audio.DECODE_LOCK:
                info = sf.info(path)
        except (OSError, RuntimeError):
            raise ValueError('原曲无法解码') from None
        reference_audio.bailian_limits(path.stat().st_size, info.samplerate, info.duration)
        if info.format != 'MP3' or edit['end'] > info.duration + .005:
            raise ValueError('请选择原曲内的有效片段')
        music.require({'provider': 'bailian'})
        title = source['title'][:44] + ' · ' + KINDS[edit['kind']] + '版'
        job = dict(id=identifier, project_id=identifier, model=happyshrimp.MODEL, provider='bailian',
                   title=title, origin='music_edit', music_edit=edit, instrumental=instrumental,
                   style=source.get('style', ''), voice=source.get('voice', ''), brief=edit['instruction'],
                   prompt=_prompt(edit, instrumental), selected_for_preparation=False, created_at=time.time(),
                   stage='generating', status='pending', submission_started=False, download_ready=False,
                   events=[], buffering_events=0)
        w.STREAM.persist(job)
        workflow.jobs[identifier] = job
        try:
            workflow.launch(job)
        except RuntimeError:
            workflow.running.discard(identifier)
            workflow.stage(job, 'error', error='修改未能启动，可恢复原任务')
        return workflow.public(job)
