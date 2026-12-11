#!/bin/zsh
root="$(cd -- "$(dirname -- "$0")" && pwd)"
if [[ -n "${OSMANTHUS_MUSIC_DIR:-}" ]]; then
  exec python3 "$OSMANTHUS_MUSIC_DIR/tools/osmanthus_web.py" start --open
fi
if ! /bin/bash "$root/scripts/osmanthus.sh" start --open; then
  echo "启动未完成，请查看上面的提示和 README.md。按回车关闭。"
  if [[ -t 0 ]]; then read; fi
  exit 1
fi
