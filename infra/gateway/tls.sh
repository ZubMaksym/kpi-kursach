#!/bin/sh
set -eu
cd /etc/nginx/tls
# Provision only a disposable localhost certificate. Never overwrite mounted keys.
if [ ! -e fullchain.pem ] && [ ! -e privkey.pem ]; then
  umask 077
  openssl req -x509 -newkey rsa:2048 -nodes -days 365 -sha256 \
    -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' \
    -keyout privkey.pem -out fullchain.pem
fi
test -s fullchain.pem && test -s privkey.pem
