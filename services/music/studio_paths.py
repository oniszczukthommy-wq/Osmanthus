"""Installed code and read-only assets are independent of the writable song library."""
from pathlib import Path
import os

CODE = Path(__file__).resolve().parent
INSTALL = CODE.parents[1]
WEB = INSTALL / 'apps' / 'music-studio'
MUSIC_AGENTS = INSTALL / 'agents' / 'music'
TRANSCRIPTION = CODE.parent / 'transcription'
WORKBENCH = INSTALL / 'music-workbench'
VALIDATION = WORKBENCH / 'validation'
# Existing installations keep their projects, queue, shares and optional models in place.
LEGACY = VALIDATION / 'track-edit-e2e-20261024'


def data_root():
    return Path(os.environ.get('MUSIC_WORKBENCH_ROOT') or LEGACY).resolve()
