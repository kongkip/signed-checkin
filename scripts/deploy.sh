#!/usr/bin/env bash
set -euo pipefail
umask 077

release=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
root=${SIGNED_CHECKIN_ROOT:-/opt/signed-checkin}
shared="$root/shared"
exec 9>"$root/deploy.lock"
flock 9
reuse_images=0
if [[ ${1:-} == --previous ]]; then
    release=$(readlink "$root/previous" || true)
    if [[ -z $release || ! -r $release/scripts/compose.sh ]]; then
        echo 'No previous Signed Check-In release is available.' >&2
        exit 1
    fi
    reuse_images=1
    shift
fi
if [[ ${release%/*} != "$root/releases" || ! ${release##*/} =~ ^[0-9a-f]{40}$ || $# -gt 1 ]]; then
    echo 'Run deploy.sh from a commit directory under /opt/signed-checkin/releases, with an optional environment file.' >&2
    exit 1
fi
active=$(readlink "$root/current" || true)
compose=(bash "$release/scripts/compose.sh")
env_backup=''
env_new=''
env_changed=0
rollout_started=0

finish() {
    status=$?
    trap - EXIT
    if (( status != 0 )); then
        if (( rollout_started )) && [[ -z $active ]]; then
            "${compose[@]}" stop || echo 'Check the status of the signed-checkin-prod project.' >&2
        fi
        if (( env_changed )); then
            if [[ -n $env_backup ]]; then
                mv -f -- "$env_backup" "$shared/.env"
            else
                rm -f -- "$shared/.env"
            fi
        fi
        if (( rollout_started )) && [[ -n $active ]]; then
            echo 'Deployment failed. Restoring the active release.' >&2
            bash "$active/scripts/compose.sh" up -d --no-build --wait --wait-timeout 150 || \
                echo 'Automatic recovery failed. Check project logs before retrying.' >&2
        fi
    fi
    if [[ -n $env_backup ]]; then rm -f -- "$env_backup"; fi
    if [[ -n $env_new ]]; then rm -f -- "$env_new"; fi
    exit "$status"
}
trap finish EXIT

if (( $# == 1 )); then
    if [[ -f $shared/.env ]]; then
        env_backup=$(mktemp "$shared/.env.backup.XXXXXXXX")
        install -m 0600 "$shared/.env" "$env_backup"
    fi
    env_new=$(mktemp "$shared/.env.new.XXXXXXXX")
    install -m 0600 "$1" "$env_new"
    mv -f -- "$env_new" "$shared/.env"
    env_changed=1
fi

test -s "$shared/auth/judges.htpasswd"
"${compose[@]}" config --quiet
if (( reuse_images )); then
    docker image inspect "signed-checkin-prod-backend:${release##*/}" \
        "signed-checkin-prod-frontend:${release##*/}" >/dev/null
else
    "${compose[@]}" build backend frontend
fi
rollout_started=1
"${compose[@]}" up -d --no-build --wait --wait-timeout 150

if [[ -n $active && $active != "$release" ]]; then
    ln -sfnT -- "$active" "$root/previous"
fi
ln -sfnT -- "$release" "$root/current"
echo "Running Signed Check-In release ${release##*/}."
