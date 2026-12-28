"""Read-only, durable lyric timing from the actual lead vocal, never mixer gain."""
from studio_paths import CODE
from json_compat import read_json_text
from runtime_support import check_process, file_lock as fcntl, media_binary
from pathlib import Path
import argparse, hashlib, json, os, shutil, subprocess, threading, time, uuid
from project import ROOT, save_json
from scores import source_context, valid_id, BASE, PYTHON, step_timeout
from vocal_sources import lead_vocal_source

JOBS=ROOT/'lyric-jobs'
ENGINE='tifa-lyric-lines-1'

def reviewed_alignment(context):
    candidates=[]
    for file in (ROOT/'score-jobs').glob('*/state.json'):
        saved=json.loads(file.read_text())
        if saved.get('stage')!='ready' or any(saved.get(k)!=context[k] for k in ('project_id','source_sha256','vocal_sha256','lyrics_sha256','basis')):continue
        score=file.parent/'score.json'
        if not score.exists() or hashlib.sha256(score.read_bytes()).hexdigest()!=saved.get('files',{}).get('score.json'):continue
        if not json.loads(score.read_text()).get('alignment_refinements'):continue
        candidates.append(saved)
    return max(candidates,key=lambda s:s['created_at']) if candidates else None

def context_for(directory):
    context, lyrics=source_context(directory)
    context.pop('corrections_sha256',None)
    context['engine']=ENGINE
    reviewed=reviewed_alignment(context)
    if reviewed:
        context.update(timing_review_score_job_id=reviewed['id'],timing_review_score_sha256=reviewed['files']['score.json'])
    return context,lyrics

def lyric_lines(lyrics):
    return [line.strip() for line in lyrics.splitlines() if line.strip() and not line.strip().startswith('[')]

def timed_lines(lyrics, characters, duration):
    lines=lyric_lines(lyrics)
    flat=''.join(ch for line in lines for ch in line if ch.isalnum())
    if ''.join(c['char'] for c in characters)!=flat:
        raise ValueError('对齐文字与歌词不一致，保留文本并停止同步，避免错行')
    result=[];offset=0;previous=0.
    for index,line in enumerate(lines):
        count=sum(ch.isalnum() for ch in line)
        if not count:continue
        group=characters[offset:offset+count];offset+=count
        words=[]
        for c in group:
            start,end=float(c['start']),float(c['end'])
            if not (0<=start<end<=duration+.05) or start<previous-.02:
                raise ValueError('歌词时间缺失或不连续，保留文本并停止同步')
            # Keep legacy line tolerances, but never stretch, split or clip a word.
            if (previous<=start and end<=duration and len(c['char'])==1
                    and all(type(c[key]) in (int,float) for key in ('start','end'))):
                words.append({'text':c['char'],'start':start,'end':end})
            previous=end
        intervals=[]
        for char in group:
            if intervals and char['start']-intervals[-1][1]<=.35:intervals[-1][1]=char['end']
            else:intervals.append([char['start'],char['end']])
        entry={'index':index,'text':line,'start':group[0]['start'],'end':group[-1]['end'],'intervals':intervals}
        if len(words)==count:entry['words']=words
        result.append(entry)
    if not result:raise ValueError('没有可同步的歌词')
    return result

def characters_from_grid(path):
    import textgrid
    grid=textgrid.TextGrid.fromFile(str(path))
    tier=next(t for t in grid if t.name=='texts')
    return [{'char':ch,'start':item.minTime,'end':item.maxTime}
            for item in tier if item.mark for ch in item.mark if ch.isalnum()]

def generated_context(job,audio):
    if not valid_id(job.get('id')) or job.get('instrumental'):raise ValueError('纯音乐无需加载演唱歌词')
    lyrics=job.get('lyrics','')
    if not isinstance(lyrics,str) or not lyric_lines(lyrics) or not audio.is_file():raise ValueError('完整歌曲与歌词尚未准备好')
    return {'project_id':job['id'],'source_sha256':hashlib.sha256(audio.read_bytes()).hexdigest(),
            'vocal_sha256':None,'lyrics_sha256':hashlib.sha256(lyrics.encode()).hexdigest(),
            'basis':'generated_song_mix','engine':ENGINE},lyrics

