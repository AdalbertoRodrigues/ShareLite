#!/usr/bin/env bash
# LiveKit loads the TURN/TLS certificate only at startup. Caddy renews it
# (~every 60 days); this check restarts LiveKit only when the file changed.
# Installed as a daily cron job by setup-vps.sh.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$REPO_DIR/server/.env"
COMPOSE=(docker compose -f "$REPO_DIR/server/docker-compose.yml" --env-file "$ENV_FILE")
STATE_DIR=/var/lib/sharelite
STATE_FILE="$STATE_DIR/turn-cert.sha256"

domain="$(grep -E '^DOMAIN=' "$ENV_FILE" | tail -1 | cut -d= -f2-)"
cert="/data/caddy/certificates/acme-v02.api.letsencrypt.org-directory/$domain/$domain.crt"

current="$("${COMPOSE[@]}" exec -T caddy sha256sum "$cert" 2>/dev/null | awk '{print $1}' || true)"
if [[ -z "$current" ]]; then
  echo "$(date -Is) certificate not found yet ($cert); nothing to do."
  exit 0
fi

mkdir -p "$STATE_DIR"
previous="$(cat "$STATE_FILE" 2>/dev/null || true)"
if [[ "$current" == "$previous" ]]; then
  exit 0
fi

echo "$current" > "$STATE_FILE"
if [[ -n "$previous" ]]; then
  echo "$(date -Is) certificate renewed; restarting livekit."
  "${COMPOSE[@]}" restart livekit
else
  echo "$(date -Is) recorded initial certificate fingerprint."
fi
