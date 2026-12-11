#!/bin/zsh
root="$(cd -- "$(dirname -- "$0")" && pwd)"
if [[ -n "${OSMANTHUS_MUSIC_DIR:-}" ]]; then
  exec python3 "$OSMANTHUS_MUSIC_DIR/tools/osmanthus_web.py" stop
fi
exec /bin/bash "$root/scripts/osmanthus.sh" stop