class Lyrics:
    def __init__(self):
        JOBS.mkdir(exist_ok=True);self.lock=threading.Lock();self.children=[]

    def read(self,identifier):
        if not valid_id(identifier):raise ValueError('歌词任务标识无效')
        file=JOBS/identifier/'state.json'
        if not file.exists():raise ValueError('找不到歌词任务')
        return json.loads(file.read_text())

    def public(self,state):
        self.children=[p for p in self.children if p.poll() is None]
        stage=state['stage']
        if stage in ('queued','aligning'):
            try:
                if state.get('pid'):check_process(state['pid'])
                elif time.time()-state['created_at']>15:stage='interrupted'
            except ProcessLookupError:stage='interrupted'
        result={k:state[k] for k in ('id','project_id','lyrics','basis','vocal_sha256','lyrics_sha256')}
        result.update(stage=stage,engine=ENGINE,accuracy_accepted=False)
        if stage=='ready':
            file=JOBS/state['id']/'timing.json'
            if not file.exists() or hashlib.sha256(file.read_bytes()).hexdigest()!=state['timing_sha256']:
                result.update(stage='error',error='歌词时间文件校验失败，可重新对齐')
            else:result.update(json.loads(file.read_text()))
        if stage in ('error','interrupted'):result['error']=state.get('error','歌词同步已中断，可重试；歌词文本可继续查看')
        return result

    def latest(self,directory):
        context,lyrics=context_for(directory)
        values=[json.loads(p.read_text()) for p in JOBS.glob('*/state.json')]
        values=[s for s in values if all(s.get(k)==v for k,v in context.items())]
        return {'job':self.public(max(values,key=lambda s:s['created_at'])) if values else None,'lyrics':lyrics,**context}

    def latest_generated(self,job,audio):
        context,lyrics=generated_context(job,audio)
        values=[json.loads(p.read_text()) for p in JOBS.glob('*/state.json')]
        values=[state for state in values if all(state.get(k)==v for k,v in context.items())]
        return {'job':self.public(max(values,key=lambda state:state['created_at'])) if values else None,'lyrics':lyrics,**context}

    def start_generated(self,job,audio):
        with self.lock:
            current=self.latest_generated(job,audio)
            if current['job'] and current['job']['stage'] not in ('error','interrupted'):return current['job']
            context,lyrics=generated_context(job,audio);identifier=str(uuid.uuid4())
            state={**context,'lyrics':lyrics,'id':identifier,'audio_file':str(audio.resolve()),'stage':'queued','created_at':time.time()}
            folder=JOBS/identifier;folder.mkdir();save_json(folder/'state.json',state)
            with (folder/'worker.log').open('a') as log:
                try:self.children.append(subprocess.Popen([str(PYTHON),'-X','utf8',str(CODE/'lyrics.py'),'--run-job',identifier],stdout=log,stderr=log,start_new_session=True,env={**os.environ,'PYTHONUTF8':'1','PYTHONIOENCODING':'utf-8','OMP_NUM_THREADS':'1','OPENBLAS_NUM_THREADS':'1','VECLIB_MAXIMUM_THREADS':'1'}))
                except OSError:state.update(stage='error',error='无法启动歌词同步任务');save_json(folder/'state.json',state)
            return self.public(state)

    def start(self,directory):
        with self.lock:
            current=self.latest(directory)
            if current['job'] and current['job']['stage'] not in ('error','interrupted'):return current['job']
            context,lyrics=context_for(directory);identifier=str(uuid.uuid4())
            state={**context,'lyrics':lyrics,'id':identifier,'data_dir':str(directory.resolve()),'stage':'queued','created_at':time.time()}
            folder=JOBS/identifier;folder.mkdir();save_json(folder/'state.json',state)
            with (folder/'worker.log').open('a') as log:
                try:
                    child=subprocess.Popen([str(PYTHON),'-X','utf8',str(CODE/'lyrics.py'),'--run-job',identifier],stdout=log,stderr=log,start_new_session=True,
                        env={**os.environ,'PYTHONUTF8':'1','PYTHONIOENCODING':'utf-8','OMP_NUM_THREADS':'1','OPENBLAS_NUM_THREADS':'1','VECLIB_MAXIMUM_THREADS':'1'})
                    self.children.append(child)
                except OSError:
                    state.update(stage='error',error='无法启动本地歌词同步任务');save_json(folder/'state.json',state)
            return self.public(state)

