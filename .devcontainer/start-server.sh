#!/usr/bin/env bash
# Starts ONE game server process (one world) in the background and makes port 2567 public if allowed.
set -u
cd "$(dirname "$0")/.."
for v in DATABASE_URL SESSION_SECRET HOST_ADMIN_KEY; do
  [ -n "${!v:-}" ] || { echo "[redline] missing Codespaces secret $v — add it, then rebuild/restart the codespace"; exit 0; }
done
pkill -f "apps/server/src/index.ts" 2>/dev/null || true
export NODE_ENV=production PORT=2567 TRUST_PROXY=true PUBLIC_WEB_ORIGIN="${PUBLIC_WEB_ORIGIN:-https://code-redline.vercel.app}"
# Venue Wi-Fi puts every phone behind ONE public IP: 60 joins/min per IP would refuse squads. Override if needed.
export JOIN_RATE_LIMIT="${JOIN_RATE_LIMIT:-600}"
# Secret answers derive from the seed. It is stored with the event when the event is FIRST created, so a random one
# here only matters for a new EVENT_NAME (existing events keep their stored seed across restarts).
export EVENT_SEED="${EVENT_SEED:-$(od -An -N7 -tu8 /dev/urandom | tr -dc 0-9)}"
# The event name is remembered (outside the repo) so a restart can never silently switch back to another event.
STATE="$HOME/.redline"; mkdir -p "$STATE"
if [ -n "${EVENT_NAME:-}" ]; then printf '%s' "$EVENT_NAME" > "$STATE/event-name"
elif [ -s "$STATE/event-name" ]; then EVENT_NAME="$(cat "$STATE/event-name")"; fi
[ -n "${EVENT_NAME:-}" ] && export EVENT_NAME && echo "[redline] event name: $EVENT_NAME"
# The city (MAP=chennai | coimbatore) is remembered PER EVENT NAME, so a restart keeps the event on its own map.
# The server refuses to start an existing event on a different map.
MAPFILE="$STATE/map-$(printf '%s' "${EVENT_NAME:-default}" | tr -c 'A-Za-z0-9' '_')"
if [ -n "${MAP:-}" ]; then printf '%s' "$MAP" > "$MAPFILE"
elif [ -s "$MAPFILE" ]; then MAP="$(cat "$MAPFILE")"; fi
export MAP="${MAP:-chennai}"; echo "[redline] map: $MAP"
nohup node_modules/.bin/tsx apps/server/src/index.ts > /tmp/redline-server.log 2>&1 &
for i in $(seq 1 60); do curl -fsS http://127.0.0.1:2567/api/health >/dev/null 2>&1 && break; sleep 1; done
grep -E "\[server\]|Error" /tmp/redline-server.log | head -5
# Public port so phones can connect (may need the Ports tab instead if the codespace token lacks permission).
[ -n "${CODESPACE_NAME:-}" ] && gh codespace ports visibility 2567:public -c "$CODESPACE_NAME" >/dev/null 2>&1 && echo "[redline] port 2567 is public"
echo "[redline] server URL: https://${CODESPACE_NAME:-<codespace>}-2567.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
