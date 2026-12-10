#!/usr/bin/env bash
# Serves the built ./site at http://localhost:8080 (or the port given as the first argument).
# Run ./scripts/build.sh first.
set -euo pipefail
cd "$(dirname "$0")/.."

PORT=${1:-8080}
if [ ! -f site/app/index.html ]; then
  echo "No ./site yet. Build it first with: ./scripts/build.sh" >&2
  exit 1
fi
echo "GoCoder at http://localhost:$PORT/app/  (Ctrl+C to stop)"
cd site && exec python3 -m http.server "$PORT" --bind 127.0.0.1
