"""Check the public checkout and listening room offline, without any API keys."""
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / 'examples'
VIDEO_EXTENSIONS = {'.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi', '.gif'}


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def check_link(source, href):
    url = urlsplit(href)
    require(Path(unquote(url.path)).suffix.lower() not in VIDEO_EXTENSIONS,
            f'{source.relative_to(ROOT)}: remove the video or animated preview link')
    if url.scheme or url.netloc or not url.path:
        return
    target = (source.parent / unquote(url.path)).resolve()
    require(target.is_relative_to(ROOT) and target.exists(),
            f'{source.relative_to(ROOT)} -> {href} does not resolve in this checkout')


class DemoSources(HTMLParser):
    def handle_starttag(self, tag, attrs):
        require(tag != 'video', 'Keep the listening room audio-only')
        for key, value in attrs:
            if key in ('href', 'src') and value:
                check_link(EXAMPLES / 'index.html', value)
            if key == 'data-shot':
                check_link(EXAMPLES / 'index.html', f'media/{value}.png')


def check_docs():
    docs = list(ROOT.glob('*.md')) + list((ROOT / 'docs').rglob('*.md'))
    for folder in ('agents', 'examples', 'evaluations', 'music-workbench', 'mv-studio', 'video-score'):
        docs.append(ROOT / folder / 'README.md')
    for pattern in ('music-workbench/tools/*.md', 'music-workbench/validation/*/README.md',
                    'mv-studio/GUIDED-MV.md', 'mv-studio/docs/*.md',
                    'services/music/resources/*/README.md', 'apps/music-studio/assets/*/CREDITS.md'):
        docs.extend(ROOT.glob(pattern))
    for source in docs:
        text = source.read_text(encoding='utf-8')
        prose = re.sub(r'```.*?```', '', text, flags=re.S)
        for link in re.findall(r'\[[^\]\n]*\]\(([^)\s]+)\)', prose):
            check_link(source, link)
    manifest = json.loads((ROOT / 'docs/PUBLIC-SOURCE-MANIFEST.json').read_text(encoding='utf-8'))
    for path in manifest['entry_points'].values():
        require((ROOT / path).is_file(), f'Missing source entry: {path}')
    DemoSources().feed((EXAMPLES / 'index.html').read_text(encoding='utf-8'))
    print(f'{len(docs)} documents, {len(manifest["entry_points"])} public entry points and demo assets OK')


def probe(name, kinds):
    path = EXAMPLES / 'media' / name
    raw = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries',
                                   'stream=codec_type,codec_name:format=duration', '-of', 'json', str(path)])
    info = json.loads(raw)
    actual = {item['codec_type']: item['codec_name'] for item in info['streams']}
    require(actual == kinds, f'{path.name}: expected {kinds}, found {actual}')
    return float(info['format']['duration'])


def check_media():
    # Only inspect published paths. Never traverse a user's working media library.
    if (ROOT / '.git').exists():
        files = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).decode().split('\0')
        forbidden = VIDEO_EXTENSIONS | {'.sqlite', '.sqlite3', '.db'}
        require(not any(Path(name).suffix.lower() in forbidden for name in files),
                'Remove tracked video, animated previews or project databases before publishing')
    screenshots = {'examples/media/arrange.png', 'examples/media/studio.png', 'docs/media/listen.png'}
    approved = screenshots | {'examples/media/original.mp3', 'examples/media/radio.mp3'}
    actual = {path.relative_to(ROOT).as_posix() for folder in ('examples/media', 'docs/media')
              for path in (ROOT / folder).rglob('*') if path.is_file() and path.name != '.DS_Store'}
    require(actual == approved, f'Check the public media list: {sorted(actual ^ approved)}')
    for name in screenshots:
        require((ROOT / name).read_bytes().startswith(b'\x89PNG\r\n\x1a\n'), f'Invalid screenshot: {name}')
    a = probe('original.mp3', {'audio': 'mp3'})
    b = probe('radio.mp3', {'audio': 'mp3'})
    require(abs(a - 13.52) < .09 and abs((b - a) - .72) < .06,
            f'Unexpected A/B edit points: {a}, {b}')
    print(f'Audio A {a:.2f}s, audio B {b:.2f}s, public media list OK')


if __name__ == '__main__':
    check_docs()
    check_media()
