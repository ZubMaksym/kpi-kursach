#!/usr/bin/env bash
set -euo pipefail

: "${LIVEKIT_KEYS:?Configure the LiveKit API key and secret}"
: "${RAILWAY_TCP_PROXY_DOMAIN:?Enable Railway TCP Proxy on port 7881}"
media_port="${RAILWAY_TCP_PROXY_PORT:?Missing external TCP port}"
target_port="${RAILWAY_TCP_APPLICATION_PORT:-7881}"
api_port="${PORT:-7880}"
for port in "$media_port" "$target_port" "$api_port"; do
  if [[ ! "$port" =~ ^[0-9]{1,5}$ ]] || (( 10#$port < 1024 || 10#$port > 65535 )); then
    echo 'Invalid LiveKit port.' >&2
    exit 1
  fi
done
if [[ "$api_port" = "$target_port" || "$api_port" = "$media_port" ]]; then
  echo 'LiveKit signaling and media ports must differ.' >&2
  exit 1
fi

edge_ip="$(getent ahostsv4 "$RAILWAY_TCP_PROXY_DOMAIN" | awk 'NR == 1 { print $1 }')"
test -n "$edge_ip"
export LIVEKIT_CONFIG="$(cat <<EOF
port: $api_port
logging:
  level: warn
rtc:
  node_ip: $edge_ip
  use_external_ip: false
  tcp_port: $media_port
  force_tcp: true
room:
  max_participants: 15
  empty_timeout: 300
EOF
)"

if [[ "$target_port" = "$media_port" ]]; then
  exec livekit-server
fi

# ICE advertises the external port. The Railway proxy reaches the stable internal port.
# LiveKit associates each TCP connection with the ICE candidate for its local interface.
media_ip="$(hostname -I | tr ' ' '\n' | awk '/^[0-9]+\./ && !found { print; found = 1 }')"
if [[ -z "$media_ip" ]]; then
  echo 'LiveKit needs a non-loopback IPv4 interface for TCP ICE.' >&2
  exit 1
fi
socat "TCP6-LISTEN:$target_port,ipv6only=0,reuseaddr,fork" "TCP4:$media_ip:$media_port" &
bridge=$!
livekit-server &
server=$!
stop() {
  kill -TERM "$bridge" "$server" 2>/dev/null || true
  wait "$bridge" "$server" 2>/dev/null || true
}
trap stop EXIT
trap 'exit 0' TERM INT
wait -n "$bridge" "$server"
exit 1
