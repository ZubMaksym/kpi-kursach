FROM nginx:stable-alpine@sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3

RUN apk add --no-cache openssl && mkdir -p /etc/nginx/tls
ENV GATEWAY_MODE=local CORE_UPSTREAM=backend:3001 FRONTEND_UPSTREAM=frontend:3000 PORT=8080 RTC_TCP_PORT=7881 RTC_UDP_PORT=7882
COPY nginx.conf auth.js /etc/nginx/
COPY local.http.conf local.stream.conf railway.http.conf /etc/nginx/modes/
COPY --chmod=755 configure.sh /docker-entrypoint.d/25-conference-configure.sh
COPY --chmod=755 tls.sh /usr/local/bin/conference-local-tls
