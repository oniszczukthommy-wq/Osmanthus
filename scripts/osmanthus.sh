#!/usr/bin/env bash
# macOS / Linux. Only the first setup installs packages. Never source a user's .env as shell code.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
if [[ "$(uname -s)" == Darwin ]]; then
    export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
fi
export PYTHONUTF8=1 PYTHONIOENCODING=utf-8
action=${1:-start}
if (( $# )); then shift; fi
python=.venv/bin/python
requirements=music-workbench/requirements-core.txt
stamp=.venv/osmanthus-core.txt
launcher=music-workbench/tools/osmanthus_web.py

supported_python() {
    "$1" -c 'import sys; sys.exit(sys.version_info[:2] not in ((3, 11), (3, 12)))' >/dev/null 2>&1
}

install_core() {
    if [[ ! -x "$python" ]]; then
        local base=''
        for candidate in python3.12 python3.11 python3; do
            if command -v "$candidate" >/dev/null 2>&1 && supported_python "$candidate"; then
                base="$candidate"
                break
            fi
        done
        if [[ -z "$base" ]]; then
            echo '请先安装 Python 3.12 或 3.11 并加入 PATH。Linux 还需对应的 venv 包。' >&2
            exit 1
        fi
        "$base" -m venv .venv
    fi
    if ! supported_python "$python"; then
        echo '现有 .venv 不是 Python 3.11 或 3.12 环境。请在新目录解压并重新安装。' >&2
        exit 1
    fi
    "$python" -m pip install --disable-pip-version-check -r "$requirements"
    if [[ ! -e .env && ! -L .env ]]; then
        (umask 077; set -C; cat .env.example > .env)
    fi
    "$python" -X utf8 "$launcher" doctor
    cp "$requirements" "$stamp"
}

case "$action" in
    setup) install_core ;;
    start|verify)
        if [[ ! -x "$python" ]] || ! cmp -s "$requirements" "$stamp"; then
            install_core
        fi
        if [[ "$action" == verify ]]; then
            exec "$python" -X utf8 tests/test_portable_startup.py
        fi
        exec "$python" -X utf8 "$launcher" start "$@"
        ;;
    stop|status|doctor)
        if [[ ! -x "$python" ]]; then
            echo '未安装。请在仓库根目录执行 bash scripts/osmanthus.sh setup' >&2
            exit 1
        fi
        exec "$python" -X utf8 "$launcher" "$action"
        ;;
    *) echo '用法  bash scripts/osmanthus.sh [setup|start [--open]|status|verify|doctor|stop]' >&2; exit 2 ;;
esac
