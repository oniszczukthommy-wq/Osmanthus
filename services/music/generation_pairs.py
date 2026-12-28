"""Two independent song candidates sharing lyrics, explicit selection before stems."""
from __future__ import annotations
import copy, hashlib, json, os, re, threading, time, uuid
from pathlib import Path
import workflow as w
import music_providers as music
import happyshrimp

BATCHES=w.ROOT/'workflow'/'batches'
POLICY='dual-song-minimal-style-v1'
SCHEDULE='first-complete-then-second-v1'

def request_fields(body):
    identifier=body.get('request_id')
    if not w.valid_id(identifier):raise ValueError('缺少有效 request_id')
    brief=str(body.get('brief','')).strip()
    style=str(body.get('style','中文流行')).strip()
    voice=str(body.get('voice',w.DEFAULT_VOICE)).strip()
    if not 3<=len(brief)<=2000:raise ValueError('创作要求需3至2000字')
    if not 1<=len(style)<=1000:raise ValueError('风格需1至1000字')
    instrumental=body.get('instrumental',False)
    if not isinstance(instrumental,bool):raise ValueError('纯音乐选项需为布尔值')
    if not instrumental and not 1<=len(voice)<=240:raise ValueError('人声描述需1至240字')
    fields={'request_id':identifier,'brief':brief,'style':style,'voice':voice}
    music.validate(body,fields,instrumental)
    if instrumental:
        if body.get('lyrics'):raise ValueError('纯音乐不接受歌词，请关闭纯音乐后使用自填歌词')
        fields.update(instrumental=True,voice='',lyrics='')
    if 'lyrics' in body and not instrumental:
        lyrics=body['lyrics']
        if not isinstance(lyrics,str) or not 1<=len(lyrics.strip())<=5000:raise ValueError('自填歌词需1至5000字')
        fields['lyrics']=lyrics.strip()
        if not music.is_bailian(fields) and 'reference' in fields and len(fields['lyrics'])>3000:
            raise ValueError('参考曲模式下歌词最多 3000 字，请精简后再试')
    if 'title' in body:
        title=body['title']
        if not isinstance(title,str) or not 1<=len(title.strip())<=120:raise ValueError('歌名需1至120字')
        if music.is_bailian(fields) and len(title.strip())>50:raise ValueError('百炼歌名不超过 50 字')
        fields['title']=title.strip()
    return fields

def digest(value):
    return hashlib.sha256(json.dumps(value,sort_keys=True,ensure_ascii=False).encode()).hexdigest()

def style_traits(brief,style):
    """Small reviewed descriptors, not an artist clone or a prescribed section map."""
    # An explicit exclusion/only constraint takes priority over our optional roster.
    restricted=re.search(r'不要|不用|不需要|禁止|禁用|避免|去掉|不加|不能|只用|只要|仅用|仅限|只有|只保留|without|\bno\b|\bonly\b',brief+' '+style,re.I)
    if restricted:
        return '严格保留用户指定的配器、节奏与限制；在允许范围内增强乐器之间的呼应，保持人声清楚。','constraint-preserving'
    key=style.lower()
    if any(x in key for x in ('r&b','rnb','neo-soul')):
        return '电钢琴与清音吉他为主要伴奏；鼓和贝斯用松弛的切分律动；伴奏适度留白，让人声清晰。','mc-style-citypop-rnb'
    if any(x in key for x in ('民谣','folk')):
        return '木吉他指弹与轻扫弦形成层次，轻鼓辅助自然律动；伴奏为叙述性人声留出空间。','reviewed-acoustic-folk'
    if any(x in key for x in ('摇滚','rock')):
        return '吉他短动机与贝斯鼓组相互呼应；保持乐队律动的推动力，人声与乐器主次清楚。','mc-style-rock-band'
    if any(x in key for x in ('爵士','jazz')):
        return '伴奏用简洁的爵士和声色彩与切分应答；避免所有乐器同时填满，突出主唱乐句。','mc-style-jazz'
    return '用简短可记忆的器乐动机呼应人声；配器有疏密变化，突出歌词与主旋律。','mc-arrangement-arch'

