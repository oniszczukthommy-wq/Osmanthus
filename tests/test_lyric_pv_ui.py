"""Exercise the offline lyric PV editor, including its sandboxed renderer."""
import io
import json
import math
import struct
import unittest
import wave
from pathlib import Path
from urllib.parse import urlsplit

try:
    from playwright.sync_api import Error, expect, sync_playwright
except ImportError:
    sync_playwright = None

MUSIC = Path(__file__).resolve().parents[1] / 'apps/music-studio'
PAGE = """<!doctype html><meta charset="utf-8"><button>文字 PV</button>
<script type="module">
import {openLyricPV} from '/lyric-pv.js';
document.querySelector('button').onclick = () => openLyricPV({
  title:'晚风', artist:'桂花', audio:'/tone.wav', lines:[
    {text:'晚风吹过桂花树',start:0,end:1}, {text:'月光落在窗前',start:1,end:2.5}
  ]
});
</script>"""


def tone():
    wav = io.BytesIO()
    with wave.open(wav, 'wb') as audio:
        audio.setparams((1, 2, 16000, 0, 'NONE', ''))
        audio.writeframes(b''.join(struct.pack('<h', int(9000 * math.sin(2 * math.pi * 440 * i / 16000)))
                                   for i in range(40000)))
    return wav.getvalue()


@unittest.skipUnless(sync_playwright, 'Playwright is optional')
class LyricPVUI(unittest.TestCase):
    def test_edit_and_export(self):
        errors = []

        def route(r):
            url = urlsplit(r.request.url)
            if url.netloc == 'studio.test' and r.request.method == 'GET':
                if url.path == '/':
                    return r.fulfill(body=PAGE, content_type='text/html; charset=utf-8')
                if url.path == '/tone.wav':
                    return r.fulfill(body=tone(), content_type='audio/wav')
                if url.path in ('/lyric-pv.js', '/lyric-pv.css', '/jizura.html'):
                    base = MUSIC.parents[1] / 'agents/music' if url.path.startswith('/aec-ensemble.') else MUSIC
                    return r.fulfill(path=base / url.path[1:])
            errors.append(r.request.url)
            return r.abort()

        with sync_playwright() as pw:
            for channel in (None, 'chrome'):
                try:
                    browser = pw.chromium.launch(headless=True, channel=channel, args=['--mute-audio'])
                    break
                except Error as exc:
                    if "Executable doesn't exist" not in str(exc) and 'not found' not in str(exc):
                        raise
            else:
                self.skipTest('Chromium or Chrome is required')
            # Playwright's service worker shim reads a forbidden property in sandboxed frames.
            ctx = browser.new_context(offline=True, reduced_motion='reduce')
            ctx.route('**/*', route)
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.set_default_timeout(10000)
            page.goto('https://studio.test/')
            page.get_by_role('button', name='文字 PV').click()
            expect(page.locator('[data-row]')).to_have_count(2)
            page.wait_for_function("""() => {
              const imgs = [...document.querySelectorAll('[data-pv=style] img')];
              return imgs.length === 27 && imgs.every(i => i.complete && i.naturalWidth > 0);
            }""")
            frame = page.frame(url='https://studio.test/jizura.html')
            self.assertIsNotNone(frame)
            self.assertTrue(frame.evaluate("""() => {
              const c = document.querySelector('canvas');
              return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(x => x);
            }"""))

            def project():
                with page.expect_download() as download:
                    page.locator('[data-pv=project]').click()
                return json.loads(download.value.path().read_text(encoding='utf-8'))

            row = page.locator('[data-row="0"]')
            lock, roll = row.locator('[data-pv=lock]'), row.locator('[data-pv=roll]')
            lock.click()
            expect(lock).to_have_attribute('aria-pressed', 'true')
            expect(roll).to_be_disabled()
            snapshot = project()['overrides']['0']['lockedCuts']
            self.assertTrue(snapshot)
            page.locator('[data-pv=shuffle]').click()
            self.assertEqual(project()['overrides']['0']['lockedCuts'], snapshot)
            lock.click()
            expect(lock).to_have_attribute('aria-pressed', 'false')
            roll.click()
            row.locator('[data-pv=edit]').click()
            row.locator('input').fill('晚风吹过/桂花树')
            row.locator('[data-pv=ok]').click()
            lyric = row.locator('[data-pv=line] span')
            expect(lyric).to_have_text('晚风吹过/桂花树')
            page.locator('[data-pv=undo]').click()
            expect(lyric).to_have_text('晚风吹过桂花树')
            page.locator('[data-pv=redo]').click()
            saved = project()
            self.assertEqual((saved['title'], saved['artist']), ('晚风', '桂花'))
            self.assertIn('晚风吹过/桂花树', saved['lyrics'])
            first = saved['overrides']['0']
            self.assertEqual((first['lock'], first['reroll'], first['cuts']), (False, 1, 2))
            page.locator('[data-pv=from]').select_option('1')
            expect(page.locator('[data-row="1"] time')).to_have_text('00:00')
            page.locator('[data-pv=from]').select_option('-1')
            expect(page.locator('[data-row="1"] time')).to_have_text('00:01')

            with self.subTest('one-second MP4 with audio'):
                if not frame.evaluate("""async () => !!(await J.pickAudioCodec(48000, 1))
                    && !!(await J.pickVideoCodec(1280, 720, 30, J.videoBitrate(1280, 720, 30, 'high')))"""):
                    self.skipTest('No supported audio/video encoder pair')
                page.locator('[data-pv=to]').select_option('0')
                page.locator('[data-pv=res]').select_option('720')
                with page.expect_download(timeout=30000) as movie:
                    page.locator('[data-pv=export]').click()
                data = movie.value.path().read_bytes()
                self.assertEqual(data[4:8], b'ftyp')
                self.assertIn(b'vide', data)
                self.assertIn(b'soun', data)
                # Movie header time scale and duration (version 0 or 1).
                header = data.index(b'mvhd') + 4
                wide = data[header] == 1
                scale, duration = struct.unpack_from('>IQ' if wide else '>II', data, header + (20 if wide else 12))
                self.assertAlmostEqual(duration / scale, 1, delta=.08)

            page.locator('[data-pv=close]').click()
            expect(page.locator('#lyric-pv')).to_have_count(0)
            self.assertEqual(errors, [])
            browser.close()


if __name__ == '__main__':
    unittest.main()
