#!/usr/bin/env bash
set -euo pipefail

: "${APP_URL:=https://${RAILWAY_PUBLIC_DOMAIN:?Generate a public domain for the web service}}"
case "$APP_URL" in
  https://*) : "${LIVEKIT_PUBLIC_URL:=wss://${APP_URL#https://}/livekit}" ;;
  http://*) : "${LIVEKIT_PUBLIC_URL:=ws://${APP_URL#http://}/livekit}" ;;
esac
export APP_URL LIVEKIT_PUBLIC_URL

export WEB_PORT="$PORT"
if [[ ! "$WEB_PORT" =~ ^[0-9]{1,5}$ ]] || (( 10#$WEB_PORT < 1024 || 10#$WEB_PORT > 65535 || 10#$WEB_PORT == 3000 || 10#$WEB_PORT == 3001 )); then
  echo 'Invalid web PORT.' >&2
  exit 1
fi

envsubst '${WEB_PORT}' < /app/nginx.conf.template > /tmp/videoconf-nginx.conf
nginx -t -c /tmp/videoconf-nginx.conf

cd /app/backend
for attempt in {1..6}; do
  if node_modules/.bin/prisma migrate deploy; then break; fi
  if (( attempt == 6 )); then exit 1; fi
  sleep 3
done

PORT=3001 TRUST_PROXY_HOPS=1 node dist/main.js &
backend=$!
cd /app/frontend
PORT=3000 HOSTNAME=127.0.0.1 node server.js &
frontend=$!
nginx -c /tmp/videoconf-nginx.conf -g 'daemon off;' &
gateway=$!

stop() {
  kill -TERM "$backend" "$frontend" "$gateway" 2>/dev/null || true
  wait "$backend" "$frontend" "$gateway" 2>/dev/null || true
}
trap stop EXIT
trap 'exit 0' TERM INT
wait -n "$backend" "$frontend" "$gateway"
exit 1
