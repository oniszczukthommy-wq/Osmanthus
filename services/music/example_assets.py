"""The standalone listening room is also available to an empty workbench."""
from studio_paths import INSTALL

EXAMPLES = INSTALL / 'examples'
ASSETS = {
    '/examples/' + name: EXAMPLES / name
    for name in (
        'index.html', 'studio.css', 'demo.js',
        'media/arrange.png', 'media/studio.png',
        'media/original.mp3', 'media/radio.mp3',
    )
}
