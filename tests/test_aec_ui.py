"""Exercise the actual landing composer with isolated requests, including rejection paths."""
import io
import unittest
import wave
from pathlib import Path
from urllib.parse import urlsplit

try:
    from playwright.sync_api import sync_playwright, expect, Error
except ImportError:
    sync_playwright = None

ROOT = Path(__file__).resolve().parents[1]
MUSIC = ROOT / 'apps/music-studio'
MV = ROOT / 'mv-studio/public'


@unittest.skipUnless(sync_playwright, 'Playwright is optional')
class ComposerUI(unittest.TestCase):
    def test_compose_and_compare(self):
        data = {}
        songs = [dict(id=k, title='海风', label='方案 '+k, duration_seconds=30,
                      project_ready=False, download_ready=True, stage='awaiting_selection',
                      media={'complete':'/example.wav'}) for k in 'BA']
        data['/api/project'] = dict(id='A', revision=0, title='海风', duration=30,
                                    history=[], tracks=[], sample_rate=44100, fingerprint='fixture')
        data['/api/generation/jobs'] = dict(jobs=songs)
        data['/api/generation/batches'] = dict(batches=[dict(id='pair',title='海风',candidates=songs)])
        data['/api/generation/drafts'] = dict(drafts=[])
        data['/api/music/capabilities'] = {
            'default_provider': 'bailian',
            'providers': {'bailian': {'configured': True, 'model': 'happyshrimp-2.0'},
                          'yinchao': {'configured': True, 'model': 'v4.5'}},
        }
        calls, errors = [], []

        def route(r):
            req = r.request
            url = urlsplit(req.url)
            if url.netloc != 'studio.test':
                errors.append(req.url)
                return r.abort()
            if req.method != 'GET':
                calls.append((req.method, url.path))
                if url.path == '/api/generation/drafts':
                    calls.append(req.post_data_json)
                    if len(calls) == 3:
                        return r.fulfill(status=422, json={'error':'测试请求已停止'})
                    draft = dict(id='sample', version=1, stage='ready', can_confirm=True,
                                 title='最后一趟地铁', lyrics=req.post_data_json['lyrics'],
                                 provider=req.post_data_json['provider'],
                                 reference=req.post_data_json['reference'])
                    data['/api/generation/drafts'] = dict(drafts=[draft])
                    return r.fulfill(status=202, json=draft)
                if url.path == '/api/creation/reference':
                    if url.query == 'provider=bailian':
                        return r.fulfill(json={'id':str(len(calls)), 'name':'sample.wav'})
                    return r.fulfill(json={'id':'sample', 'name':'preview.wav'})
                errors.append(url.path)
                return r.abort()
            if url.path.startswith('/api/'):
                return r.fulfill(json=data.get(url.path, {}))
            base = MV if url.path.startswith('/guihua-assistant.') else (ROOT / 'agents/music' if url.path.startswith('/aec-ensemble.') else MUSIC)
            path = (base / (url.path.lstrip('/') or 'studio.html')).resolve()
            if base in path.parents and path.is_file():
                return r.fulfill(path=path)
            return r.fulfill(status=404)

        with sync_playwright() as pw:
            for channel in (None,'chrome'):
                try:
                    browser = pw.chromium.launch(headless=True, channel=channel, args=['--mute-audio'])
                    break
                except Error as exc:
                    if "Executable doesn't exist" not in str(exc) and 'not found' not in str(exc):
                        raise
            else:
                self.skipTest('Chromium or Chrome is required')
            ctx = browser.new_context(offline=True, service_workers='block', reduced_motion='reduce')
            ctx.route('**/*', route)
            p = ctx.new_page()
            p.on('pageerror',lambda error:errors.append(str(error)))
            p.set_default_timeout(3000)
            p.goto('https://studio.test/')
            p.wait_for_function('window.osmanthusStudio?.library.length === 2')
            def act(name):
                p.locator('[data-act="'+name+'"]:visible').last.click()
            expect(p.locator('.sp-versions [aria-pressed=true]')).to_have_text('A')
            p.locator('.sp-compare').click()
            expect(p.locator('#gh-heading')).to_have_text('作品评审')
            for version in 'AB':
                expect(p.get_by_role('button',name='试听 '+version+' 版')).to_be_enabled()
            p.keyboard.press('Escape')
            act('make')
            self.assertEqual(calls, [])
            act('advanced')
            p.locator('#rs-suno-idea').fill('最后一趟地铁')
            act('coLyrics')
            assistant = p.locator('#sessionBox')
            assistant.get_by_role('button', name='插入结构').click()
            assistant.get_by_role('button', name='采用歌词').click()
            self.assertIn('[副歌]', p.locator('#lines').input_value())
            expect(p.locator('#rs-suno-idea')).to_have_value('最后一趟地铁')
            p.locator('[data-team=undo]').click()
            expect(p.locator('#lines')).to_have_value('')
            act('coProduce')
            expect(assistant.locator('.chord')).to_have_count(4)
            p.keyboard.press('Escape')
            p.locator('[data-pos="0"]').focus()
            p.keyboard.press('ArrowRight')
            expect(p.locator('[data-style]')).to_have_text('流行摇滚')
            p.locator('[data-layer="1"]').click()
            act('speed')
            p.locator('#tempo').press('End')
            act('set')
            act('lyrics')
            p.locator('#editLyrics').fill('风穿过站台\n在你转身之前')
            p.keyboard.press('Escape')
            expect(p.locator('#aec-caption')).to_have_text('保留这次修改吗？')
            act('accept')
            act('save')
            expect(p.locator('[data-act=save]')).to_have_text('已保存')
            act('new')
            act('replace')
            expect(p.locator('#rs-suno-idea')).to_have_value('')
            act('drafts')
            act('delete-0')
            act('undo')
            act('load-0')
            p.reload()
            p.wait_for_function('window.osmanthusStudio?.library.length === 2')
            expect(p.locator('#lines')).to_have_value('风穿过站台\n在你转身之前')
            expect(p.locator('#rs-suno-idea')).to_have_value('最后一趟地铁')
            act('simple')
            act('voice')
            act('sing-4')
            expect(p.locator('[data-act=ref]')).to_be_enabled()
            model = p.locator('#aec [data-music-model]')
            options = p.locator('#music-options')
            approval = p.locator('#music-confirm')
            model.click()
            expect(options.locator('[data-provider=bailian]')).to_have_attribute('aria-pressed','true')
            options.locator('#music-seconds').fill('9')
            options.locator('[data-confirm]').click()
            expect(options).to_be_visible()
            options.locator('[data-seconds="60"]').click()
            options.locator('[data-confirm]').click()
            act('make')
            expect(approval).to_contain_text('HappyShrimp 2.0')
            expect(approval).to_contain_text('1 分钟')
            expect(approval).to_contain_text('¥0.40')
            p.keyboard.press('Escape')
            self.assertEqual(calls, [])
            act('ref')
            clip = io.BytesIO()
            with wave.open(clip, 'wb') as audio:
                audio.setparams((1,2,16000,0,'NONE',''))
                audio.writeframes(bytes(12 * 32000))
            p.locator('#refMount input[type=file]').set_input_files([
                dict(name=name,mimeType='audio/wav',buffer=clip.getvalue()) for name in ('a.wav','b.wav')])
            expect(p.locator('#refMount select')).to_have_count(2)
            expect(p.locator('#refMount option[value=vocal]')).to_have_count(0)
            p.locator('#refMount select').last.select_option('arrange')
            p.locator('#refMount input[type=checkbox]').check()
            act('close')
            act('make')
            expect(approval).to_contain_text('完整改编')
            expect(approval).to_contain_text('¥0.80')
            p.keyboard.press('Escape')
            self.assertEqual(calls,[('POST','/api/creation/reference')]*2)
            calls.clear()
            model.click()
            options.locator('[data-provider=yinchao]').click()
            expect(options.locator('[data-confirm]')).to_be_disabled()
            p.keyboard.press('Escape')
            act('ref')
            p.locator('#refMount [data-remove]').click()
            act('close')
            model.click()
            options.locator('[data-provider=yinchao]').click()
            expect(options.locator('#music-seconds')).to_be_hidden()
            options.locator('[data-confirm]').click()
            expect(p.locator('[data-act=ref]')).to_be_disabled()
            act('make')
            expect(approval).to_contain_text('音潮')
            p.keyboard.press('Escape')
            act('voice')
            act('sing-1')
            act('ref')
            wav = io.BytesIO()
            with wave.open(wav, 'wb') as audio:
                audio.setparams((1,2,16000,0,'NONE',''))
                audio.writeframes(bytes(32000))
            p.locator('#refMount input[type=file]').set_input_files(
                dict(name='preview.wav',mimeType='audio/wav',buffer=wav.getvalue()))
            act('close')
            act('make')
            expect(p.locator('#aec-popup')).to_be_visible()
            self.assertEqual(calls, [])
            p.locator('#refMount input[type=checkbox]').check()
            act('close')
            with p.expect_response('**/api/generation/drafts'):
                act('make')
            self.assertEqual(calls[:2],[('POST','/api/creation/reference'),('POST','/api/generation/drafts')])
            payload=calls[2]
            self.assertEqual(payload['provider'],'yinchao')
            self.assertNotIn('duration_seconds',payload)
            self.assertEqual(payload['mode'],'advanced')
            self.assertEqual(payload['style'],'流行摇滚，木吉他，200 BPM')
            self.assertEqual(payload['voice'],'男声')
            self.assertEqual(payload['lyrics'],'风穿过站台\n在你转身之前')
            self.assertEqual(payload['prompt'],'最后一趟地铁')
            self.assertEqual(payload['reference']['authorized'],True)
            expect(p.locator('#studio-global-status')).to_contain_text('测试请求已停止')
            expect(p.locator('#rs-suno-idea')).to_have_value('最后一趟地铁')
            act('make')
            expect(p.locator('#studio-review-lyrics')).to_have_value('风穿过站台\n在你转身之前')
            expect(p.locator('#studio-confirm-lyrics')).to_be_enabled()
            expect(p.locator('#studio-lyric-approval')).to_contain_text('preview.wav')
            self.assertEqual(len(calls), 6)
            self.assertEqual(errors,[])
            browser.close()


if __name__ == '__main__':
    unittest.main()
