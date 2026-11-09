# Deploying Orbit to orbit.paarsiv.com

On the existing VPS (`194.238.23.161`), alongside the sites already there.
Nothing here is shared with them but nginx, Postgres and the box itself.

The house pattern on that machine is node under systemd, behind nginx, with
certbot for TLS — not Docker, even though Docker is installed and
`docker-compose.yml` would work. This follows the pattern.

| | |
|---|---|
| `orbit.paarsiv.com/` | the web app — `127.0.0.1:3200` |
| `orbit.paarsiv.com/v1/` | the API, console API and webhooks — `127.0.0.1:3201` |

One domain, one certificate, one DNS record. The web app calls
`${NEXT_PUBLIC_API_URL}/v1/…`, so with both on this host every request is
same-origin and CORS never comes into it.

## Before anything else: DNS

```
A    orbit    194.238.23.161
```

certbot cannot issue a certificate until this resolves — the HTTP-01 challenge
is served from this box. Everything below can be done first; only the certbot
step blocks on it.

## 1. Database

Already created on the box's Postgres 16:

```sql
CREATE USER orbit WITH PASSWORD '…';
CREATE DATABASE orbit OWNER orbit;
```

The password is in `deploy/orbit.env.generated`.

## 2. Code and configuration

```bash
# from the repo root, on the laptop
rsync -az --delete \
  --exclude node_modules --exclude .next --exclude dist --exclude .git \
  --exclude .env --exclude .env.local --exclude .pg-embedded --exclude .uploads \
  --exclude 'deploy/*.generated*' \
  -e "ssh -i ~/.ssh/paarsiv_vps" ./ root@194.238.23.161:/opt/orbit/

scp -i ~/.ssh/paarsiv_vps deploy/orbit.env.generated root@194.238.23.161:/etc/orbit.env
```

Then on the box:

```bash
id orbit >/dev/null 2>&1 || useradd --system --home /opt/orbit --shell /usr/sbin/nologin orbit
chown -R orbit:orbit /opt/orbit
chmod 600 /etc/orbit.env

cd /opt/orbit
npm ci
npx prisma generate --schema apps/api/prisma/schema.prisma
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
npm run build --workspace apps/api
NEXT_PUBLIC_API_URL=https://orbit.paarsiv.com npm run build --workspace apps/web
```

`NEXT_PUBLIC_API_URL` is compiled into the browser bundle, so it belongs on the
build command. Changing it later needs a rebuild, not a restart.

## 3. Services

```bash
cp deploy/orbit-api.service deploy/orbit-web.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now orbit-api orbit-web
systemctl status orbit-api orbit-web --no-pager
```

Uploads live in `/var/lib/orbit/uploads` via `StateDirectory=orbit`, outside the
checkout — so an `rsync --delete` on the next deploy cannot take a customer's
attachments with it.

## 4. The first console operator

A fresh database has no operator, and the console's own create-operator endpoint
needs one already signed in — so nothing can make the first. Run once:

```bash
cd /opt/orbit
set -a; . /etc/orbit.env; set +a
ORBIT_BOOTSTRAP_OPERATOR_EMAIL=ops@paarsiv.com \
ORBIT_BOOTSTRAP_OPERATOR_NAME="Paarsiv Platform Ops" \
ORBIT_BOOTSTRAP_OPERATOR_PASSWORD='<a long one>' \
node apps/api/prisma/bootstrap-operator.mjs
```

It creates one owner and refuses while any operator exists — it is reachable by
anyone who can run a command on this box, so it must not become a quiet way to
add a second owner. Everyone else is created from the console, where it is
attributable and audited. Twelve characters minimum: this credential reaches
every client's Salesforce org.

Never run `prisma/seed.mjs` here — it replaces the demo organisation and
everything under it.

## 5. nginx and TLS

```bash
cp deploy/nginx-orbit.conf /etc/nginx/sites-available/orbit.paarsiv.com
ln -s /etc/nginx/sites-available/orbit.paarsiv.com /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx        # -t first: a bad config would take
                                          # every other site on the box down
certbot --nginx -d orbit.paarsiv.com      # needs the DNS record to exist
```

## 6. Check it

1. `https://orbit.paarsiv.com/v1/health` → 200
2. Sign in at `/console` as the operator from step 4
3. Create a workspace and its first admin there
4. Sign in to `/` as that admin

## Going live on the providers

Both start mocked, which is the safe default. Per provider: fill in its
credentials in `/etc/orbit.env`, set `MOCK_SFMC=false` (or `MOCK_WHATSAPP`),
restart `orbit-api`, then **Test** the client org in the console — four checks
must pass — and **Provision**, which creates the Data Extensions and the
transactional send definition.

Webhooks point at `https://orbit.paarsiv.com/v1/webhooks/sfmc` and
`/v1/webhooks/whatsapp`, with the secrets already in `/etc/orbit.env`.

## Redeploying

Repeat step 2 (rsync + build) and `systemctl restart orbit-api orbit-web`.
Migrations are not automatic here — run `prisma migrate deploy` as part of the
build step above, before restarting.

## What to watch

**One instance only, while storage is local.** The local driver says so itself.
Attachments are on this box's disk; two instances would 404 half of them. To
scale past one, move `STORAGE_DRIVER` to `s3`.

**Scheduled sends are safe across instances anyway** — each run claims its batch
with `UPDATE … FOR UPDATE SKIP LOCKED`, so adding a second one later will not
double-send.

**Rotate the SFMC client secret** if it has ever been pasted into a chat.
