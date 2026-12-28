"""Check the music editor's shared assistant assets without starting either service."""
import io
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from test_media_paths import handler_class
from studio_paths import WEB


CODE = Path(__file__).resolve().parent
ASSETS = ('guihua-assistant.css', 'guihua-assistant.js')


class AssistantRouteTests(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop('OSMANTHUS_MV_DIR', None)
        folder = tempfile.TemporaryDirectory(prefix='Osmanthus assets ')
        self.addCleanup(folder.cleanup)
        self.install = Path(folder.name).resolve()
        self.handler = handler_class(self.install / 'separate-data')
        # The existing isolated handler extracts the real GET and serve methods via AST.
        self.handler.do_GET.__globals__['__file__'] = str(
            self.install / 'services' / CODE.name / 'server.py')

    def assert_asset_paths(self, directory):
        for name in ASSETS:
            with self.subTest(asset=name, directory=directory):
                request = SimpleNamespace(path='/' + name + '?v=2', serve=lambda path: path)
                self.assertEqual(self.handler.do_GET(request), directory / 'public' / name)

    def test_layouts_and_explicit_override(self):
        legacy = self.install / 'ai video' / 'mv-studio'
        legacy.mkdir(parents=True)
        self.assert_asset_paths(legacy)

        default = self.install / 'mv-studio'
        default.mkdir()
        self.assert_asset_paths(default)

        os.environ['OSMANTHUS_MV_DIR'] = '视频 工具/mv'
        self.assert_asset_paths(self.install / '视频 工具/mv')
        external = self.install.parent / 'external-mv'
        os.environ['OSMANTHUS_MV_DIR'] = str(external)
        self.assert_asset_paths(external)

    def test_only_assistant_assets_are_exposed(self):
        for route in ('/guihua-assistant.js.map', '/guihua-assistant.css/other', '/other.js'):
            with self.subTest(route=route):
                request = SimpleNamespace(path=route, json=lambda status, body: status)
                self.assertEqual(self.handler.do_GET(request), 404)

    def test_missing_override_does_not_serve_another_installation(self):
        self.handler.do_GET.__globals__['__file__'] = str(CODE / 'server.py')
        os.environ['OSMANTHUS_MV_DIR'] = str(self.install / 'missing')
        for name in ASSETS:
            request = SimpleNamespace(path='/' + name, json=lambda status, body: status)
            request.serve = lambda path: self.handler.serve(request, path)
            self.assertEqual(self.handler.do_GET(request), 404)

    def test_packaged_assets_and_rebuild_hooks(self):
        self.handler.do_GET.__globals__['__file__'] = str(CODE / 'server.py')
        for name in ASSETS:
            with self.subTest(asset=name):
                body = io.BytesIO()
                headers = {}
                def sendall(data):
                    body.write(data)

                request = SimpleNamespace(
                    path='/' + name, headers={}, send_response=lambda code: self.assertEqual(code, 200),
                    send_header=headers.__setitem__, end_headers=lambda: None,
                    connection=SimpleNamespace(sendall=sendall))
                request.serve = lambda path: self.handler.serve(request, path)
                self.handler.do_GET(request)
                self.assertGreater(len(body.getvalue()), 0)
                self.assertEqual(int(headers['Content-Length']), len(body.getvalue()))
                self.assertIn(headers['Content-Type'], ('text/css',) if name.endswith('.css')
                              else ('text/javascript', 'application/javascript'))
                for filename in ('studio.html', 'studio_build.py'):
                    base = WEB if filename.endswith('.html') else CODE
                    source = (base / filename).read_text(encoding='utf-8')
                    self.assertEqual(source.count('/' + name), 1, filename)


if __name__ == '__main__':
    unittest.main()
