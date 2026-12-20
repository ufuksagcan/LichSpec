#!/usr/bin/env bash
# LichSpec one-command install for Linux and macOS.
#
#   git clone --depth 1 https://github.com/ufuksagcan/LichSpec && cd LichSpec && ./install.sh
#
# Sets up a local Python environment (.venv) with the optional server's packages,
# starts LichSpec at http://localhost:8000 and opens it in the browser.
# The models and star catalogues are already in the repository, so nothing else is downloaded.
#
# Options:
#   --static     skip the Python packages and serve the static site only (same as the hosted site)
#   --no-open    do not open the browser
#   --no-start   install only, do not start LichSpec
#   PORT=8080 ./install.sh   use another port
set -euo pipefail

cd "$(dirname "$0")"

STATIC=0
OPEN=1
START=1
for arg in "$@"; do
  case "$arg" in
    --static)   STATIC=1 ;;
    --no-open)  OPEN=0 ;;
    --no-start) START=0 ;;
    -h|--help)  sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (see ./install.sh --help)" >&2; exit 2 ;;
  esac
done

say()  { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m  %s\n' "$*" >&2; }

# ---------------------------------------------------------------- Python
PY=""
for cand in python3 python; do
  if command -v "$cand" >/dev/null 2>&1 &&
     "$cand" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' 2>/dev/null; then
    PY="$cand"; break
  fi
done
if [ -z "$PY" ]; then
  echo "Python 3.9 or newer is needed: https://www.python.org/downloads/" >&2
  echo "  Ubuntu/Debian: sudo apt install python3 python3-venv" >&2
  echo "  Fedora:        sudo dnf install python3" >&2
  echo "  macOS:         brew install python" >&2
  exit 1
fi
say "Using $("$PY" --version 2>&1)"

# ---------------------------------------------------------------- packages
if [ "$STATIC" -eq 0 ]; then
  if [ ! -x .venv/bin/python ]; then
    say "Creating .venv"
    if ! "$PY" -m venv .venv; then
      rm -rf .venv
      warn "Could not create a virtual environment (on Ubuntu/Debian: sudo apt install python3-venv)."
      warn "Falling back to the static site, which needs no packages."
      STATIC=1
    fi
  fi
fi
if [ "$STATIC" -eq 0 ]; then
  say "Installing packages from server/requirements.txt"
  if .venv/bin/python -m pip install --disable-pip-version-check -q --upgrade pip &&
     .venv/bin/python -m pip install --disable-pip-version-check -q -r server/requirements.txt; then
    say "Packages installed"
  else
    warn "Installing the packages failed; falling back to the static site, which needs no packages."
    STATIC=1
  fi
fi

[ "$START" -eq 1 ] || { say "Installed. Start it with: .venv/bin/python server/app.py"; exit 0; }

# ---------------------------------------------------------------- start
PORT="${PORT:-8000}"
port_busy() { "$PY" -c 'import socket,sys; s=socket.socket(); sys.exit(0 if s.connect_ex(("127.0.0.1", int(sys.argv[1]))) == 0 else 1)' "$1"; }
tries=0
while port_busy "$PORT"; do
  tries=$((tries + 1))
  [ "$tries" -lt 20 ] || { echo "No free port found near ${PORT}; set one with PORT=..." >&2; exit 1; }
  PORT=$((PORT + 1))
done
URL="http://localhost:$PORT"

open_browser() {
  # wait until the site answers, then open it
  for _ in $(seq 1 60); do
    if "$PY" -c 'import sys,urllib.request; urllib.request.urlopen(sys.argv[1], timeout=1)' "$URL" 2>/dev/null; then
      if command -v open >/dev/null 2>&1 && [ "$(uname)" = Darwin ]; then open "$URL"
      elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1
      elif command -v wslview >/dev/null 2>&1; then wslview "$URL"
      fi
      return
    fi
    sleep 0.5
  done
}
[ "$OPEN" -eq 1 ] && open_browser &

echo
say "LichSpec is starting at $URL  (stop it with Ctrl+C)"
if [ "$STATIC" -eq 1 ]; then
  say "Static mode: everything runs in the browser, as on the hosted site"
  exec "$PY" -m http.server "$PORT" --bind 127.0.0.1 --directory web
else
  exec env PORT="$PORT" .venv/bin/python server/app.py
fi
