# Development process: Orbit

| Environment | Where | Branch | How code gets there |
|---|---|---|---|
| **Dev** | your own computer | `dev` (+ feature branches) | you run it locally |
| **UAT** | https://uat-orbit.paarsiv.com (basic-auth protected) | `uat` | deployed from the `uat` branch |
| **Production** | https://orbit.paarsiv.com | `main` | deployed from the `main` branch, by hand |

Repository: `luciferti/paarsiv-orbit` (private). Never commit secrets, `.env` files, databases or uploads.

## Day-to-day flow

1. `git checkout dev && git pull`, then `git checkout -b feature/short-name`.
2. Build and test it locally (below). Commit small, with a message that says *why*.
3. Open a Pull Request **into `dev`**. CI must pass; get a second pair of eyes if you can.
4. When `dev` is in good shape, open a PR **`dev` -> `uat`**. Merging it deploys to UAT.
5. Test on UAT: demo data (`shubham@paarsiv.com`), SFMC and WhatsApp in mock mode.
6. When UAT is signed off, open a PR **`uat` -> `main`**, merge it, then deploy production by hand
   (see "Deploying" below).
7. Hotfix: branch from `main`, fix, PR into `main`, deploy, then merge `main` back into `uat` and `dev` so they do not drift.

Nobody edits code directly on the server. If a fix is done there in an emergency, bring it back into Git the same day.

## Run it locally (Dev)

```bash
npm install && npm run db:dev      # terminal 1: embedded Postgres
npm run api                               # terminal 2: http://localhost:3201
npm run web                               # terminal 3: http://localhost:3200
npm run db:migrate && npm run db:seed     # first run only
```

Copy `.env.example` (if the repo has one) to `.env` and fill it with *development* values. Use mock mode for WhatsApp / Salesforce / Microsoft integrations.

## Database changes

Prisma. Create a migration with `npm run db:migrate` (a new folder under `apps/api/prisma/migrations/`) and commit that folder.

- Never edit a migration that has already reached UAT or production; add a new one.
- A deploy runs the pending migrations automatically, after taking a backup (production).

## Mail

All mail goes out through the server's own mail system as `@mail.paarsiv.com`.
UAT uses the sender `uat@mail.paarsiv.com`, and the mail server only lets that sender reach `@paarsiv.com` addresses, so a UAT test can never email a real customer.

## Deploying

The server has one deploy script, `/opt/deploy/deploy-app.sh <app> <uat|prod> <folder>`.
Steps: backup (production) -> copy the code -> install dependencies if the lockfile changed -> run migrations -> build -> restart -> health check.
If the build or the health check fails on production, the previous code is restored automatically.
Backups are in `/root/deploy-backups/`, logs in `/var/log/deploy/`.
Automatic deploys from GitHub Actions are set up once the deploy key is authorised on the server (see `_ops/` in the infrastructure notes).

## Rolling back production

Deploy an earlier commit of `main`, or restore the code backup:
`tar -xzf /root/deploy-backups/<app>-code-<time>.tgz -C <parent folder>` and restart the services.
Database backups are `*.dump` (restore with `pg_restore`) or copies of the SQLite file.
