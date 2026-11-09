# Deployment

## Environments

| | Local | Staging | Production |
|---|---|---|---|
| Database | embedded PostgreSQL on 5435 | managed Postgres | managed Postgres, backups on |
| SFMC | `MOCK_SFMC=true` | live, against a sandbox business unit | live |
| WhatsApp | `MOCK_WHATSAPP=true` | live, test number | live |
| Migrations | `prisma migrate dev` | `prisma migrate deploy` | `prisma migrate deploy` |

Mock mode is the default everywhere it is not explicitly turned off. A
half-configured live integration is worse than an obviously fake one.

## Docker

```bash
docker compose up --build
docker compose exec api npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
```

Seed the demo organisation (never in production):

```bash
docker compose exec api node apps/api/prisma/seed.mjs
```

Both images run as `node`, not root. The API image runs `prisma migrate deploy`
before starting, so a deploy cannot serve a schema the code does not expect.

## Environment variables

Copy `.env.example`. The ones that matter most:

| Variable | Notes |
|---|---|
| `DATABASE_URL` | Required. The API refuses to boot without it. |
| `JWT_SECRET` | Required, ≥32 characters in production, checked at boot. |
| `CORS_ORIGINS` | Comma-separated. Set it to the web origin, not `*`. |
| `MOCK_SFMC` / `MOCK_WHATSAPP` | `false` requires the matching credentials or boot fails. |
| `SFMC_WEBHOOK_SECRET` | Without it the SFMC webhook refuses every callback. |
| `WHATSAPP_APP_SECRET` | Without it the WhatsApp webhook refuses every callback. |
| `NEXT_PUBLIC_API_URL` | Compiled into the browser bundle. Never put a secret behind this prefix. |

Rotate `JWT_SECRET` and every access token stops verifying immediately; users
re-authenticate with their refresh tokens. Rotate provider secrets and restart —
the SFMC token cache is in-memory, so nothing stale survives.

## Behind a proxy

- Terminate TLS at the proxy; the API expects to be reached over HTTPS in
  production
- Forward the real client IP (`X-Forwarded-For`) — it is written to the audit log
- Do not buffer or rewrite webhook request bodies: the WhatsApp signature is
  computed over the raw bytes and any rewriting breaks it
- Health check: `GET /v1/health`, which reports the database and whether the
  providers are mocked

## Database

```bash
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
```

Migrations are forward-only and checked into the repository. Roll back by
deploying the previous image and its migration, not by editing a migration that
has already run.

## After deploying

1. `GET /v1/health` returns `status: ok`, `database: up`
2. `/docs` loads
3. Sign in, and confirm the role badge is right
4. Admin → Integrations → Test connection, both providers — the checks name the
   exact missing scope or key
5. Send a test email to yourself from the composer
6. Trigger a real send and confirm the delivery callback arrives (check
   `webhook_events` for rows with `status = 'APPLIED'`)
7. Confirm mock mode is off in production: the health endpoint and every send
   response report it

## What to watch

| Signal | Where |
|---|---|
| Failed sends | Dashboard tile, Communications → Failed |
| Webhooks arriving | `webhook_events` — a gap means the callback stopped |
| SFMC rate limiting | Logs with `errorCode: SFMC_RATE_LIMITED` |
| WhatsApp quality rating | Admin → Test connection, on the phone-number check |
| Token failures | `SFMC_AUTH_ERROR` in the logs — usually a rotated secret |

## orbit.paarsiv.com

The live deployment runs on the VPS at 194.238.23.161, alongside the sites
already there — node under systemd, behind nginx, with certbot for TLS. The
full runbook is at [deploy/README.md](../deploy/README.md).

Two things there are not obvious from this document:

- A fresh database has no console operator, and the console cannot create the
  first one. `apps/api/prisma/bootstrap-operator.mjs` makes exactly one owner and
  then refuses while any operator exists.
- Attachments live in /var/lib/orbit/uploads via systemd StateDirectory, outside
  the checkout — so an rsync --delete on the next deploy cannot take a
  customer's attachments with it.

## What the images do not contain

Three things were verified by running them, not by reading the Dockerfiles, and
each was wrong in a way that only shows up at deploy time.

**Secrets, and the local machine's state.** Both Dockerfiles copy a whole
workspace directory and the build context is the repo root, so without a
`.dockerignore` the build swept in `apps/api/.env` — the JWT secret, the client's
Marketing Cloud credentials, the WhatsApp app secret, the webhook secrets —
along with 75MB of embedded dev Postgres and the uploaded attachments. A secret
that lands in a build-stage layer is recoverable from the image even though the
runtime stage never copies it forward. The `.dockerignore` at the repo root is
what keeps all of that out; configuration reaches a container through the
environment, never through the image.

**The Prisma CLI.** `prisma` is a devDependency and the runtime stage installs
`--omit=dev`, so the start command's `npx prisma migrate deploy` had nothing to
run: `npx` would fetch the CLI from the npm registry at container start. The
runtime stage now copies the CLI from the build stage and invokes it through
`node` directly, so a missing copy fails immediately instead of reaching for the
network.

**Next's config loader.** `next.config.ts` is read at *start*, not only at build,
and Next installs TypeScript itself when it is missing — which it is in an image
built `--omit=dev`. Starting a production build with `typescript` removed printed
`Installing TypeScript as it was not found while loading "next.config.ts"` and
went to the registry. The config is now `next.config.js` with a JSDoc type
annotation, which keeps editor type-checking and starts in 150ms with no network
call.

The shape of all three is the same: a container that starts fine on a laptop with
a warm `node_modules` and a permissive network, and fails on a locked-down
production host. Worth remembering when adding anything else to a start command.

## Scaling

The API is stateless apart from the in-memory SFMC token cache, which each
instance refreshes for itself; several instances are fine.

The scheduled-send job runs on every instance and that is safe. Each run
*claims* the messages it is about to send in a single statement —
`UPDATE ... FOR UPDATE SKIP LOCKED` — so two instances take disjoint batches and
neither waits on the other. Without the claim, both would select the same due
rows and both would send: the customer gets the message twice, and nothing logs
an error to notice it by.

A process that claims and then dies would strand its batch, so a claim left
un-sent for ten minutes is taken again. That window prefers a small chance of a
duplicate over a scheduled message that never goes at all — the second is worse
for something a person deliberately scheduled. Shorten it with care: below the
time a slow provider batch actually takes, a healthy instance's work gets stolen
from underneath it.
