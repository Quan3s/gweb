#!/usr/bin/env bash
# Container entrypoint. Honours PORT (Railway) and starts a virtual display when needed.
set -euo pipefail

HOST="${GWEB_HOST:-0.0.0.0}"
PORT="${PORT:-${GWEB_PORT:-8077}}"
ARGS=(--host "$HOST" --port "$PORT")

if [ -z "${DISPLAY:-}" ] && command -v Xvfb >/dev/null 2>&1; then
  export DISPLAY=:99
  Xvfb :99 -screen 0 1400x900x24 -nolisten tcp >/tmp/xvfb.log 2>&1 &
  for _ in $(seq 1 50); do
    [ -S /tmp/.X11-unix/X99 ] && break
    sleep 0.1
  done
fi

exec python server.py "${ARGS[@]}"