def prompts(batch):
    if music.is_bailian(batch):return music.prompts(batch)
    if batch.get('instrumental'):
        base=f"纯器乐音乐，不含人声、演唱、说唱或哼唱。用户创作要求：{batch['brief']}\n用户指定风格：{batch['style']}。目标150至210秒，旋律有发展，配器层次清楚，自然收尾。"
        enhanced=base+'\n编曲建议：围绕简短器乐主题组织段落，旋律与伴奏交替呼应，节奏和配器有疏密变化；保留用户所有配器限制。'
        if len(enhanced)>3000:raise ValueError('生成提示词超过接口长度限制')
        return {'A':{'prompt':base,'strategy':'baseline','skill_source':None},'B':{'prompt':enhanced,'strategy':'minimal_traits','skill_source':'mc-arrangement-arch'}}
    arrangement=f"用户创作要求：{batch['brief']}\n用户指定风格：{batch['style']}。完整演唱提供的歌词，目标150至210秒，自然收尾。"
    if len(arrangement)>3000:raise ValueError('创作描述与风格合计过长，生成提示词不能超过3000字符')
    base=w.compile_generation_prompt(arrangement,batch['voice'])
    traits,source=style_traits(batch['brief'],batch['style'])
    enhanced=base+'\n不改变上述用户要求，在不冲突时采用以下编曲建议：'+traits
    if 'reference' in batch and len(enhanced)>1000:
        raise ValueError('参考曲模式的完整提示词最多 1000 字，请精简创作描述、风格或人声要求')
    if len(enhanced)>3000:raise ValueError('生成提示词超过接口长度限制')
    return {'A':{'prompt':base,'strategy':'baseline','skill_source':None},
            'B':{'prompt':enhanced,'strategy':'minimal_traits','skill_source':source}}

def definitely_failed(job):
    return any(e.get('type')=='provider_status' and e.get('status') in ('fail','cancelled') for e in job.get('events',[]))

def second_waits_for_first_result(first, second):
    """Never launch a new B while A may have been accepted without a task ID.

    An already submitted B remains eligible for recovery; a confirmed A result
    or explicit provider failure keeps the existing scheduling behavior.
    """
    first_completed=first.get('download_ready') or (first.get('status')=='done' and first.get('audio_url'))
    first_unknown=first.get('submission_started') and not first.get('task_id') and not first_completed and not definitely_failed(first)
    second_started=(second.get('submission_started') or second.get('task_id') or second.get('download_ready')
                    or (second.get('status')=='done' and second.get('audio_url')))
    return bool(first_unknown and not second_started)

def candidate_needs_restart_resume(job, selected):
    """A restart never silently continues nonterminal provider or audio work."""
    stage=job.get('stage')
    if stage in ('ready','error'):return False
    if job.get('download_ready') and not selected:return False
    return stage!='awaiting_selection' or bool(selected)

