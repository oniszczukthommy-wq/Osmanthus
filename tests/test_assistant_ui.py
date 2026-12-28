"""Offline smoke test of the real Studio shell with synthetic songs."""
import unittest
from pathlib import Path
from urllib.parse import urlsplit

try:
    from playwright.sync_api import Error, expect, sync_playwright
except ImportError:
    sync_playwright = None

ROOT = Path(__file__).resolve().parents[1]
MUSIC = ROOT / 'apps/music-studio'
MV = ROOT / 'mv-studio/public'


@unittest.skipUnless(sync_playwright, 'Playwright is optional')
class AssistantUI(unittest.TestCase):
    def test_roles_draft_and_review(self):
        # Downloaded, not selected for stem preparation. Return B before A.
        songs = [dict(id=key, title='测试曲', label='方案 ' + key, stage='awaiting_selection',
                      duration_seconds=30, project_ready=False, download_ready=True,
                      media={'complete': f'/api/generation/media/{key}/complete'}) for key in 'BA']
        data = {
            '/api/project': dict(id='empty', empty=True, duration=0, tracks=[], history=[],
                                 title='', revision=0, fingerprint='', sample_rate=44100),
            '/api/generation/batches': {'batches': [dict(id='pair', title='测试曲', candidates=songs)]},
            '/api/generation/jobs': {'jobs': songs},
            '/api/generation/drafts': {'drafts': []},
            '/api/style-previews': {'ids': ['chinese-pop','urban-folk']},
        }
        errors = []

        def intercept(route):
            request = route.request
            url = urlsplit(request.url)
            if request.method != 'GET' or url.netloc != 'studio.test':
                errors.append((request.method, url.netloc, url.path))
                return route.abort()
            if url.path.startswith('/api/'):
                return route.fulfill(json=data.get(url.path, {}))
            base = MV if url.path.startswith('/guihua-assistant.') else (ROOT / 'agents/music' if url.path.startswith('/aec-ensemble.') else MUSIC)
            asset = url.path.lstrip('/') or 'studio.html'
            if asset.startswith('style-previews/'):
                asset = 'assets/' + asset
            path = (base / asset).resolve()
            if base not in path.parents or not path.is_file():
                return route.fulfill(status=404)
            return route.fulfill(path=path)

        with sync_playwright() as pw:
            for channel in (None, 'chrome'):
                try:
                    browser = pw.chromium.launch(headless=True, channel=channel)
                    break
                except Error as exc:
                    if "Executable doesn't exist" not in str(exc) and 'not found' not in str(exc):
                        raise
            else:
                self.skipTest('Chromium or Chrome is required')
            context = browser.new_context(offline=True, service_workers='block')
            context.route('**/*', intercept)
            page = context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.set_default_timeout(5000)
            page.goto('http://studio.test/')
            page.wait_for_function('window.osmanthusStudio?.library.length === 2')
            roles = page.locator('#aec .crewTab')
            expect(roles).to_have_count(4)
            for title in ('创作总监', '音乐制作人', 'MV 导演', '作品评审'):
                expect(page.locator('#aec .crewTabs').get_by_role('button',name=title)).to_be_visible()

            # Personalization survives reload. Style playback must remain separate
            # from the project and the action that selects a version for editing.
            page.evaluate("localStorage.setItem('osmanthus:palette:v1','mint')")
            page.locator('.os-save').first.click()
            page.reload()
            expect(page.locator('[data-paint],.os-palette')).to_have_count(0)
            self.assertEqual(page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--os-accent').trim()"), '#d4ff59')
            self.assertEqual(page.evaluate("localStorage.getItem('osmanthus:palette:v1')"), 'mint')
            page.locator('.os-liked').click()
            expect(page.locator('.style-library-card:visible')).to_have_count(1)
            page.locator('[data-style-filter="全部"]').click()
            # Auditioning another sample must not change the landing form.
            page.locator('#rs-suno-idea').fill('深夜回家的路')
            page.locator('.sleeve[data-pos="0"]').click()
            expect(page.locator('.os-deck')).to_be_visible()
            page.get_by_role('button', name='下一段样曲').click()
            expect(page.locator('.os-listening strong')).to_have_text('城市民谣')
            self.assertEqual(page.evaluate('''Array.from(document.querySelectorAll('.style-library-audio'))
                .filter(a => !a.paused).length'''), 1)
            expect(page.locator('#aec [data-style]')).to_have_text('华语流行')
            page.locator('.os-deck-use').click()
            expect(page.locator('#aec [data-style]')).to_have_text('城市民谣')
            expect(page.locator('#rs-suno-idea')).to_have_value('深夜回家的路')
            page.locator('.sleeve[data-pos="0"]').click()
            expect(page.locator('.os-deck')).to_be_visible()
            page.keyboard.press('Escape')
            expect(page.locator('.os-deck')).to_be_hidden()
            page.locator('.os-idea').first.click()
            self.assertIn('夏日晚风', page.input_value('#rs-suno-idea'))

            panel = page.locator('#gh-assistant')
            idea = page.locator('#rs-suno-idea')
            idea.fill('一场夏雨')
            page.get_by_role('button', name='帮我构思', exact=True).click()
            expect(panel.locator('#gh-heading')).to_have_text('创作总监')
            panel.get_by_role('button', name='插入提纲').click()
            panel.get_by_role('button', name='填入歌曲想法').click()
            self.assertIn('配器', idea.input_value())
            panel.get_by_role('button', name='撤回填入').click()
            expect(idea).to_have_value('一场夏雨')
            page.keyboard.press('Escape')
            expect(panel).to_be_hidden()

            def team(action):
                page.locator('#os-mix-28 :is(#aec,#aec-session-host) [data-team="'+action+'"]:visible').click()

            # Director edits lyrics; the producer changes only confirmed instruments and BPM.
            team('open')
            expect(page.locator('#hookEdit')).to_have_value('')
            page.locator('#hookEdit').fill('夏雨落在左耳')
            team('pass')
            expect(page.locator('#sessionBox blockquote')).to_contain_text('夏雨落在左耳')
            page.locator('#sessionBox input[type=range]').press('End')
            team('layer0')
            layers = page.locator('#sessionBox .layerChoice [aria-pressed=true]').all_text_contents()
            team('words')
            expect(page.locator('#hookEdit')).to_have_value('夏雨落在左耳')
            team('pass')
            expect(page.locator('#sessionBox input[type=range]')).to_have_value('200')
            self.assertEqual(page.locator('#sessionBox .layerChoice [aria-pressed=true]').all_text_contents(), layers)
            team('setBand')
            expect(page.locator('#aec .bpmValue')).to_have_text('200 BPM')
            expect(page.locator('#lines')).to_have_value('夏雨落在左耳')
            expect(idea).to_have_value('一场夏雨')
            team('undo')
            expect(page.locator('#aec .bpmValue')).to_have_text('自动速度')

            page.locator('#aec .crewTabs').get_by_role('button',name='作品评审').click()
            team('open')
            choices = panel.locator('.gh-pick')
            expect(choices).to_have_count(1)
            expect(choices).to_contain_text('A 版')
            choices.filter(has_text='B 版').click()
            for version in 'AB':
                expect(panel.get_by_role('button', name='试听 ' + version + ' 版')).to_be_enabled()
            panel.locator('[data-mode=short]').click()
            panel.locator('[data-take=B] input').fill('7')
            handoff = panel.locator('[data-handoff=producer]')
            expect(handoff).to_be_disabled()
            panel.locator('[data-version=B]').click()
            panel.locator('.gh-handoff-note').fill('给人声留一点空间')
            panel.locator('[data-version=A]').click()
            expect(panel.locator('.gh-handoff-note')).to_have_value('')
            panel.locator('[data-version=B]').click()
            handoff.click()
            session = page.locator('#sessionBox')
            expect(session).to_contain_text('B 版 · 0:07 – 0:22')
            expect(session).to_contain_text('给人声留一点空间')
            session.locator('#revision').fill('副歌前空一拍')
            team('toFilm')
            expect(session).to_contain_text('副歌前空一拍')
            expect(session.locator('.sequence span')).to_have_text(['0:07 – 0:12','0:12 – 0:17','0:17 – 0:22'])
            team('template')
            session.locator('.shotEdit').last.fill('尾音落在空镜上')
            team('back')
            expect(session.locator('#revision')).to_have_value('副歌前空一拍')
            team('back')
            expect(panel.locator('.gh-handoff-note')).to_have_value('给人声留一点空间')
            handoff.click()
            team('toFilm')
            expect(session.locator('.shotEdit').last).to_have_value('尾音落在空镜上')
            team('saveShots')
            team('open')
            expect(session.locator('.shotEdit').first).to_have_value('环境远景，人物走入画面')
            page.keyboard.press('Escape')
            expect(idea).to_have_value('一场夏雨')
            page.locator('[data-studio-nav=create]:visible').first.click()
            page.locator('[data-create-mode=advanced]').click()
            page.locator('.studio-composer-tabs .gh-launch').click()
            expect(panel.locator('#gh-heading')).to_have_text('音乐制作人')
            page.keyboard.press('Escape')
            page.evaluate("window.osmanthusStudio.openDetails('B')")
            page.locator('.studio-detail-actions .gh-launch').click()
            expect(panel.locator('.gh-handoff-note')).to_have_value('给人声留一点空间')
            expect(panel.locator('.gh-handoff-scope')).to_contain_text('B 版')
            handoff.click()
            expect(session).to_be_visible()
            expect(session.locator('#revision')).to_have_value('副歌前空一拍')
            session.locator('#revision').fill('只留一声鼓')
            session.locator('[data-team=saveEdit]').click()
            page.locator('.gh-hub').click()
            panel.locator('.gh-resume').click()
            expect(session.locator('#revision')).to_have_value('只留一声鼓')
            page.keyboard.press('Escape')
            self.assertEqual(page.evaluate("window.osmanthusStudio.page"), 'detail')
            page.locator('.gh-hub').click()
            panel.locator('[data-gh-role=director]').click()
            panel.get_by_role('button', name='插入提纲').click()
            panel.get_by_role('button', name='填入歌曲想法').click()
            self.assertIn('配器', idea.input_value())
            browser.close()
            self.assertEqual(errors, [])


if __name__ == '__main__':
    unittest.main()
