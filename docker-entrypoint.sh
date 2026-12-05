#!/usr/bin/env bash
# Container entrypoint. Honours PORT (Railway) and runs under Xvfb when no display.
set -euo pipefail

HOST="${GWEB_HOST:-0.0.0.0}"
PORT="${PORT:-${GWEB_PORT:-8077}}"
ARGS=(--host "$HOST" --port "$PORT")

if [ -z "${DISPLAY:-}" ] && command -v xvfb-run >/dev/null 2>&1; then
  exec xvfb-run -a -s "-screen 0 1400x900x24" python server.py "${ARGS[@]}"
fi

exec python server.py "${ARGS[@]}"
