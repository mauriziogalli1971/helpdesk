#!/usr/bin/env bash
# Tunnels the Vite dev server (:5173) through ngrok, started by `npm run dev`.
# The tunnel URL is the ngrok origin listed in EXTRA_TRUSTED_ORIGINS (apps/api/.env),
# so Better Auth trusts it. Skips (without stopping the other dev processes) when
# ngrok isn't installed, no ngrok origin is configured, or NGROK=0.
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ "${NGROK:-1}" == "0" ]]; then
  echo "ngrok disabled (NGROK=0)"
  exit 0
fi

if ! command -v ngrok >/dev/null 2>&1; then
  echo "ngrok not installed, skipping the tunnel"
  exit 0
fi

url=$(grep -E '^EXTRA_TRUSTED_ORIGINS=' apps/api/.env 2>/dev/null |
  sed -E 's/^EXTRA_TRUSTED_ORIGINS=//; s/["'\'']//g' | tr ',' '\n' |
  sed -E 's/^[[:space:]]+|[[:space:]]+$//g' | grep -E '^https://[^/]+\.ngrok-free\.dev/?$' | head -n 1 || true)

if [[ -z "$url" ]]; then
  echo "no ngrok URL in EXTRA_TRUSTED_ORIGINS (apps/api/.env), skipping the tunnel"
  exit 0
fi

# The tunnel only runs while the apps do:
# - it starts once the web dev server and the API (through Vite's /api proxy) answer,
#   so it never serves a 502 page while they are still starting;
# - it stops when they stop answering (FAILURES_TO_STOP checks in a row, so a
#   tsx/Vite watch restart doesn't drop it) and starts again when they're back;
# - it stops when `npm run dev` stops (signal, or this script's parent exits).
WEB_PORT=${WEB_PORT:-5173}
CHECK_INTERVAL=${CHECK_INTERVAL:-2}
FAILURES_TO_STOP=5
parent=$PPID
ngrok_pid=

apps_up() {
  curl -fsS --max-time 5 -o /dev/null http://localhost:$WEB_PORT/ 2>/dev/null &&
    curl -fsS --max-time 5 -o /dev/null http://localhost:$WEB_PORT/api/health 2>/dev/null
}

parent_alive() {
  kill -0 "$parent" 2>/dev/null
}

stop_tunnel() {
  if [[ -n "$ngrok_pid" ]]; then
    kill "$ngrok_pid" 2>/dev/null || true
    wait "$ngrok_pid" 2>/dev/null || true
    ngrok_pid=
    echo "tunnel stopped"
  fi
}

trap 'stop_tunnel; exit 0' INT TERM HUP
trap stop_tunnel EXIT

while parent_alive; do
  echo "waiting for the web (:$WEB_PORT) and API dev servers..."
  until apps_up; do
    parent_alive || exit 0
    sleep "$CHECK_INTERVAL"
  done

  echo "tunnel: ${url%/} -> http://localhost:$WEB_PORT"
  ngrok http "$WEB_PORT" --url "${url%/}" --log stdout --log-level warn &
  ngrok_pid=$!

  failures=0
  while ((failures < FAILURES_TO_STOP)); do
    sleep "$CHECK_INTERVAL"
    parent_alive || exit 0
    if ! kill -0 "$ngrok_pid" 2>/dev/null; then
      wait "$ngrok_pid" 2>/dev/null && code=0 || code=$?
      ngrok_pid=
      echo "ngrok exited (code $code), not restarting"
      exit 0
    fi
    if apps_up; then failures=0; else failures=$((failures + 1)); fi
  done

  echo "dev servers stopped answering"
  stop_tunnel
done
