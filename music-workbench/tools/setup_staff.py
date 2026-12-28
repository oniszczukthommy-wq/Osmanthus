"""Install the local CPU transcription worker, or check it without network access.

    python3.12 tools/setup_staff.py
    python3.12 tools/setup_staff.py --models-only --from-dir /path/to/onnx
    python3.12 tools/setup_staff.py --check

Only the two pinned model files are copied from --from-dir. Dependencies use
pip unless --models-only or --check is selected. No song data is accessed.
"""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.request import urlopen
from zipfile import BadZipFile, ZipFile


ROOT = Path(__file__).resolve().parents[1]
REQUIREMENTS = ROOT / 'requirements-staff.txt'
ENV = ROOT / '.local' / 'staff-env'
PYTHON = ENV / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
MODELS = Path(os.getenv('OSMANTHUS_STAFF_MODELS') or ROOT / '.local' / 'staff-models')
PITCH = 'nmp.onnx'
MDX = 'UVR-MDX-NET-Inst_HQ_3.onnx'
MDX_URL = 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/' + MDX
WEIGHTS = {
    PITCH: (230444, '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec'),
    MDX: (66759214, '317554b07fe1ea5279a77f2b1520a41ea4b93432560c4ffd08792c30fddf9adc'),
}


def valid(path):
    size, digest = WEIGHTS[path.name]
    if not path.is_file() or path.stat().st_size != size:
        return False
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest() == digest


def pip(python, *args):
    subprocess.run([python, '-m', 'pip', '--disable-pip-version-check', '--no-input',
                    *args, '--only-binary=:all:'], check=True, timeout=900)


def download(python, path):
    if path.name == PITCH:
        pip(python, 'download', '--no-deps', '--dest', path.parent, 'basic-pitch==0.4.0')
        wheel, = path.parent.glob('basic_pitch-0.4.0-*.whl')
        with ZipFile(wheel) as archive:
            info = archive.getinfo('basic_pitch/saved_models/icassp_2022/nmp.onnx')
            if info.file_size != WEIGHTS[PITCH][0]:
                raise ValueError('Basic Pitch 模型大小不符')
            path.write_bytes(archive.read(info))
    else:
        with urlopen(MDX_URL, timeout=90) as source, path.open('xb') as out:
            left = WEIGHTS[MDX][0] + 1
            while left and (chunk := source.read(min(left, 1024 * 1024))):
                out.write(chunk)
                left -= len(chunk)


def install_models(python, source):
    MODELS.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=MODELS) as temp:
        staged = []
        for name in WEIGHTS:
            if source is None and valid(MODELS / name):
                continue
            path = Path(temp) / name
            if source is None:
                download(python, path)
            else:
                if not valid(source / name):
                    raise ValueError(f'模型缺失或校验失败 {source / name}')
                shutil.copyfile(source / name, path)
            if not valid(path):
                raise ValueError(f'模型 SHA-256 校验失败 {name}')
            staged.append(path)
        for path in staged:
            path.replace(MODELS / path.name)


CHECK_ENV = """
import sys
from importlib.metadata import version
from pathlib import Path
if sys.version_info[:2] != (3, 12):
    sys.exit('转谱环境需要 Python 3.12')
for line in Path(sys.argv[1]).read_text(encoding='utf-8').splitlines():
    if '==' in line:
        name, required = line.split('==')
        if version(name) != required:
            sys.exit(f'请安装 {line}')
import mido, numpy, onnxruntime, PIL.Image, resvg_py, scipy.signal, soundfile, verovio
for path in sys.argv[2:]:
    onnxruntime.InferenceSession(path, providers=['CPUExecutionProvider'])
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--from-dir', type=Path, help='使用已有 nmp.onnx 和 UVR-MDX-NET-Inst_HQ_3.onnx')
    parser.add_argument('--models-only', action='store_true', help='仅安装或校验两个模型')
    parser.add_argument('--check', action='store_true', help='离线检查，跳过下载与安装')
    args = parser.parse_args()
    python = sys.executable if args.models_only else PYTHON
    folder = MODELS
    if args.check:
        folder = args.from_dir or MODELS
        python = os.getenv('OSMANTHUS_STAFF_PYTHON') or PYTHON
    else:
        if not args.models_only:
            if sys.version_info[:2] != (3, 12):
                parser.error('请使用 Python 3.12 安装本机转谱环境')
            subprocess.run([sys.executable, '-m', 'venv', ENV], check=True, timeout=120)
            pip(python, 'install', '-r', REQUIREMENTS)
        install_models(python, args.from_dir)
    for name in WEIGHTS:
        if not valid(folder / name):
            raise ValueError(f'模型缺失或 SHA-256 校验失败 {folder / name}')
        print(f'{name} SHA-256 OK', flush=True)
    if not args.models_only:
        subprocess.run([python, '-I', '-B', '-X', 'utf8', '-c', CHECK_ENV, REQUIREMENTS,
                        *(folder / name for name in WEIGHTS)], check=True, timeout=90)
        encoder = os.getenv('FFMPEG_BIN') or 'ffmpeg'
        subprocess.run([encoder, '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc',
                        '-t', '0.1', '-c:a', 'libmp3lame', '-f', 'null', '-'], check=True, timeout=20)
        print('本机转谱环境检查通过')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, BadZipFile, KeyError, subprocess.SubprocessError) as exc:
        sys.exit(f'转谱环境检查或安装失败 {exc}')
