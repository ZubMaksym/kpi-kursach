#!/bin/sh
set -eu

fail() {
    printf '%s\n' "$1" >&2
    exit 1
}

validate_port() {
    case "$1" in
        ''|*[!0-9]*) fail 'Invalid gateway port.' ;;
    esac
    test "$1" -ge 1024 && test "$1" -le 65535 || fail 'Invalid gateway port.'
}

secret="${JWT_SECRET:-}"
test "${#secret}" -ge 32 || fail 'Set JWT_SECRET to the same secret as the core (32 characters or more).'
printf '%s\n' "${APP_URL:-}" | grep -Eq '^https://([a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(:[0-9]+)?$' \
    || fail 'Set APP_URL to the public HTTPS origin without a trailing slash.'

for upstream in "$CORE_UPSTREAM" "$FRONTEND_UPSTREAM"; do
    case "$upstream" in
        *[!a-zA-Z0-9.:-]*) fail 'Set upstreams to host:port.' ;;
    esac
    printf '%s\n' "$upstream" | grep -Eq '^[a-zA-Z0-9.-]+:[0-9]{1,5}$' || fail 'Set upstreams to host:port.'
done

case "$GATEWAY_MODE" in
    local)
        conference-local-tls
        cp /etc/nginx/modes/local.http.conf /etc/nginx/conference-http.conf
        validate_port "$RTC_TCP_PORT"
        validate_port "$RTC_UDP_PORT"
        envsubst '${RTC_TCP_PORT} ${RTC_UDP_PORT}' < /etc/nginx/modes/local.stream.conf > /etc/nginx/conference-stream.conf
        ;;
    railway)
        validate_port "$PORT"
        envsubst '${PORT}' < /etc/nginx/modes/railway.http.conf > /etc/nginx/conference-http.conf
        : > /etc/nginx/conference-stream.conf
        ;;
    *) fail 'Set GATEWAY_MODE to local or railway.' ;;
esac

# NGINX resolves upstream names again when Railway replaces a deployment.
resolvers="$(awk '$1 == "nameserver" { if ($2 ~ /:/) printf " [%s]", $2; else printf " %s", $2 }' /etc/resolv.conf)"
test -n "$resolvers" || fail 'No DNS resolver is configured.'
cat > /etc/nginx/conference-upstreams.conf <<EOF
resolver $resolvers valid=10s;
upstream core {
    zone core 64k;
    server $CORE_UPSTREAM resolve;
}
upstream frontend {
    zone frontend 64k;
    server $FRONTEND_UPSTREAM resolve;
}
EOF

nginx -t
