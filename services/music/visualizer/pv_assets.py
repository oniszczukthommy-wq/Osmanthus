"""Local lyric video assets shared by the studio and standalone visualizer."""

PV_ASSETS = {
    "/lyric-pv.js": "text/javascript; charset=utf-8",
    "/lyric-pv.css": "text/css; charset=utf-8",
    "/jizura.html": "text/html; charset=utf-8",
    "/jizura-LICENSE.txt": "text/plain; charset=utf-8",
}

# The embedded renderer is self-contained. Song data arrives from its host,
# never through network requests from the renderer.
JIZURA_CSP = (
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
    "img-src data: blob:; font-src data: blob:; media-src data: blob:; "
    "worker-src blob:; connect-src blob: data:; frame-ancestors 'self'; "
    "base-uri 'none'; form-action 'none'"
)
