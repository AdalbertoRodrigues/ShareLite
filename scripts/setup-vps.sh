#!/usr/bin/env bash
# Idempotent VPS bootstrap for ShareLite (Ubuntu 24.04).
#
#   sudo ./scripts/setup-vps.sh --domain share.example.duckdns.org --email you@example.com
#
# Safe to run again at any time: every step checks the current state first.
# Steps: swap (2 GB) -> sysctl -> Docker -> ufw -> server/.env + keys -> DNS check
#        -> docker compose up -> daily TURN certificate reload check.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVER_DIR="$REPO_DIR/server"
ENV_FILE="$SERVER_DIR/.env"
COMPOSE=(docker compose -f "$SERVER_DIR/docker-compose.yml" --env-file "$ENV_FILE")

# Ports (keep in sync with server/docker-compose.yml and README).
RTC_UDP_RANGE="50000:50100"

DOMAIN_ARG=""
EMAIL_ARG=""
SKIP_UP=0
NO_DOCKER=0

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[warn] %s\033[0m\n' "$*" >&2; }
die() { printf '\033[1;31m[error] %s\033[0m\n' "$*" >&2; exit 1; }

usage() {
  cat <<EOF
Usage: sudo $0 [--domain DOMAIN] [--email EMAIL] [--no-up] [--no-docker]
  --domain   public domain pointing to this VPS (stored in server/.env)
  --email    e-mail for Let's Encrypt (stored in server/.env)
  --no-up    configure the machine but do not start the stack
  --no-docker  systemd mode (README): skip Docker, the stack and its cron job
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN_ARG="${2:-}"; shift 2 ;;
    --email) EMAIL_ARG="${2:-}"; shift 2 ;;
    --no-up) SKIP_UP=1; shift ;;
    --no-docker) NO_DOCKER=1; SKIP_UP=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage; die "unknown argument: $1" ;;
  esac
done

[[ $EUID -eq 0 ]] || die "run as root (sudo)."
if ! grep -q 'ID=ubuntu' /etc/os-release; then
  warn "this script was written for Ubuntu 24.04; continuing anyway."
fi

# ---------------------------------------------------------------- swap ------
setup_swap() {
  log "Swap (2 GB)"
  if swapon --show=NAME --noheadings | grep -qx '/swapfile'; then
    echo "swapfile already active."
  else
    if [[ ! -f /swapfile ]]; then
      fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
      chmod 600 /swapfile
      mkswap /swapfile >/dev/null
    fi
    swapon /swapfile
    echo "swapfile enabled."
  fi
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
}

# -------------------------------------------------------------- sysctl ------
setup_sysctl() {
  log "Kernel tuning (swappiness, UDP buffers for WebRTC)"
  cat > /etc/sysctl.d/99-sharelite.conf <<'EOF'
# Managed by ShareLite setup-vps.sh
vm.swappiness = 10
# Larger UDP socket buffers reduce packet loss for 1080p60 video bursts.
net.core.rmem_max = 5000000
net.core.wmem_max = 5000000
EOF
  sysctl --quiet --system >/dev/null
  echo "applied /etc/sysctl.d/99-sharelite.conf"
}

# -------------------------------------------------------------- docker ------
setup_docker() {
  log "Docker"
  if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
    echo "docker $(docker --version | awk '{print $3}' | tr -d ,) with compose plugin already installed."
  else
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq
    apt-get install -y -qq ca-certificates curl gnupg >/dev/null
    install -m 0755 -d /etc/apt/keyrings
    if [[ ! -f /etc/apt/keyrings/docker.asc ]]; then
      curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
      chmod a+r /etc/apt/keyrings/docker.asc
    fi
    local codename
    codename="$(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")"
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $codename stable" \
      > /etc/apt/sources.list.d/docker.list
    apt-get update -qq
    apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
  fi
  systemctl enable --now docker >/dev/null
}

# ----------------------------------------------------------------- ufw ------
ssh_port() {
  local port
  port="$(sshd -T 2>/dev/null | awk '/^port / {print $2; exit}')"
  echo "${port:-22}"
}

setup_firewall() {
  log "Firewall (ufw)"
  command -v ufw >/dev/null || apt-get install -y -qq ufw >/dev/null
  local ssh
  ssh="$(ssh_port)"
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  # Never lock ourselves out: SSH first.
  ufw allow "$ssh/tcp" comment 'SSH' >/dev/null
  ufw allow 80/tcp comment 'Caddy HTTP (ACME challenge + redirect)' >/dev/null
  ufw allow 443/tcp comment 'Caddy HTTPS + LiveKit signaling (WSS)' >/dev/null
  ufw allow 443/udp comment 'LiveKit TURN/UDP' >/dev/null
  ufw allow 5349/tcp comment 'LiveKit TURN/TLS' >/dev/null
  ufw allow 7881/tcp comment 'LiveKit ICE/TCP fallback' >/dev/null
  ufw allow "$RTC_UDP_RANGE/udp" comment 'LiveKit WebRTC media (UDP)' >/dev/null
  ufw --force enable >/dev/null
  ufw status verbose | sed -n '1,40p'
}