class GenerationPairs:
    def __init__(self,workflow,directory=None):
        self.workflow=workflow;self.lock=workflow.lock
        self.directory=Path(directory) if directory else BATCHES
        self.directory.mkdir(parents=True,exist_ok=True)
        self.batches={};self.drafting=set();self.waiting=set();self.stopping=threading.Event()
        for file in self.directory.glob('*/state.json'):
            try:
                batch=json.loads(file.read_text())
                if w.valid_id(batch['id']):self.batches[batch['id']]=batch
            except (ValueError,KeyError):continue

    def save(self,batch):
        folder=self.directory/batch['id'];folder.mkdir(exist_ok=True)
        w.save_json(folder/'state.json',batch)

    def read(self,identifier):
        batch=self.batches.get(identifier)
        if not batch:raise ValueError('找不到该双方案批次')
        return batch

    def candidate(self,batch,identifier):
        if identifier not in batch.get('candidate_ids',{}).values():raise ValueError('候选不属于该批次的当前方案')
        job=self.workflow.jobs.get(identifier)
        if not job or job.get('batch_id')!=batch['id']:raise ValueError('候选与批次身份不一致')
        return job

    def public(self,batch):
        with self.lock:
            result={k:copy.deepcopy(batch.get(k)) for k in ('id','title','brief','style','voice','lyrics','instrumental','created_at','policy','error','provider','model','duration_seconds','selected_candidate_id','creation_request_id','creation_mode')}
            first=self.workflow.jobs.get(batch.get('candidate_ids',{}).get('A'),{})
            second=self.workflow.jobs.get(batch.get('candidate_ids',{}).get('B'),{})
            second_blocked=bool(first and second and first.get('stage')=='error' and second_waits_for_first_result(first,second))
            restart_paused=bool(batch.get('restart_paused'))
            if second_blocked:
                result['error']='方案 A 的提交结果尚未确认，方案 B 已暂停；请先核对原任务，避免重复扣费。'
            elif restart_paused:
                result['error']='服务重启后任务已暂停；请检查原任务，再选择恢复。'
            candidates=[]
            for slot,identifier in batch.get('candidate_ids',{}).items():
                job=self.workflow.jobs.get(identifier)
                if identifier in batch.get('recovery_errors',{}):
                    candidates.append({'id':identifier,'label':'方案 '+slot,'title':batch['title'],'stage':'error',
                        'status':'error','recovery_blocked':True,'error':batch['recovery_errors'][identifier],
                        'can_select':False,'can_resume':False,'can_retry_generation':False,'download_ready':False,
                        'project_ready':False,'media':{'stream':None,'complete':None,'preview_complete':None}})
                    continue
                if not job:continue
                value=self.workflow.public(job)
                # Strategy stays in server-side records; client sees neutral alternatives.
                for key in ('prompt','origin'):value.pop(key,None)
                value.update(label='方案 '+slot,can_select=bool(job.get('download_ready')),
                    can_resume=(job.get('stage')=='error' and bool(job.get('task_id')) and not definitely_failed(job)),
                    can_retry_generation=definitely_failed(job),
                    media={'stream':f'/api/generation/media/{identifier}/stream' if job.get('pipe_url') else None,
                           'complete':f'/api/generation/media/{identifier}/complete' if job.get('download_ready') else None,
                           'preview_complete':f'/api/generation/media/{identifier}/preview-complete' if job.get('status')=='done' and job.get('audio_url') else None})
                if second_blocked and slot=='B':
                    value.update(stage='paused',status='paused',error='等待核对方案 A 的提交结果',can_resume=False,can_retry_generation=False)
                elif restart_paused and candidate_needs_restart_resume(job,identifier==batch.get('selected_candidate_id')):
                    value.update(stage='paused',status='paused',error='服务重启后已暂停，请检查后恢复',can_resume=False,can_retry_generation=False)
                candidates.append(value)
            result['candidates']=candidates
            selected=self.workflow.jobs.get(batch.get('selected_candidate_id'))
            if restart_paused and selected and candidate_needs_restart_resume(selected,True):result['stage']='paused'
            elif selected:
                result['stage']='ready' if selected.get('stage')=='ready' else 'preparation_error' if selected.get('stage')=='error' else 'preparing'
            elif second_blocked:result['stage']='error'
            elif candidates:
                available=any(c['can_select'] for c in candidates)
                settled=all(c['stage'] in ('awaiting_selection','error') for c in candidates)
                result['stage']='awaiting_selection' if settled and available else 'error' if settled else 'partially_available' if available else 'generating'
            else:result['stage']=batch['stage']
            result['project_id']=selected['id'] if selected and selected.get('stage')=='ready' else None
            result['generation_in_progress']=any(c['stage'] not in ('awaiting_selection','error','ready','paused') and not c.get('download_ready') for c in candidates)
            result['can_resume_batch']=bool((not candidates or (restart_paused and not second_blocked and not batch.get('recovery_errors'))) and batch['id'] not in self.drafting)
            return result

    def list(self):
        with self.lock:return [self.public(b) for b in sorted(self.batches.values(),key=lambda b:b['created_at'],reverse=True)]

    def start(self,body):
        fields=request_fields(body);identifier=fields['request_id']
        with self.lock:
            if identifier in self.batches:
                batch=self.batches[identifier]
                if batch['request_fingerprint']!=digest(fields):raise RuntimeError('同一 request_id 不能用于不同创作要求')
                return self.public(batch)
            if identifier in self.workflow.jobs:raise RuntimeError('request_id 已用于其他任务')
            if self.workflow.creation_busy() or self.drafting:raise RuntimeError('已有生成或分轨任务，请等待完成')
            music.require(fields)
            music.check_files(w.STREAM.ROOT,fields)
            batch={**fields,'id':identifier,'request_fingerprint':digest(fields),'created_at':time.time(),
                'title':fields.get('title','器乐小景' if fields.get('instrumental') else '新歌曲'),'stage':'generating' if fields.get('instrumental') or music.is_bailian(fields) else 'lyrics','policy':POLICY,'schedule':SCHEDULE,'model':'v4.5','events':[],
                'candidate_ids':{},'attempts':{'A':[],'B':[]},'retry_requests':{},'selected_candidate_id':None,'error':None,
                'requested_title':fields.get('title')}
            if music.is_bailian(fields):
                batch.update(model=happyshrimp.MODEL,policy='dual-song-bailian-v1')
                if not fields.get('title'):
                    named=re.search(r'《([^《》\n]{1,50})》',fields['brief'])
                    batch['title']=named[1].strip() if named and named[1].strip() else re.split(r'[，。！？\n]',fields['brief'])[0][:18] or batch['title']
            elif 'reference' in fields:batch['model']='v3.5'
            # A failed disk write must not leave a cached, non-durable batch that
            # a replay could mistake for an accepted request.
            self.save(batch);self.batches[identifier]=batch;self.launch_draft(batch)
            return self.public(batch)

    def launch_draft(self,batch):
        if batch['id'] in self.drafting:return
        self.drafting.add(batch['id']);self.workflow.running.add(batch['id'])
        try:threading.Thread(target=self.draft,args=(batch,),daemon=True).start()
        except Exception:
            self.drafting.discard(batch['id']);self.workflow.running.discard(batch['id'])
            batch.update(stage='error',error='创作任务未能启动，请重试')
            try:self.save(batch)
            except OSError:pass
            raise

    def ensure_candidates(self,batch,*,create_ids=()):
        # Creation authority is local to this initial/retry transaction. A saved
        # batch is not proof that a missing candidate was never submitted.
        errors={};create_ids=set(create_ids)
        strategies=batch['strategies']
        for slot in ('A','B'):
            identifier=batch['candidate_ids'][slot]
            job=self.workflow.jobs.get(identifier)
            if job and job.get('batch_id')==batch['id'] and job.get('candidate_slot')==slot:continue
            folder=w.RUNS/identifier
            if job or identifier not in create_ids or identifier in self.workflow.recovery_issues or (folder.exists() and any(folder.iterdir())):
                message='候选任务记录缺失或与批次不符，已停止自动生成；请先核对供应商原任务'
                self.workflow.record_recovery_issue(identifier,message);errors[identifier]=message
                continue
            now=time.time()
            job={'id':identifier,'batch_id':batch['id'],'candidate_slot':slot,'selected_for_preparation':False,
                'title':batch['title'],'brief':batch['brief'],'style':batch['style'],'voice':batch['voice'],
                'model':batch['model'],'lyrics':batch.get('lyrics',''),**strategies[slot],
                'provider':batch.get('provider','yinchao'),'requested_duration_seconds':batch.get('duration_seconds'),
                **{k:copy.deepcopy(batch[k]) for k in ('reference','extra_references') if k in batch},
                **({'instrumental':True} if batch.get('instrumental') else {}),
                'voice_control':'text_timbre_prompt','voice_exact_identity':False,'project_id':identifier,
                'created_at':now,'status':'pending','stage':'queued' if slot=='B' and batch.get('schedule')==SCHEDULE and not batch.get('second_released_at') else 'generating','origin':'dual_generation',
                'events':[],'first_stream_seconds':None,'first_play_seconds':None,'done_seconds':None,
                'download_ready':False,'submission_started':False,'buffering_events':0}
            w.STREAM.persist(job);self.workflow.jobs[identifier]=job
        if errors or batch.get('recovery_errors'):
            batch['recovery_errors']=errors
            batch['error']='部分候选记录不完整，已停止恢复以避免重复扣费' if errors else None
            if errors:batch['stage']='error'
            try:self.save(batch)
            except OSError:pass  # In-memory guard remains active on a full disk.
        return not errors

    def draft(self,batch):
        try:
            if not music.is_bailian(batch) and not batch.get('instrumental') and not batch.get('lyrics'):
                self.workflow.lyrics(batch,folder=self.directory/batch['id'],persist_result=False)
                if batch.get('requested_title'):batch['title']=batch['requested_title']
            with self.lock:
                batch.update(strategies=prompts(batch),stage='generating',error=None)
                create_ids=()
                if not batch['candidate_ids']:
                    batch['candidate_ids']={slot:str(uuid.uuid5(uuid.UUID(batch['id']),slot+':0')) for slot in ('A','B')}
                    batch['attempts']={slot:[identifier] for slot,identifier in batch['candidate_ids'].items()}
                    create_ids=tuple(batch['candidate_ids'].values())
                self.save(batch)  # Persist identities before creating any payable task.
                if self.ensure_candidates(batch,create_ids=create_ids):self.schedule_candidates(batch)
        except Exception as error:
            with self.lock:
                batch.update(stage='error',error=str(error)[:700]);self.save(batch)
        finally:
            with self.lock:
                self.drafting.discard(batch['id']);self.workflow.running.discard(batch['id'])

    def release_second(self,batch):
        """Use provider completion, never a guessed percentage or elapsed timer."""
        with self.lock:
            first=self.workflow.jobs[batch['candidate_ids']['A']]
            second=self.workflow.jobs[batch['candidate_ids']['B']]
            if second_waits_for_first_result(first,second):return False
            already_submitted=second.get('submission_started') or second.get('task_id') or second.get('download_ready')
            first_finished=(first.get('status')=='done' and bool(first.get('audio_url'))) or first.get('download_ready')
            first_failed=definitely_failed(first) or (first.get('stage')=='error' and first['id'] not in self.workflow.running)
            if not (already_submitted or batch.get('second_released_at') or first_finished or first_failed):return False
            if not batch.get('second_released_at'):
                # A prompt-only run can supply a shared lyric sheet without a separate LLM call.
                lyrics=first.get('lyrics')
                if (music.is_bailian(batch) and not already_submitted and not batch.get('instrumental')
                        and not batch.get('lyrics') and isinstance(lyrics,str) and 0<len(lyrics.strip())<=5000):
                    batch['lyrics']=second['lyrics']=lyrics.strip()
                    batch['strategies']['B']=prompts(batch)['B']
                    second.update(batch['strategies']['B'])
                    w.STREAM.persist(second)
                batch['second_released_at']=time.time();self.save(batch)
            self.launch_candidate(second)
            return True

    def schedule_candidates(self,batch):
        if batch.get('recovery_errors'):return
        if batch.get('schedule')!=SCHEDULE:
            # Existing batches retain their identities and recovery behavior.
            first=self.workflow.jobs[batch['candidate_ids']['A']]
            second=self.workflow.jobs[batch['candidate_ids']['B']]
            self.launch_candidate(first)
            if not second_waits_for_first_result(first,second):self.launch_candidate(second)
            return
        self.launch_candidate(self.workflow.jobs[batch['candidate_ids']['A']])
        if not self.release_second(batch):self.launch_sequence(batch)

    def launch_sequence(self,batch):
        if batch['id'] in self.waiting:return
        self.waiting.add(batch['id'])
        # Keep admission busy even between A completing and B being dispatched.
        marker='pair-queue:'+batch['id'];self.workflow.running.add(marker)
        def watch():
            try:
                while not self.stopping.is_set():
                    if self.release_second(batch):return
                    with self.lock:
                        first=self.workflow.jobs[batch['candidate_ids']['A']]
                        second=self.workflow.jobs[batch['candidate_ids']['B']]
                        if first.get('stage')=='error' and second_waits_for_first_result(first,second):return
                    self.stopping.wait(.5)
            except Exception as error:
                with self.lock:batch.update(error=str(error)[:700]);self.save(batch)
            finally:
                with self.lock:self.waiting.discard(batch['id']);self.workflow.running.discard(marker)
        try:threading.Thread(target=watch,daemon=True).start()
        except Exception:
            self.waiting.discard(batch['id']);self.workflow.running.discard(marker)
            raise

    def launch_candidate(self,job):
        if job.get('submission_started') and not job.get('task_id') and not job.get('download_ready'):
            self.workflow.stage(job,'error',error='提交结果不确定，未自动重发，需先核对供应商任务')
            return
        if definitely_failed(job) and not job.get('download_ready'):return
        if job.get('stage')=='ready':return
        if job.get('download_ready') and not job.get('selected_for_preparation'):
            self.workflow.stage(job,'awaiting_selection',error=None,pipeline_error=None);return
        self.workflow.launch(job)

    def resume(self,identifier):
        with self.lock:
            batch=self.read(identifier)
            if batch.pop('restart_paused',False):
                self.save(batch)
            if not batch.get('candidate_ids'):
                batch.update(stage='lyrics',error=None);self.save(batch);self.launch_draft(batch)
            else:
                if not self.ensure_candidates(batch):return self.public(batch)
                for candidate_id in batch['candidate_ids'].values():
                    job=self.workflow.jobs[candidate_id]
                    job['selected_for_preparation']=candidate_id==batch.get('selected_candidate_id')
                self.schedule_candidates(batch)
            return self.public(batch)

    def select(self,identifier,candidate_id):
        with self.lock:
            batch=self.read(identifier);job=self.candidate(batch,candidate_id)
            if not job.get('download_ready') or not (w.RUNS/candidate_id/'complete.mp3').is_file():raise RuntimeError('完整歌曲尚未准备好，暂不能采用')
            if any(i!=candidate_id and (self.workflow.jobs.get(i,{}).get('stage')=='separating' or
                   (self.workflow.jobs.get(i,{}).get('selected_for_preparation') and self.workflow.jobs.get(i,{}).get('download_ready')))
                   for i in self.workflow.running):
                raise RuntimeError('已有歌曲正在分轨，请完成后再采用其他歌曲')
            old=batch.get('selected_candidate_id')
            if old and old!=candidate_id and old in self.workflow.running:raise RuntimeError('已选歌曲正在分轨，请完成后再切换方案')
            if old and old!=candidate_id and old in self.workflow.jobs:
                previous=self.workflow.jobs[old];previous['selected_for_preparation']=False;w.STREAM.persist(previous)
            batch['selected_candidate_id']=candidate_id;self.save(batch)
            job['selected_for_preparation']=True;w.STREAM.persist(job)
            self.launch_candidate(job)
            return self.public(batch)

    def retry(self,identifier,candidate_id,request_id):
        """Explicit new paid attempt ONLY for a provider-confirmed terminal failure."""
        if not w.valid_id(request_id):raise ValueError('重试需要独立的 request_id')
        with self.lock:
            batch=self.read(identifier)
            replay=batch['retry_requests'].get(request_id)
            if replay:
                if replay['old_candidate_id']!=candidate_id:raise RuntimeError('重试 request_id 与原候选不匹配')
                return self.public(batch)
            job=self.candidate(batch,candidate_id)
            if candidate_id in self.workflow.running:raise RuntimeError('候选仍在运行，请等待结果')
            if job.get('download_ready') or not definitely_failed(job):raise RuntimeError('仅供应商明确失败的候选可重新生成；网络或下载错误请恢复原任务')
            slot=job['candidate_slot'];new_id=str(uuid.uuid5(uuid.UUID(batch['id']),'retry:'+request_id))
            batch['candidate_ids'][slot]=new_id;batch['attempts'][slot].append(new_id)
            batch['retry_requests'][request_id]={'old_candidate_id':candidate_id,'new_candidate_id':new_id}
            self.save(batch)
            if self.ensure_candidates(batch,create_ids=(new_id,)):self.launch_candidate(self.workflow.jobs[new_id])
            return self.public(batch)

    def recover(self):
        # Startup must never create new paid requests. Keep existing results and
        # ask the user to explicitly resume interrupted provider/local work.
        with self.lock:
            for batch in self.batches.values():
                if not batch.get('candidate_ids'):
                    if batch.get('stage')!='error':
                        batch.update(stage='error',error='服务重启后创作已暂停，请检查后恢复。',restart_paused=True)
                        self.save(batch)
                    continue
                if not self.ensure_candidates(batch):continue
                selected=batch.get('selected_candidate_id')
                if any(candidate_needs_restart_resume(self.workflow.jobs[candidate_id],candidate_id==selected)
                       for candidate_id in batch['candidate_ids'].values()):
                    batch['restart_paused']=True
                    self.save(batch)
                elif batch.pop('restart_paused',False):
                    self.save(batch)
