# Restricted DigitalOcean demo

For the NasRadius Droplet, use `https://signed-checkin.nasradius.com:5173` with TLS in the demo container. The NasRadius production Compose file publishes both 80 and 443 through its frontend container. Its Nginx config routes `*.nasradius.com` and uses certificates from the NasRadius Certbot volume. Confirm the running port mappings before setup. The isolated demo uses its own certificate, Compose project, networks and volumes. The standard HTTPS path in section 3A is available on a host whose Nginx directly manages 80 and 443.

Both paths require a judge login for every frontend and API route. Reception also requires its separate Django staff login. Use authorized synthetic recordings and text for a non-clinical demo.

## 1. Review the Droplet before changing it

Run these commands over your existing SSH connection. Save the current application’s response as a baseline. Share only the listener/process names, relevant hostname and include paths, and certificate names.

```bash
hostnamectl
free -h
df -h / /opt
sudo ss -ltnp '( sport = :80 or sport = :443 or sport = :5173 )'
docker version --format '{{.Server.Version}}'
docker compose version
docker ps --format 'table {{.Names}}\t{{.Ports}}'
docker compose ls
systemctl is-active nginx
systemctl list-timers --all | grep -E 'certbot|acme' || true
if command -v nginx >/dev/null; then
  sudo nginx -T 2>&1 | awk '/^# configuration file / || /^[[:space:]]*(include|listen|server_name)[[:space:]]/'
fi
if command -v certbot >/dev/null; then sudo certbot certificates; fi
curl --silent --show-error --output /dev/null --write-out '%{http_code}\n' \
  --resolve yanetwifi.com:443:127.0.0.1 https://yanetwifi.com/
```

