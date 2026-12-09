FROM nginx:stable-alpine@sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3
RUN apk add --no-cache openssl
COPY nginx.conf /etc/nginx/nginx.conf
COPY --chmod=755 tls.sh /docker-entrypoint.d/05-tls.sh
