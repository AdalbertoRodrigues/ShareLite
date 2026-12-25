#!/usr/bin/env bash
# Checks from OUTSIDE the VPS that every port ShareLite needs is reachable.
# Works on Linux, macOS and Git Bash on Windows (needs bash, curl, openssl).
#
#   ./scripts/check-network.sh share.example.duckdns.org
#   ./scripts/check-network.sh share.example.duckdns.org --ssh root@share.example.duckdns.org
#
# Without --ssh the WebRTC media range (UDP 50000-50100) cannot be probed,
# because LiveKit only answers authenticated ICE packets there. With --ssh the
# script starts a temporary UDP echo on a few ports of that range on the VPS
# (python3, ports must be idle, i.e. nobody connected) and probes it.
set -uo pipefail

DOMAIN="${1:-}"
SSH_TARGET=""
if [[ "${2:-}" == "--ssh" ]]; then SSH_TARGET="${3:-}"; fi
[[ -n "$DOMAIN" ]] || { echo "usage: $0 <domain> [--ssh user@host]"; exit 2; }

RTC_PROBE_PORTS=(50000 50050 50100)
failures=0

ok() { printf '  \033[32m[ OK ]\033[0m %s\n' "$*"; }
bad() { printf '  \033[31m[FAIL]\033[0m %s\n' "$*"; failures=$((failures + 1)); }
info() { printf '\n\033[1m%s\033[0m\n' "$*"; }

resolve_ipv4() {
  local ip=""
  if command -v getent >/dev/null; then ip="$(getent ahostsv4 "$1" | awk 'NR==1 {print $1}')"; fi
  if [[ -z "$ip" ]] && command -v nslookup >/dev/null; then
    ip="$(nslookup -type=A "$1" 2>/dev/null | awk '/^Address/ {print $2}' | grep -E '^[0-9.]+$' | tail -1)"
  fi
  echo "$ip"
}

tcp_open() { timeout 5 bash -c "exec 3<>/dev/tcp/$1/$2" 2>/dev/null; }

# Sends a STUN Binding Request; succeeds if a Binding Success (0x0101) comes back.
stun_udp() {
  local reply
  reply="$(timeout 4 bash -c "
    exec 3<>/dev/udp/$1/$2 || exit 1
    for _ in 1 2 3; do printf '\x00\x01\x00\x00\x21\x12\xa4\x42ShareLiteChk' >&3; sleep 0.3; done &
    dd bs=64 count=1 <&3 2>/dev/null | od -An -tx1 -N2
  " 2>/dev/null | tr -d ' \n')"
  [[ "$reply" == "0101" ]]
}

# Sends a token over UDP and expects the same bytes back from the echo server.
udp_echo() {
  local reply
  reply="$(timeout 4 bash -c "
    exec 3<>/dev/udp/$1/$2 || exit 1
    for _ in 1 2 3; do printf 'sharelite-probe' >&3; sleep 0.3; done &
    dd bs=64 count=1 <&3 2>/dev/null
  " 2>/dev/null)"
  [[ "$reply" == "sharelite-probe" ]]
}

info "DNS"
IP="$(resolve_ipv4 "$DOMAIN")"
if [[ -n "$IP" ]]; then ok "$DOMAIN -> $IP"; else bad "$DOMAIN does not resolve"; exit 1; fi

info "TCP ports"
for port in 80 443 5349 7881; do
  case $port in
    80) what="HTTP (ACME)" ;; 443) what="HTTPS / signaling" ;;
    5349) what="TURN/TLS" ;; 7881) what="ICE/TCP" ;;
  esac
  if tcp_open "$IP" "$port"; then ok "tcp/$port $what"; else bad "tcp/$port $what unreachable"; fi
done

info "HTTPS"
code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$DOMAIN/healthz")"
if [[ "$code" == "200" ]]; then ok "https://$DOMAIN/healthz (valid certificate, auth-service up)"
else bad "https://$DOMAIN/healthz returned '$code' (certificate not issued yet? stack down?)"; fi

code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$DOMAIN/rtc/validate?access_token=x")"
if [[ "$code" == "401" || "$code" == "400" ]]; then ok "LiveKit signaling reachable through Caddy (HTTP $code for a bogus token)"
else bad "LiveKit signaling via https://$DOMAIN/rtc returned '$code'"; fi

code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -X POST -H 'content-type: application/json' \
  -d '{"key":"wrong-key-from-check-network","username":"check"}' "https://$DOMAIN/token")"
if [[ "$code" == "401" || "$code" == "429" ]]; then ok "/token refuses a wrong key (HTTP $code)"
else bad "/token with a wrong key returned '$code'"; fi

info "TURN/TLS certificate (tcp/5349)"
if command -v openssl >/dev/null; then
  subject="$(echo | timeout 8 openssl s_client -connect "$IP:5349" -servername "$DOMAIN" -verify_return_error 2>/dev/null \
    | openssl x509 -noout -subject -ext subjectAltName 2>/dev/null)"
  if grep -q "$DOMAIN" <<<"$subject"; then ok "valid certificate for $DOMAIN"
  else bad "TURN/TLS on 5349 did not present a valid certificate for $DOMAIN"; fi
else
  echo "  (openssl not found, skipped)"
fi

info "UDP"
if stun_udp "$IP" 443; then ok "udp/443 TURN/UDP answers STUN"
else bad "udp/443 TURN/UDP no STUN answer (provider firewall?)"; fi

if [[ -n "$SSH_TARGET" ]]; then
  echo "  starting a temporary UDP echo on ${RTC_PROBE_PORTS[*]} via ssh $SSH_TARGET ..."
  ports_py="$(IFS=,; echo "${RTC_PROBE_PORTS[*]}")"
  # shellcheck disable=SC2029
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$SSH_TARGET" "timeout 25 python3 -c '
import select, socket
socks = []
for p in ($ports_py,):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.bind((\"0.0.0.0\", p)); socks.append(s)
    except OSError:
        print(\"port\", p, \"busy (someone connected?), skipped\", flush=True)
while True:
    r, _, _ = select.select(socks, [], [])
    for s in r:
        data, addr = s.recvfrom(64); s.sendto(data, addr)
'" &
  ssh_pid=$!
  sleep 4
  for port in "${RTC_PROBE_PORTS[@]}"; do
    if udp_echo "$IP" "$port"; then ok "udp/$port WebRTC media range"
    else bad "udp/$port WebRTC media range unreachable (or busy)"; fi
  done
  kill "$ssh_pid" 2>/dev/null; wait "$ssh_pid" 2>/dev/null
else
  echo "  udp/50000-50100 (media): not probed. Re-run with --ssh user@host to probe it."
  echo "  Without it, friends still connect through TURN/TCP fallbacks, with more latency."
fi

echo
if [[ $failures -eq 0 ]]; then
  printf '\033[32mAll checks passed.\033[0m\n'
else
  printf '\033[31m%d check(s) failed.\033[0m See docs/vps.md > "Portas e firewall".\n' "$failures"
  exit 1
fi
