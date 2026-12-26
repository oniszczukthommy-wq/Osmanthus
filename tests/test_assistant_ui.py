"""Offline smoke test of the real Studio shell with synthetic songs."""
import unittest
from pathlib import Path
from urllib.parse import urlsplit

try:
    from playwright.sync_api import Error, expect, sync_playwright
except ImportError:
    sync_playwright = None

ROOT = Path(__file__).resolve().parents[1]
MUSIC = ROOT / 'music-workbench/validation/track-edit-e2e-20261024'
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
            base = MV if url.path.startswith('/guihua-assistant.') else MUSIC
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
            roles = page.locator('[data-studio-home] .gh-role')
            expect(roles).to_have_count(4)
            for title in ('创作总监', '音乐制作人', 'MV 导演', '作品评审'):
                expect(roles.filter(has_text=title)).to_be_visible()

            # Personalization survives reload. Style playback must remain separate
            # from the project and the action that selects a version for editing.
            page.locator('[data-paint=mint]').click()
            page.locator('.os-save').first.click()
            page.reload()
            expect(page.locator('html')).to_have_attribute('data-os-theme', 'mint')
            page.locator('.os-liked').click()
            expect(page.locator('.style-library-card:visible')).to_have_count(1)
            page.locator('[data-style-filter="全部"]').click()
            page.locator('.style-library-card:first-child .os-listen').click()
            expect(page.locator('.os-deck')).to_be_visible()
            page.get_by_role('button', name='下一段样曲').click()
            expect(page.locator('.os-listening strong')).to_have_text('城市民谣')
            self.assertEqual(page.evaluate('''Array.from(document.querySelectorAll('.style-library-audio'))
                .filter(a => !a.paused).length'''), 1)
            page.get_by_role('button', name='退出试听').click()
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

            roles.filter(has_text='作品评审').click()
            choices = panel.locator('.gh-pick')
            expect(choices).to_have_count(2)
            choices.filter(has_text='B 版').click()
            for version in 'AB':
                expect(panel.get_by_role('button', name='试听 ' + version + ' 版')).to_be_enabled()
            page.keyboard.press('Escape')
            page.locator('[data-studio-nav=create]:visible').first.click()
            page.locator('[data-create-mode=advanced]').click()
            page.locator('.studio-composer-tabs .gh-launch').click()
            expect(panel.locator('#gh-heading')).to_have_text('音乐制作人')
            browser.close()
            self.assertEqual(errors, [])


if __name__ == '__main__':
    unittest.main()
