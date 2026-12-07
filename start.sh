#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-18092}"
exec python3 -u server.py --host "$HOST" --port "$PORT" "$@"
