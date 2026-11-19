"""Offline lifecycle tests. Mocked audio is not musical evidence."""
import copy, json, tempfile, time, unittest, uuid, threading
from pathlib import Path
from contextlib import ExitStack
from types import SimpleNamespace
from unittest.mock import patch
import workflow as w
import generation_pairs as gp

class PairTests(unittest.TestCase):
    def setUp(self):
        self.stack=ExitStack();self.addCleanup(self.stack.close)
        self.root=Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        self.runs=self.root/'runs';self.runs.mkdir()
        self.projects=self.root/'projects';self.projects.mkdir()
        for obj,name,value in [(w,'RUNS',self.runs),(w,'PROJECTS',self.projects),(w.STREAM,'ROOT',self.root),(w.STREAM,'JOBS',{})]:
            self.stack.enter_context(patch.object(obj,name,value))
        self.stack.enter_context(patch.dict(w.os.environ,{'YINCHAO_API_KEY':'test-only','DEEPSEEK_API_KEY':'test-only'}))
        self.work=w.Workflow();self.service=gp.GenerationPairs(self.work,self.root/'batches')
        self.body={'request_id':str(uuid.uuid4()),'brief':'周末向海边出发的轻松歌曲','style':'R&B','voice':'成熟自然男声'}
        self.launch=self.stack.enter_context(patch.object(self.work,'launch'))
        self.queue=self.stack.enter_context(patch.object(self.service,'launch_sequence'))

    def batch(self):
        with patch.object(self.service,'launch_draft'):
            self.service.start(self.body)
        batch=self.service.read(self.body['request_id'])
        def lyrics(job,**kwargs):
            self.assertFalse(kwargs['persist_result'])
            job.update(title='测试歌曲',lyrics='[VERSE]\n测试歌词\n[CHORUS]\n相同歌词',prompt='unused detailed planner result')
        with patch.object(self.work,'lyrics',side_effect=lyrics) as call:
            self.service.draft(batch)
            self.assertEqual(call.call_count,1)
        self.launch.reset_mock()
        return batch

    def test_draft_thread_start_failure_does_not_block_all_creation(self):
        with patch('generation_pairs.threading.Thread.start',side_effect=OSError('thread unavailable')):
            with self.assertRaises(OSError):self.service.start(self.body)
        self.assertNotIn(self.body['request_id'],self.service.drafting)
        self.assertNotIn(self.body['request_id'],self.work.running)
        batch=self.service.read(self.body['request_id'])
        self.assertEqual(batch['stage'],'error')
        self.assertTrue(self.service.public(batch)['can_resume_batch'])
        saved=json.loads((self.root/'batches'/batch['id']/'state.json').read_text(encoding='utf-8'))
        self.assertEqual(saved['stage'],'error')
        with patch.object(self.service,'launch_draft') as launch:self.service.resume(batch['id']);launch.assert_called_once()

    def test_queue_thread_start_failure_clears_busy_marker(self):
        batch=self.batch()
        with patch('generation_pairs.threading.Thread.start',side_effect=OSError('thread unavailable')):
            with self.assertRaises(OSError):gp.GenerationPairs.launch_sequence(self.service,batch)
        self.assertNotIn(batch['id'],self.service.waiting)
        self.assertNotIn('pair-queue:'+batch['id'],self.work.running)

    def ready(self,batch,slot):
        j=self.work.jobs[batch['candidate_ids'][slot]]
        j.update(stage='awaiting_selection',status='done',download_ready=True,submission_started=True,task_id='provider-'+slot)
        (self.runs/j['id']/'complete.mp3').write_bytes(b'unit fixture; not a real song')
        w.STREAM.persist(j)
        return j

    def test_final_remote_audio_can_preview_before_local_export_file_exists(self):
        batch=self.batch();job=self.work.jobs[batch['candidate_ids']['A']]
        job.update(audio_url='https://example.test/final.mp3',status='done',download_ready=False)
        value=self.service.public(batch)['candidates'][0]
        self.assertTrue(value['media']['preview_complete'].endswith('/preview-complete'))
        self.assertIsNone(value['media']['complete']);self.assertFalse(value['can_select'])

    def test_shared_lyrics_and_two_distinct_prompts_and_ids(self):
        b=self.batch();a,c=[self.work.jobs[x] for x in b['candidate_ids'].values()]
        self.assertNotEqual(a['id'],c['id']);self.assertEqual(a['lyrics'],c['lyrics'])
        self.assertNotEqual(a['prompt'],c['prompt'])
        self.assertIn(a['prompt'],c['prompt']);self.assertIn(self.body['voice'],a['prompt'])
        self.assertNotIn('unused detailed planner result',a['prompt'])
        self.assertFalse(a['selected_for_preparation']);self.assertFalse(c['selected_for_preparation'])
        for job in (a,c):
            saved=json.loads((self.runs/job['id']/'state.json').read_text())
            self.assertIs(saved.get('submission_started'),False)

    def test_first_song_only_until_provider_complete_even_when_stream_exists(self):
        b=self.batch();a,c=[self.work.jobs[x] for x in b['candidate_ids'].values()]
        self.assertEqual(c['stage'],'queued');self.queue.assert_called_once_with(b)
        self.service.schedule_candidates(b)
        self.assertEqual([x.args[0]['id'] for x in self.launch.call_args_list],[a['id']])
        a.update(status='stream',pipe_url='https://example.test/stream')
        self.assertFalse(self.service.release_second(b));self.assertNotIn('second_released_at',b)
        self.launch.reset_mock();a.update(status='done',audio_url='https://example.test/final.mp3')
        self.assertTrue(self.service.release_second(b));self.launch.assert_called_once_with(c)
        self.assertFalse(a['download_ready']);self.assertIsNotNone(b['second_released_at'])

    def test_restart_pauses_until_explicit_resume_including_submitted_candidates(self):
        b=self.batch();a,c=[self.work.jobs[x] for x in b['candidate_ids'].values()]
        a.update(submission_started=True,task_id='running-first');w.STREAM.persist(a)
        work=w.Workflow();service=gp.GenerationPairs(work,self.root/'batches')
        with patch.object(work,'launch') as launch,patch.object(service,'launch_sequence') as queue:
            service.recover();launch.assert_not_called();queue.assert_not_called()
            self.assertTrue(service.public(service.read(b['id']))['can_resume_batch'])
            second=work.jobs[c['id']];second.update(submission_started=True,task_id='already-running-second')
            launch.reset_mock();service.resume(b['id'])
            self.assertEqual([x.args[0]['id'] for x in launch.call_args_list],[a['id'],c['id']])

    def test_restart_never_launches_unsent_lyric_or_song_requests(self):
        with patch.object(self.service,'launch_draft'):
            self.service.start(self.body)
        waiting=self.service.read(self.body['request_id'])
        self.body={**self.body,'request_id':str(uuid.uuid4())}
        b=self.batch();a,c=[self.work.jobs[x] for x in b['candidate_ids'].values()]
        # A has completed and B would previously have been submitted on startup.
        a.update(stage='awaiting_selection',status='done',audio_url='https://example.test/a.mp3',download_ready=True)
        w.STREAM.persist(a)
        self.queue.reset_mock();self.launch.reset_mock()
        with patch.object(self.service,'launch_draft') as draft:
            self.service.recover();draft.assert_not_called()
            self.launch.assert_not_called();self.queue.assert_not_called()
            pending=self.service.public(waiting)
            self.assertTrue(pending['can_resume_batch']);self.assertIn('暂停',pending['error'])
            resumed=self.service.public(b)
            self.assertTrue(resumed['can_resume_batch']);self.assertEqual(resumed['candidates'][1]['stage'],'paused')
            self.assertFalse(resumed['generation_in_progress'])
            self.service.resume(waiting['id']);draft.assert_called_once_with(waiting)
            self.service.resume(b['id']);self.launch.assert_called_once_with(c)

    def test_first_failure_does_not_leave_second_stuck(self):
        b=self.batch();a=self.work.jobs[b['candidate_ids']['A']]
        a.update(stage='error',status='error',task_id='failed-first')
        a['events'].append({'type':'provider_status','status':'fail'})
        self.assertTrue(self.service.release_second(b))
        self.launch.assert_called_once_with(self.work.jobs[b['candidate_ids']['B']])

    def test_unknown_first_submission_pauses_second_across_resume_and_restart(self):
        b=self.batch();a,c=[self.work.jobs[x] for x in b['candidate_ids'].values()]
        a.update(stage='error',status='error',submission_started=True,task_id=None)
        w.STREAM.persist(a)
        self.assertFalse(self.service.release_second(b));self.launch.assert_not_called()
        self.service.resume(b['id']);self.launch.assert_not_called()
        value=self.service.public(b)
        self.assertEqual(value['stage'],'error');self.assertIn('方案 B 已暂停',value['error'])
        self.assertEqual(value['candidates'][1]['stage'],'paused')
        self.assertFalse(value['generation_in_progress'])
        self.assertFalse(c['submission_started'])
        with patch.object(w.STREAM,'JOBS',{}):
            work=w.Workflow();service=gp.GenerationPairs(work,self.root/'batches')
            with patch.object(work,'launch') as launch,patch.object(service,'launch_sequence'):
                service.recover();launch.assert_not_called()
                service.resume(b['id']);launch.assert_not_called()
            self.assertEqual(service.public(service.read(b['id']))['candidates'][1]['stage'],'paused')

    def test_unknown_first_stops_sequence_without_blocking_other_work(self):
        b=self.batch();a=self.work.jobs[b['candidate_ids']['A']]
        a.update(stage='error',status='error',submission_started=True,task_id=None)
        with patch.object(self.service,'launch_sequence',wraps=gp.GenerationPairs.launch_sequence.__get__(self.service)):
            self.service.schedule_candidates(b)
            deadline=time.monotonic()+2
            while self.work.running and time.monotonic()<deadline:time.sleep(.01)
        self.assertFalse(self.work.running);self.assertNotIn(b['id'],self.service.waiting)
        self.launch.assert_not_called()

    def test_unknown_first_legacy_schedule_does_not_start_new_second(self):
        b=self.batch();b.pop('schedule');a=self.work.jobs[b['candidate_ids']['A']]
        a.update(stage='error',status='error',submission_started=True,task_id=None)
        self.service.schedule_candidates(b);self.launch.assert_not_called()

    def test_unknown_first_does_not_prevent_recovery_of_already_submitted_second(self):
        b=self.batch();a,c=[self.work.jobs[x] for x in b['candidate_ids'].values()]
        a.update(stage='error',status='error',submission_started=True,task_id=None)
        c.update(stage='error',status='pending',submission_started=True,task_id='known-second')
        self.service.resume(b['id']);self.launch.assert_called_once_with(c)
        self.assertNotEqual(self.service.public(b)['candidates'][1]['stage'],'paused')

    def test_failure_before_first_submission_still_releases_second(self):
        b=self.batch();a,c=[self.work.jobs[x] for x in b['candidate_ids'].values()]
        a.update(stage='error',status='error',submission_started=False,task_id=None)
        self.assertTrue(self.service.release_second(b));self.launch.assert_called_once_with(c)

    def test_confirmed_first_failure_unblocks_second_after_reconciliation(self):
        b=self.batch();a,c=[self.work.jobs[x] for x in b['candidate_ids'].values()]
        a.update(stage='error',status='error',submission_started=True,task_id=None)
        self.assertFalse(self.service.release_second(b))
        a.update(task_id='confirmed-task');a['events'].append({'type':'provider_status','status':'fail'})
        self.assertTrue(self.service.release_second(b));self.launch.assert_called_once_with(c)
        self.assertNotEqual(self.service.public(b)['candidates'][1]['stage'],'paused')

    def test_old_batches_keep_both_songs_and_legacy_recovery(self):
        b=self.batch();b.pop('schedule');self.service.save(b)
        self.service.schedule_candidates(b)
        self.assertEqual([x.args[0]['id'] for x in self.launch.call_args_list],list(b['candidate_ids'].values()))

    def test_background_sequence_releases_second_before_first_download_without_duplicate_work(self):
        b=self.batch();first_started=threading.Event();allow_complete=threading.Event();second_started=threading.Event();calls=[]
        def provider(job):
            calls.append(job['candidate_slot']);job['task_id']='offline-'+job['candidate_slot'];job['submission_started']=True
            if job['candidate_slot']=='A':
                first_started.set();allow_complete.wait(3)
                job.update(status='done',audio_url='https://example.test/complete.mp3')
                second_started.wait(3)  # First download is deliberately still incomplete.
            else:
                self.assertFalse(self.work.jobs[b['candidate_ids']['A']]['download_ready']);second_started.set()
            (self.runs/job['id']/'complete.mp3').write_bytes(b'isolated fixture')
            job.update(status='done',download_ready=True)
        try:
            with patch.object(w.STREAM,'worker',side_effect=provider),patch.object(self.work,'launch',wraps=w.Workflow.launch.__get__(self.work)),patch.object(self.service,'launch_sequence',wraps=gp.GenerationPairs.launch_sequence.__get__(self.service)):
                self.service.schedule_candidates(b)
                self.assertTrue(first_started.wait(2));self.assertEqual(calls,['A']);self.assertTrue(self.work.creation_busy())
                self.service.resume(b['id']);self.assertEqual(calls,['A'])
                allow_complete.set();self.assertTrue(second_started.wait(2))
                deadline=time.monotonic()+2
                while self.work.running and time.monotonic()<deadline:time.sleep(.01)
                self.assertFalse(self.work.running);self.service.resume(b['id']);self.assertEqual(calls,['A','B'])
        finally:
            allow_complete.set();second_started.set();self.service.stopping.set()

    def test_same_request_replays_and_changed_body_rejected(self):
        with patch.object(self.service,'launch_draft') as call:
            first=self.service.start(self.body);again=self.service.start(self.body)
            self.assertEqual(first['id'],again['id']);self.assertEqual(call.call_count,1)
            with self.assertRaises(RuntimeError):self.service.start({**self.body,'brief':'different words'})

    def test_provided_lyrics_are_shared_verbatim_without_ai_rewrite(self):
        body={**self.body,'lyrics':'[VERSE]\n我写下自己的歌词\n[CHORUS]\n留住这段旋律'}
        with patch.object(self.service,'launch_draft'):
            self.service.start(body)
        batch=self.service.read(body['request_id'])
        with patch.object(self.work,'lyrics') as writer:
            self.service.draft(batch);writer.assert_not_called()
        self.assertTrue(all(self.work.jobs[i]['lyrics']==body['lyrics'] for i in batch['candidate_ids'].values()))
        with self.assertRaises(RuntimeError):self.service.start({**body,'lyrics':'不能用相同ID偷偷换词'})

    def test_generation_does_not_prepare_until_selected(self):
        b=self.batch();j=self.work.jobs[b['candidate_ids']['A']]
        def worker(job):
            job.update(status='done',download_ready=True)
            (self.runs/job['id']/'complete.mp3').write_bytes(b'fixture')
        with patch.object(w.STREAM,'worker',side_effect=worker) as provider,patch.object(w.subprocess,'run') as prepare:
            self.work.run(j)
            self.assertEqual(provider.call_count,1);prepare.assert_not_called()
        self.assertEqual(j['stage'],'awaiting_selection')

    def test_selection_scopes_exact_candidate_and_repeat_is_safe(self):
        b=self.batch();a=self.ready(b,'A');c=self.ready(b,'B')
        result=self.service.select(b['id'],c['id'])
        self.assertEqual(result['selected_candidate_id'],c['id'])
        self.assertFalse(a['selected_for_preparation']);self.assertTrue(c['selected_for_preparation'])
        self.launch.assert_called_once_with(c)
        self.work.running.add(c['id'])
        # Real launch, not the spy, performs the idempotency check.
        with patch.object(self.work,'launch',wraps=w.Workflow.launch.__get__(self.work)):
            with patch.object(w.threading,'Thread') as thread:
                self.service.select(b['id'],c['id']);thread.assert_not_called()
        with self.assertRaises(RuntimeError):self.service.select(b['id'],a['id'])
        self.work.running.clear()

    def test_cross_batch_and_unready_selection_rejected(self):
        b=self.batch()
        with self.assertRaises(ValueError):self.service.select(b['id'],str(uuid.uuid4()))
        with self.assertRaises(RuntimeError):self.service.select(b['id'],b['candidate_ids']['A'])
        self.launch.assert_not_called()

    def test_one_failed_other_still_selectable(self):
        b=self.batch();a=self.ready(b,'A');c=self.work.jobs[b['candidate_ids']['B']]
        c.update(stage='error',status='error',error='provider failed')
        c['events'].append({'type':'provider_status','status':'fail'})
        public=self.service.public(b)
        self.assertEqual(public['stage'],'awaiting_selection')
        self.assertTrue(public['candidates'][0]['can_select'])
        self.assertTrue(public['candidates'][1]['can_retry_generation'])
        self.service.select(b['id'],a['id']);self.launch.assert_called_once_with(a)

    def test_confirmed_failure_retry_new_attempt_only_once(self):
        b=self.batch();a=self.ready(b,'A');old=self.work.jobs[b['candidate_ids']['B']]
        old.update(stage='error',status='error',task_id='failed-task')
        old['events'].append({'type':'provider_status','status':'fail'})
        request=str(uuid.uuid4());first=self.service.retry(b['id'],old['id'],request)
        new=b['candidate_ids']['B'];self.assertNotEqual(new,old['id'])
        self.assertEqual(b['candidate_ids']['A'],a['id'])
        self.service.retry(b['id'],old['id'],request)
        self.assertEqual(self.launch.call_count,1)
        self.assertEqual(self.work.jobs[new]['lyrics'],a['lyrics'])
        self.assertIn(old['id'],self.work.jobs)

    def test_unknown_submission_never_reposts_or_retries(self):
        b=self.batch();j=self.work.jobs[b['candidate_ids']['A']]
        j.update(submission_started=True,task_id=None,stage='error')
        self.service.launch_candidate(j);self.launch.assert_not_called()
        with self.assertRaises(RuntimeError):self.service.retry(b['id'],j['id'],str(uuid.uuid4()))

    def test_restart_pauses_known_task_until_explicit_resume(self):
        b=self.batch();a=self.ready(b,'A');c=self.work.jobs[b['candidate_ids']['B']]
        c.update(submission_started=True,task_id='running-task',stage='generating');w.STREAM.persist(c)
        work=w.Workflow();service=gp.GenerationPairs(work,self.root/'batches')
        with patch.object(work,'launch') as launch:
            work.recover();launch.assert_not_called()
            service.recover()
            launch.assert_not_called()
            self.assertTrue(service.public(service.read(b['id']))['can_resume_batch'])
            service.resume(b['id'])
            self.assertEqual([x.args[0]['id'] for x in launch.call_args_list],[c['id']])
        self.assertEqual(work.jobs[a['id']]['stage'],'awaiting_selection')

    def recover_with_damaged_candidate(self,damage):
        damaged=self.batch();paid=self.work.jobs[damaged['candidate_ids']['A']]
        paid.update(submission_started=True,task_id='already-paid-task',status='pending')
        w.STREAM.persist(paid);self.ready(damaged,'B')
        state=self.runs/paid['id']/'state.json'
        if damage=='missing':state.unlink()
        elif damage=='invalid_json':state.write_text('{broken',encoding='utf-8')
        elif damage=='incomplete':state.write_text(json.dumps({'id':paid['id']}),encoding='utf-8')
        else:
            altered=copy.deepcopy(paid);altered['id']=str(uuid.uuid4())
            state.write_text(json.dumps(altered),encoding='utf-8')
        preserved=state.read_bytes() if state.exists() else None
        self.body={**self.body,'request_id':str(uuid.uuid4())}
        healthy=self.batch();active=self.work.jobs[healthy['candidate_ids']['A']]
        active.update(submission_started=True,task_id='healthy-existing-task');w.STREAM.persist(active)
        # A true process restart has an empty module task table.
        with patch.object(w.STREAM,'JOBS',{}):
            work=w.Workflow();service=gp.GenerationPairs(work,self.root/'batches')
            with patch.object(work,'launch') as launch,patch.object(service,'launch_sequence'):
                service.recover()
                launch.assert_not_called()
                self.assertTrue(service.public(service.read(healthy['id']))['can_resume_batch'])
                service.resume(healthy['id'])
                self.assertEqual([c.args[0]['id'] for c in launch.call_args_list],[active['id']])
                launch.reset_mock();service.resume(damaged['id']);launch.assert_not_called()
            self.assertNotIn(paid['id'],work.jobs,'Damaged submitted jobs must never become fresh jobs')
            public=service.public(service.read(damaged['id']))
            blocked=next(c for c in public['candidates'] if c['id']==paid['id'])
            self.assertTrue(blocked['recovery_blocked'])
            self.assertFalse(blocked['can_resume']);self.assertFalse(blocked['can_retry_generation'])
            self.assertTrue((self.runs/paid['id']/'recovery-error.json').is_file())
            self.assertIn(paid['id'],json.loads((self.root/'batches'/damaged['id']/'state.json').read_text())['recovery_errors'])
            self.assertEqual(state.read_bytes() if state.exists() else None,preserved)
            self.assertFalse(work.creation_busy(),'One damaged batch must not block new creations')

    def test_missing_submitted_candidate_is_quarantined_not_recreated(self):
        self.recover_with_damaged_candidate('missing')

    def test_corrupt_submitted_candidate_is_quarantined_not_recreated(self):
        self.recover_with_damaged_candidate('invalid_json')

    def test_incomplete_submitted_candidate_is_quarantined_not_recreated(self):
        self.recover_with_damaged_candidate('incomplete')

    def test_mismatched_task_identity_is_quarantined_not_loaded(self):
        self.recover_with_damaged_candidate('wrong_identity')

    def test_intact_completed_alternative_can_be_selected_after_selected_task_is_lost(self):
        batch=self.batch();a=self.ready(batch,'A');b=self.ready(batch,'B')
        batch['selected_candidate_id']=a['id'];self.service.save(batch)
        (self.runs/a['id']/'state.json').unlink()
        with patch.object(w.STREAM,'JOBS',{}):
            work=w.Workflow();service=gp.GenerationPairs(work,self.root/'batches')
            with patch.object(work,'launch') as launch:
                service.recover();launch.assert_not_called()
                selected=service.select(batch['id'],b['id'])
                self.assertEqual(selected['selected_candidate_id'],b['id'])
                launch.assert_called_once_with(work.jobs[b['id']])
                self.assertTrue(work.jobs[b['id']]['download_ready'])
                self.assertEqual(work.jobs[b['id']]['task_id'],'provider-B')

    def test_restart_selected_candidate_prepares_only_it(self):
        b=self.batch();a=self.ready(b,'A');c=self.ready(b,'B')
        b['selected_candidate_id']=c['id'];self.service.save(b)
        # Simulate crash after durable selection, before setting job flag.
        work=w.Workflow();service=gp.GenerationPairs(work,self.root/'batches')
        with patch.object(work,'launch') as launch:
            service.recover();launch.assert_not_called()
            self.assertTrue(service.public(service.read(b['id']))['can_resume_batch'])
            service.resume(b['id']);self.assertEqual([x.args[0]['id'] for x in launch.call_args_list],[c['id']])
        self.assertTrue(work.jobs[c['id']]['selected_for_preparation'])
        self.assertFalse(work.jobs[a['id']]['selected_for_preparation'])

    def test_legacy_resume_cannot_bypass_selection(self):
        b=self.batch();j=self.ready(b,'A')
        with self.assertRaises(ValueError):self.work.resume(j['id'])

    def test_selected_prepare_failure_keeps_audio_and_does_not_generate(self):
        b=self.batch();j=self.ready(b,'B');self.service.select(b['id'],j['id'])
        with patch.object(w.STREAM,'worker') as provider,patch.object(w.subprocess,'run',return_value=SimpleNamespace(returncode=1)) as prepare:
            self.work.run(j)
            provider.assert_not_called();self.assertEqual(prepare.call_count,1)
            self.assertIn(str(self.runs/j['id']/'complete.mp3'),prepare.call_args.args[0])
            self.assertIn(str(self.projects/j['id']/'data'),prepare.call_args.args[0])
        self.assertTrue(j['download_ready']);self.assertEqual(j['stage'],'error')
        self.assertEqual(self.service.public(b)['stage'],'preparation_error')

    def test_selection_arriving_at_generation_finish_is_not_lost(self):
        b=self.batch();j=self.work.jobs[b['candidate_ids']['A']]
        original=self.work.stage
        def stage(job,value,**kw):
            original(job,value,**kw)
            if value=='awaiting_selection':job['selected_for_preparation']=True
        with patch.object(self.work,'stage',side_effect=stage),patch.object(w.STREAM,'worker',side_effect=lambda job:job.update(download_ready=True)):
            self.work.run(j)
        self.launch.assert_called_once_with(j)

    def test_constraint_preservation_and_prompt_limit(self):
        fields={**self.body,'brief':'只用木吉他，不要钢琴，保持平直节奏'}
        p=gp.prompts(fields)
        self.assertIn(fields['brief'],p['B']['prompt'])
        self.assertNotIn('电钢琴',p['B']['prompt']);self.assertNotIn('切分',p['B']['prompt'])
        self.assertLessEqual(len(gp.prompts({**fields,'brief':'歌'*2000,'voice':'声'*240})['B']['prompt']),3000)

    def test_another_project_queued_for_separation_blocks_new_selection(self):
        b=self.batch();j=self.ready(b,'A')
        other=str(uuid.uuid4())
        self.work.jobs[other]={'selected_for_preparation':True,'download_ready':True,'stage':'awaiting_selection'}
        self.work.running.add(other)
        with self.assertRaises(RuntimeError):self.service.select(b['id'],j['id'])
        self.launch.assert_not_called()

if __name__=='__main__':unittest.main()
