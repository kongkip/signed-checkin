#!/usr/bin/env bash
set -euo pipefail

release=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
root=${SIGNED_CHECKIN_ROOT:-/opt/signed-checkin}
export SIGNED_CHECKIN_SHARED="$root/shared"
export SIGNED_CHECKIN_RELEASE="${release##*/}"
files=(-f "$release/docker-compose.prod.yml")

case $(<"$SIGNED_CHECKIN_SHARED/ingress") in
    proxy) ;;
    tls) files+=(-f "$release/docker-compose.port5173.yml") ;;
    *) echo 'Set shared/ingress to proxy or tls.' >&2; exit 1 ;;
esac

exec docker compose --project-name signed-checkin-prod \
    --env-file "$SIGNED_CHECKIN_SHARED/.env" "${files[@]}" "$@"
