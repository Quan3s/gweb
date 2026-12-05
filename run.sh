#!/usr/bin/env bash
# gweb launcher — sets up venv on first run, starts the UI server.
# Uses Xvfb automatically when there is no display.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -x .venv/bin/python ]; then
  echo "first run — creating venv"
  python3 -m venv .venv
  .venv/bin/pip install -q -r requirements.txt
  .venv/bin/python -m playwright install chromium
fi

HOST="${GWEB_HOST:-127.0.0.1}"
PORT="${GWEB_PORT:-${PORT:-8077}}"

if [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
  if ! command -v xvfb-run >/dev/null 2>&1; then
    echo "no display and no xvfb-run — install xvfb: sudo apt install xvfb" >&2
    exit 1
  fi
  exec xvfb-run -a -s "-screen 0 1400x900x24" \
    .venv/bin/python server.py --host "$HOST" --port "$PORT" "$@"
fi

exec .venv/bin/python server.py --host "$HOST" --port "$PORT" "$@"