Use Compose 2.24.4 or newer for the port 5173 override. Confirm port 5173 is free and `signed-checkin-prod` is available as a Compose project name. If using the host proxy path, use Docker Engine 28 or newer for loopback-only port publication. Check effective Cloud Firewall and host firewall rules. [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/) · [DigitalOcean firewall rules](https://docs.digitalocean.com/products/networking/firewalls/how-to/configure-rules/)

In Cloudflare, create an explicit `signed-checkin` A record pointing to the Droplet’s public IPv4 address. Select **DNS only** for this record when using port 5173, which is outside Cloudflare’s standard proxied ports. The supplied configs serve IPv4. Remove an incorrect AAAA record for this subdomain or add IPv6 support before publishing one. For port 5173, permit inbound TCP 5173 in the DigitalOcean Cloud Firewall from the judges’ IPs when available. Docker publishes ports independently of ordinary UFW rules. Confirm your current SSH path stays available to you. [Cloudflare supported ports](https://developers.cloudflare.com/fundamentals/reference/network-ports/) · [Docker packet filtering](https://docs.docker.com/engine/network/packet-filtering-firewalls/) · [DigitalOcean Cloud Firewall](https://docs.digitalocean.com/products/networking/firewalls/getting-started/quickstart/)

## 2. Create the demo’s directories and judge accounts

After review, run this on the Droplet **as the deployment user**. The example assumes that user has Docker and sudo access and `htpasswd` is installed. On Ubuntu, `apache2-utils` supplies `htpasswd`. Use an existing dedicated Docker-capable account or provision one during review. Docker access is effectively root access.

```bash
sudo install -d -m 0700 -o "$(id -un)" -g "$(id -gn)" /opt/signed-checkin
install -d -m 0700 /opt/signed-checkin/releases /opt/signed-checkin/shared
install -d -m 0755 /opt/signed-checkin/shared/auth
umask 077
JUDGES=/opt/signed-checkin/shared/auth/judges.htpasswd
if test -e "$JUDGES"; then htpasswd -B "$JUDGES" judge-1; else htpasswd -cB "$JUDGES" judge-1; fi
chmod 0644 /opt/signed-checkin/shared/auth/judges.htpasswd
```

Use `htpasswd -B` for each additional judge. The Nginx worker reads the bcrypt hashes through the read-only directory mount. The private parent directory protects the hashes on the host. Share individual credentials privately and remove them with `htpasswd -D /opt/signed-checkin/shared/auth/judges.htpasswd judge-1` when access ends. Judges who need to use reception also receive the separate staff credential. Keep the staff username stable during password changes or disable the old Django user explicitly.

## 3. Stage the reviewed configuration

To stage a reviewed commit for either HTTPS path without starting any services, run locally and use the returned path for `REVIEWED` on the Droplet.

```bash
TARGET=deploy-user@DROPLET_IPV4
git archive --format=tar HEAD | ssh "$TARGET" \
  'set -eu; umask 077; directory=$(mktemp -d "$HOME/signed-checkin-review.XXXXXXXX"); tar -xf - -C "$directory"; printf "%s\n" "$directory"'
```

### 3A. Standard HTTPS with host Nginx

Use this example when host Nginx owns ports 80 and 443 and loads `/etc/nginx/sites-enabled/`. If it uses another include directory, adapt the two new paths after inspection. Run from your SSH session. The new HTTP site serves the challenge for this hostname and redirects its other requests to HTTPS.

```bash
REVIEWED=/path/to/reviewed/signed-checkin
LE_EMAIL=you@example.com
printf '%s\n' proxy > /opt/signed-checkin/shared/ingress
sudo install -d -m 0755 /var/www/signed-checkin-acme
sudo bash -c 'set -o noclobber; cat "$1" > "$2"' _ "$REVIEWED/deploy/nginx/host-http.conf" /etc/nginx/sites-available/signed-checkin-demo-http.conf
sudo ln -s /etc/nginx/sites-available/signed-checkin-demo-http.conf /etc/nginx/sites-enabled/signed-checkin-demo-http.conf
sudo nginx -t && sudo systemctl reload nginx
sudo certbot certonly --webroot -w /var/www/signed-checkin-acme \
  --cert-name signed-checkin.nasradius.com -d signed-checkin.nasradius.com \
  --agree-tos --email "$LE_EMAIL"
sudo bash -c 'set -o noclobber; cat "$1" > "$2"' _ "$REVIEWED/deploy/nginx/host-https.conf" /etc/nginx/sites-available/signed-checkin-demo-https.conf
sudo ln -s /etc/nginx/sites-available/signed-checkin-demo-https.conf /etc/nginx/sites-enabled/signed-checkin-demo-https.conf
sudo nginx -t && sudo systemctl reload nginx
sudo install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
sudo bash -c 'set -o noclobber; cat "$1" > "$2" && chmod 0755 "$2"' _ \
  "$REVIEWED/deploy/certbot-renew.sh" /etc/letsencrypt/renewal-hooks/deploy/signed-checkin-demo
```

If `nginx -t` fails, remove only the new symlink you just added before doing anything else. Certbot’s `certonly --webroot` uses the new webroot and preserves the existing certificate configuration. [Certbot webroot](https://eff-certbot.readthedocs.io/en/stable/using.html#webroot)

### 3B. Isolated HTTPS on port 5173 for NasRadius

Use a separate host Certbot installation with the Cloudflare DNS plugin. On Ubuntu with no host Certbot installed, use `sudo apt-get install certbot python3-certbot-dns-cloudflare`. If host Certbot already exists, install the plugin using the same package manager. The NasRadius Certbot container keeps its own certificate store and renewal schedule. Create a Cloudflare API token scoped to the `nasradius.com` zone with `Zone:DNS:Edit`. Use `sudoedit /root/.secrets/certbot/signed-checkin-cloudflare.ini` after creating its directory below. Set its content to `dns_cloudflare_api_token = YOUR_SCOPED_TOKEN`. Keep this token on the Droplet for unattended renewal. [Let’s Encrypt DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge) · [Certbot Cloudflare DNS plugin](https://certbot-dns-cloudflare.readthedocs.io/en/stable/)

```bash
REVIEWED=/path/to/reviewed/signed-checkin
LE_EMAIL=you@example.com
printf '%s\n' tls > /opt/signed-checkin/shared/ingress
sudo install -d -m 0700 /root/.secrets/certbot
sudoedit /root/.secrets/certbot/signed-checkin-cloudflare.ini
sudo chmod 0600 /root/.secrets/certbot/signed-checkin-cloudflare.ini
sudo certbot certonly --dns-cloudflare \
  --dns-cloudflare-credentials /root/.secrets/certbot/signed-checkin-cloudflare.ini \
  --dns-cloudflare-propagation-seconds 60 \
  --cert-name signed-checkin.nasradius.com -d signed-checkin.nasradius.com \
  --agree-tos --email "$LE_EMAIL"
sudo install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
sudo bash -c 'set -o noclobber; cat "$1" > "$2" && chmod 0755 "$2"' _ \
  "$REVIEWED/deploy/certbot-renew.sh" /etc/letsencrypt/renewal-hooks/deploy/signed-checkin-demo
sudo env RENEWED_LINEAGE=/etc/letsencrypt/live/signed-checkin.nasradius.com \
  /etc/letsencrypt/renewal-hooks/deploy/signed-checkin-demo
```

Use this command after either path to test renewal and the deploy hook. Confirm the existing Certbot installation’s renewal timer is active. The demo hook matches only this hostname’s certificate lineage. For `tls`, it copies only that certificate and key into the frontend mount and reloads the demo Nginx container.

```bash
sudo certbot renew --cert-name signed-checkin.nasradius.com --dry-run --run-deploy-hooks
systemctl list-timers --all | grep -E 'certbot|acme'
```

If the Ubuntu apt package installed `certbot.timer` and there is no active renewal scheduler, enable it with `sudo systemctl enable --now certbot.timer`. Keep the existing scheduler if the Droplet already uses one.

## 4. Configure GitHub Actions and deploy the reviewed commit

Create a GitHub environment named `hackathon-demo` and scope it to `main`. Add these environment variables and secrets. Verify the SSH public host key through the Droplet’s console or another trusted channel before saving its `known_hosts` line. For a nonstandard SSH port the host key line starts with `[HOST]:PORT`.

| Location | Name | Value |
| --- | --- | --- |
| Variable | `DROPLET_HOST` | Droplet IPv4 address or SSH hostname |
| Variable | `DROPLET_USER` | Deployment account |
| Variable | `DROPLET_SSH_PORT` | Optional, defaults to `22` |
| Secret | `DROPLET_SSH_KEY` | Dedicated deployment private key |
| Secret | `DROPLET_KNOWN_HOSTS` | Verified SSH host key line |
| Secret | `SIGNED_CHECKIN_ENV` | Multiline content of the completed `.env.production.example` |

The workflow also accepts `DROPLET_HOST`, `DROPLET_USER`, and `DROPLET_SSH_PORT` as Actions secrets with those exact names. A configuration variable takes priority when both are present. Keep the three credential entries in the secrets section.

Fill the example with a dedicated Sign-Speak key and independent secrets. `openssl rand -hex 32` can generate each Django, PostgreSQL and reception secret. Use a Compose dotenv single-quoted value for a key containing a literal `$`. Keep `.env` out of Git. The workflow sends it over SSH, installs it with mode `0600`, and passes the Sign-Speak key only to Django at runtime. Keep the PostgreSQL password stable unless you also rotate the role password in the existing database. [GitHub environment secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets) · [Compose dotenv syntax](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/#env-file-syntax)

Once the reviewed change is merged, dispatch it from **Actions → Deploy Signed Check-In demo → Run workflow**, or run these commands locally. The workflow requires existing SSH connectivity from its runner. For a source-restricted SSH firewall, use the manual commands from an already authorized client or configure a runner with approved network access.

```bash
gh workflow run deploy-demo.yml --repo kongkip/signed-checkin --ref main
gh run list --repo kongkip/signed-checkin --workflow deploy-demo.yml --limit 1
gh run watch RUN_ID --repo kongkip/signed-checkin --exit-status
```

For a manual deployment, use a committed, reviewed revision and a filled-in env file stored outside the repository. Authenticate with the already authorized SSH key and verified host key. Supply the SSH port to `ssh` with `-p` and to `scp` with `-P` if required.

```bash
TARGET=deploy-user@DROPLET_IPV4
APP_ENV=/secure/path/to/signed-checkin.env
COMMIT=$(git rev-parse HEAD)
STAGING=$(mktemp -d)
git archive --format=tar.gz --output="$STAGING/release.tar.gz" "$COMMIT"
ssh "$TARGET" 'umask 077; mkdir -p /opt/signed-checkin/incoming-manual'
scp "$STAGING/release.tar.gz" "$TARGET:/opt/signed-checkin/incoming-manual/release.tar.gz"
ssh "$TARGET" 'umask 077; cat > /opt/signed-checkin/incoming-manual/app.env' < "$APP_ENV"
ssh "$TARGET" bash -s -- "$COMMIT" <<'REMOTE'
set -euo pipefail
umask 077
incoming=/opt/signed-checkin/incoming-manual
trap 'rm -f -- "$incoming/app.env" "$incoming/release.tar.gz"' EXIT
release="/opt/signed-checkin/releases/$1"
if [[ ! -d $release ]]; then
    stage=$(mktemp -d /opt/signed-checkin/releases/.manual.XXXXXXXX)
    tar -xzf "$incoming/release.tar.gz" -C "$stage"
    mv -T -- "$stage" "$release"
fi
bash "$release/scripts/deploy.sh" "$incoming/app.env"
REMOTE
rm -f -- "$STAGING/release.tar.gz"
rmdir -- "$STAGING"
```

## 5. Verify the deployment

On the Droplet, check the app containers and rerun the existing application’s baseline URL check. On a separate client with normal DNS, use the `BASE` below for NasRadius or remove the port if you used section 3A. A `401` response from the kiosk and API without credentials confirms the gate. The authenticated config response should report `live_ready` and `avatar_ready` as `true` and `max_youtube_seconds` as `0`. The readiness fields reflect configuration. A synthetic browser test verifies the provider itself.

```bash
bash /opt/signed-checkin/current/scripts/compose.sh ps
bash /opt/signed-checkin/current/scripts/compose.sh logs --tail 40 backend frontend purge
```

```bash
BASE=https://signed-checkin.nasradius.com:5173
JUDGE_USER=judge-1
curl -sS -o /dev/null -w '%{http_code}\n' "$BASE/"
curl -sS -o /dev/null -w '%{http_code}\n' "$BASE/api/config/"
curl -fsS --user "$JUDGE_USER" "$BASE/api/config/"
curl -fsS --user "$JUDGE_USER" -o /dev/null "$BASE/reception"
```

1. In a fresh browser context, use the judge credential. Check the browser recognizes HTTPS, open the patient kiosk, accept consent, grant camera access and record a short authorized synthetic clip. Verify that the camera preview and recording work.
2. Translate the clip and check that IRIS 5 returns a draft. Review and confirm it. If a provider-model check is needed, inspect the `provider_model` for the new recognition from the backend database or run the [model verification command](sign-speak-integration.md#models-and-live-checks) with an authorized clip. The management command uses provider credits outside the web quotas.
3. In a second browser context, open `/reception`, enter judge credentials, then sign in with the separate staff account. Reply with **Please come to reception.**, verify its text reaches the patient, and play the avatar. Send a typed message from the kiosk and confirm it reaches reception.
4. Open a fresh kiosk session and request a human interpreter directly. Verify that reception sees it and can update its stage. Verify the existing application still serves its expected page and certificate.
5. Record the synthetic ticket ID and restart only the demo backend and frontend with `bash /opt/signed-checkin/current/scripts/compose.sh restart backend frontend`. After the services return, confirm the ticket and any preloaded ASL videos still work. Verify the database and ASL mounts with `bash /opt/signed-checkin/current/scripts/compose.sh config --volumes`.
6. Check browser Network responses and the frontend build for the absence of provider credentials. The frontend build and runtime receive zero deployment secrets. Avoid dumping the resolved Compose config or backend container environment to a terminal, log, or ticket.

## Limits, data and rollback

- The proxy accepts a 31 MiB multipart request and Django enforces a 30 MiB file limit. The hosted default is 20 seconds for submitted video, checked server-side. Camera capture stops at 15 seconds. Hosted YouTube import is disabled.
- Nginx rate limits recognition, ASL review, and avatar playback. Django reserves quota in PostgreSQL before live operations so two workers cannot overspend the same allowance. The defaults allow 30 recognition attempts, 20 generated avatars, 40 avatar URL refreshes, and 20 feedback submissions per UTC day. Failures after reservation consume a slot. Polls and uploads within a provider operation can make multiple provider HTTP requests. Cached videos, text messaging and direct interpreter requests stay available within their normal permissions. Keep the provider key dedicated to this demo and check your provider account’s available credits.
- A Compose worker purges expired local tickets and sessions hourly. The default ticket retention is two days. It preserves shared fixed-reply caches and static instruction assets. These live in this project’s PostgreSQL and ASL volumes. Import both the existing asset metadata and video files together if seeding from an earlier demo. Deployments never run generation at startup. Review `generate_asl_content --dry-run` before explicitly generating missing assets. [Sign-Speak asset setup](sign-speak-integration.md#static-asl-instructions)
- Keep the current and previous release directories and image tags. Rollback reuses the previous image pair and shared runtime settings. It preserves the database and ASL volumes and does not reverse migrations. Review migration compatibility and prepare a database backup before deploying schema changes beyond the additive demo usage migration. Never run `down -v` on this project while keeping its data.

```bash
bash /opt/signed-checkin/current/scripts/rollback.sh
bash /opt/signed-checkin/current/scripts/compose.sh ps
```
