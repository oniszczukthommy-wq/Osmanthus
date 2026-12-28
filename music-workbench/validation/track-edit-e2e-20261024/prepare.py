"""Backward-compatible script entry point. Source lives in services/music."""
from pathlib import Path
import runpy
import sys

if __name__ == '__main__':
    code = Path(__file__).resolve().parents[3] / 'services' / 'music'
    sys.path.insert(0, str(code))
    runpy.run_path(str(code / Path(__file__).name), run_name='__main__')