# ---------------------------------------------------------------- .env ------
env_get() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true; }

env_set() {
  local key="$1" value="$2"
  if grep -qE "^$key=" "$ENV_FILE"; then
    sed -i "s|^$key=.*|$key=$value|" "$ENV_FILE"
  else
    echo "$key=$value" >> "$ENV_FILE"
  fi
}

setup_env() {
  log "Configuration (server/.env)"
  [[ -f "$ENV_FILE" ]] || { cp "$SERVER_DIR/.env.example" "$ENV_FILE"; chmod 600 "$ENV_FILE"; }

  local domain email
  domain="${DOMAIN_ARG:-$(env_get DOMAIN)}"
  email="${EMAIL_ARG:-$(env_get ACME_EMAIL)}"
  # Placeholders from server/.env.example count as "not configured".
  if [[ -z "$domain" || "$domain" == "sharelite.example.duckdns.org" ]]; then
    [[ -t 0 ]] || die "pass --domain (no TTY to ask)."
    read -rp "Domain pointing to this VPS (e.g. myshare.duckdns.org): " domain
  fi
  if [[ -z "$email" || "$email" == "you@example.com" ]]; then
    [[ -t 0 ]] || die "pass --email (no TTY to ask)."
    read -rp "E-mail for Let's Encrypt: " email
  fi
  [[ "$domain" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || die "invalid domain: $domain"
  [[ "$email" == *@* ]] || die "invalid e-mail: $email"
  env_set DOMAIN "$domain"
  env_set ACME_EMAIL "$email"

  # Generate SHARE_KEY / LiveKit credentials only if missing (never rotates here).
  if [[ $NO_DOCKER -eq 1 ]]; then
    command -v node >/dev/null || die "--no-docker needs Node.js >= 22.18 installed (see README)."
    node "$REPO_DIR/scripts/generate-key.ts" --env "$ENV_FILE" --quiet
  else
    docker run --rm -u "$(stat -c %u "$ENV_FILE"):$(stat -c %g "$ENV_FILE")" \
      -v "$REPO_DIR/scripts:/scripts:ro" -v "$SERVER_DIR:/server" \
      node:24.21.0-alpine node /scripts/generate-key.ts --env /server/.env --quiet
  fi
  chmod 600 "$ENV_FILE"
  echo "DOMAIN=$domain"
}

# ----------------------------------------------------------------- DNS ------
check_dns() {
  log "DNS check"
  local domain public resolved
  domain="$(env_get DOMAIN)"
  public="$(curl -4 -fsS --max-time 5 https://api.ipify.org || true)"
  resolved="$(getent ahostsv4 "$domain" | awk 'NR==1 {print $1}' || true)"
  echo "public IPv4 of this VPS: ${public:-unknown}"
  echo "$domain resolves to:     ${resolved:-nothing}"
  if [[ -n "$public" && "$public" != "$resolved" ]]; then
    warn "DNS for $domain does not point to this VPS yet. Let's Encrypt will fail until it does."
    warn "Fix the A record, wait for propagation, then run this script again."
  fi
}

# --------------------------------------------------------------- stack ------
start_stack() {
  log "Starting the stack (docker compose)"
  "${COMPOSE[@]}" up -d --build --remove-orphans
  "${COMPOSE[@]}" ps
}

# ----------------------------------------------------- TURN cert reload -----
setup_cert_reload() {
  log "Daily TURN certificate reload check"
  chmod +x "$REPO_DIR/scripts/reload-turn-cert.sh"
  cat > /etc/cron.d/sharelite-turn-cert <<EOF
# Managed by ShareLite setup-vps.sh: restarts LiveKit only when Caddy renewed the certificate.
SHELL=/bin/bash
15 5 * * * root $REPO_DIR/scripts/reload-turn-cert.sh >> /var/log/sharelite-turn-cert.log 2>&1
EOF
  chmod 644 /etc/cron.d/sharelite-turn-cert
  echo "installed /etc/cron.d/sharelite-turn-cert"
}

summary() {
  local domain
  domain="$(env_get DOMAIN)"
  log "Done"
  cat <<EOF
Server URL for the app:  https://$domain
Shared key for friends:  sudo grep ^SHARE_KEY= $ENV_FILE | cut -d= -f2-

Also open these ports in your PROVIDER's firewall panel (if it has one):
  TCP 80, 443, 5349, 7881     UDP 443, ${RTC_UDP_RANGE/:/-}

Check from OUTSIDE the VPS:  ./scripts/check-network.sh $domain
Logs:                        docker compose -f server/docker-compose.yml logs -f
EOF
}

setup_swap
setup_sysctl
[[ $NO_DOCKER -eq 1 ]] || setup_docker
setup_firewall
setup_env
check_dns
if [[ $SKIP_UP -eq 0 ]]; then
  start_stack
fi
[[ $NO_DOCKER -eq 1 ]] || setup_cert_reload
summary
