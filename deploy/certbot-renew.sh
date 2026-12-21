#!/usr/bin/env bash
set -euo pipefail

domain=signed-checkin.nasradius.com
[[ ${RENEWED_LINEAGE:-} == "/etc/letsencrypt/live/$domain" ]] || exit 0
shared=/opt/signed-checkin/shared

case $(<"$shared/ingress") in
    proxy)
        nginx -t
        systemctl reload nginx
        ;;
    tls)
        tls="$shared/tls"
        install -d -m 0700 "$tls"
        work=$(mktemp -d "$tls/.renew.XXXXXXXX")
        trap 'rm -rf -- "$work"' EXIT
        install -m 0644 "$RENEWED_LINEAGE/fullchain.pem" "$work/fullchain.pem"
        install -m 0600 "$RENEWED_LINEAGE/privkey.pem" "$work/privkey.pem"
        mv -f -- "$work/fullchain.pem" "$work/privkey.pem" "$tls/"
        frontend=$(docker ps --quiet \
            --filter label=com.docker.compose.project=signed-checkin-prod \
            --filter label=com.docker.compose.service=frontend)
        if [[ -n $frontend ]]; then
            docker exec "$frontend" nginx -t
            docker exec "$frontend" nginx -s reload
        fi
        ;;
    *) echo 'Set shared/ingress to proxy or tls.' >&2; exit 1 ;;
esac
