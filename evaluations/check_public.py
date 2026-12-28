"""Check the public checkout and listening room offline, without any API keys."""
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / 'examples'


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def check_link(source, href):
    url = urlsplit(href)
    if url.scheme or url.netloc or not url.path:
        return
    target = (source.parent / unquote(url.path)).resolve()
    require(target.is_relative_to(ROOT) and target.exists(),
            f'{source.relative_to(ROOT)} -> {href} does not resolve in this checkout')


class DemoSources(HTMLParser):
    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key in ('href', 'src') and value:
                check_link(EXAMPLES / 'index.html', value)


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
    for name in ('arrange', 'studio', 'timeline', 'director'):
        require((EXAMPLES / 'media' / (name + '.png')).read_bytes().startswith(b'\x89PNG\r\n\x1a\n'),
                f'Missing screenshot: {name}')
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
    a = probe('original.mp3', {'audio': 'mp3'})
    b = probe('radio.mp3', {'audio': 'mp3'})
    film = probe('beat-mv.mp4', {'video': 'h264', 'audio': 'aac'})
    require(abs(a - 13.52) < .09 and abs((b - a) - .72) < .06 and abs(film - a) < .10,
            f'Unexpected A/B edit points or MP4 length: {a}, {b}, {film}')
    print(f'Audio A {a:.2f}s, audio B {b:.2f}s, MP4 {film:.2f}s OK')


if __name__ == '__main__':
    check_docs()
    check_media()