def work(identifier):
    manager=Lyrics();state=manager.read(identifier);folder=JOBS/identifier
    if state.get('basis')=='generated_song_mix':return work_generated(state)
    directory=Path(state['data_dir'])
    def stage(name,**values):
        state.update(stage=name,**values);save_json(folder/'state.json',state)
    stage('queued',pid=os.getpid())
    try:
        # Share the score pipeline lock so local inference does not compete for memory.
        (ROOT/'score-jobs').mkdir(exist_ok=True)
        with (ROOT/'score-jobs/.engine.lock').open('a') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            context,lyrics=context_for(directory)
            if any(state[k]!=v for k,v in context.items()):raise ValueError('人声或歌词已改变，请重新对齐')
            audio=directory/lead_vocal_source(directory)['file']
            if hashlib.sha256(audio.read_bytes()).hexdigest()!=state['vocal_sha256']:raise ValueError('人声音频校验失败')
            meta=json.loads(read_json_text(directory/'preparation.json'))
            characters=None;reused=False
            score_files=([ROOT/'score-jobs'/state['timing_review_score_job_id']/'score.json'] if state.get('timing_review_score_job_id') else (ROOT/'score-jobs').glob('*/score.json'))
            for file in score_files:
                manifest=file.parent/'state.json'
                if not manifest.exists():continue
                saved=json.loads(manifest.read_text())
                if saved.get('stage')!='ready' or saved.get('files',{}).get('score.json')!=hashlib.sha256(file.read_bytes()).hexdigest():continue
                score=json.loads(file.read_text())
                if state.get('timing_review_score_sha256') and hashlib.sha256(file.read_bytes()).hexdigest()!=state['timing_review_score_sha256']:raise ValueError('乐句复核的时间轴已改变，未复用')
                if all(score.get(k)==state[k] for k in ('project_id','source_sha256','vocal_sha256','lyrics_sha256','basis')) and score.get('lyrics_characters'):
                    characters=score['lyrics_characters'];reused=True;break
            if characters is None:
                stage('aligning');inputs=folder/'input';inputs.mkdir(exist_ok=True)
                target=inputs/'vocal.wav';shutil.copyfile(audio,target)
                (inputs/'vocal.txt').write_text('\n'.join(lyric_lines(lyrics)))
                with (folder/'alignment.log').open('a') as log:
                    result=subprocess.run([str(PYTHON),str(BASE/'run_tifa.py'),str(target),'--output-dir',str(folder/'alignment'),'--threads','1'],stdout=log,stderr=log,timeout=step_timeout('run_tifa.py',meta['duration_seconds']))
                if result.returncode:raise ValueError('本地人声对齐未完成，歌词文本仍可查看，可重试同步')
                characters=characters_from_grid(folder/'alignment/vocal.TextGrid')
            lines=timed_lines(lyrics,characters,meta['duration_seconds'])
            final,_=context_for(directory)
            if final!=context:raise ValueError('人声或歌词已改变，未应用旧的时间轴')
            timing={'lines':lines,'duration':meta['duration_seconds'],'method':'actual_vocal_forced_alignment','reused_score_alignment':reused}
            if state.get('timing_review_score_job_id'):timing.update(timing_review_score_job_id=state['timing_review_score_job_id'],timing_review_score_sha256=state['timing_review_score_sha256'],method='phrase_reviewed_actual_vocal_forced_alignment')
            save_json(folder/'timing.json',timing)
            stage('ready',timing_sha256=hashlib.sha256((folder/'timing.json').read_bytes()).hexdigest(),finished_at=time.time())
    except Exception as exc:stage('error',error=str(exc)[:200],finished_at=time.time())

def work_generated(state):
    """Align completed candidate audio directly; no stem preparation or invented timing."""
    import soundfile as sf
    folder=JOBS/state['id']
    def stage(name,**values):state.update(stage=name,**values);save_json(folder/'state.json',state)
    stage('queued',pid=os.getpid())
    try:
        (ROOT/'score-jobs').mkdir(exist_ok=True)
        with (ROOT/'score-jobs/.engine.lock').open('a') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            audio=Path(state['audio_file']);job={'id':state['project_id'],'lyrics':state['lyrics']}
            expected,_=generated_context(job,audio)
            if any(state.get(k)!=v for k,v in expected.items()):raise ValueError('歌曲或歌词已改变，请重新同步')
            inputs=folder/'input';inputs.mkdir(exist_ok=True);target=inputs/'vocal.wav'
            ffmpeg=media_binary('ffmpeg')
            result=subprocess.run([str(ffmpeg),'-v','error','-i',str(audio),'-ac','1','-ar','16000','-y',str(target)],capture_output=True,timeout=60)
            if result.returncode:raise ValueError('歌曲音频暂未读取完成，可重试歌词同步')
            info=sf.info(target);duration=info.frames/info.samplerate
            (inputs/'vocal.txt').write_text('\n'.join(lyric_lines(state['lyrics'])))
            stage('aligning')
            with (folder/'alignment.log').open('a') as log:
                result=subprocess.run([str(PYTHON),str(BASE/'run_tifa.py'),str(target),'--output-dir',str(folder/'alignment'),'--threads','1'],stdout=log,stderr=log,timeout=step_timeout('run_tifa.py',duration))
            if result.returncode:raise ValueError('歌曲歌词同步未完成，可重试；试听不受影响')
            lines=timed_lines(state['lyrics'],characters_from_grid(folder/'alignment/vocal.TextGrid'),duration)
            final,_=generated_context(job,audio)
            if expected!=final:raise ValueError('歌曲已改变，未使用旧的歌词时间')
            save_json(folder/'timing.json',{'lines':lines,'duration':duration,'method':'actual_song_mix_forced_alignment','reused_score_alignment':False})
            stage('ready',timing_sha256=hashlib.sha256((folder/'timing.json').read_bytes()).hexdigest(),finished_at=time.time())
    except Exception as exc:stage('error',error=str(exc)[:200],finished_at=time.time())

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--run-job',required=True);work(parser.parse_args().run_job)
