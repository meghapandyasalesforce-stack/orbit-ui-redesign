# Orbit

Jira-style project management with customer communication built in. Plan work on
a board your team already knows how to use, then send the email or WhatsApp
message **from the task that needed it** — through Salesforce Marketing Cloud and
the Meta WhatsApp Cloud API — and watch delivery, opens and reads land back on
that task's timeline.

The relationship between a task, a contact, a campaign and a message is the
product. Everything else is in service of it.

## Run it

Three terminals, from `orbit/`:

```bash
npm install && npm run db:dev
```

```bash
npm run api
```

```bash
npm run web
```

First run only:

```bash
npm run db:migrate && npm run db:seed
```

Then open http://localhost:3200.

| | |
|---|---|
| Web (customer app) | http://localhost:3200 |
| Operator console (Paarsiv) | http://localhost:3200/console |
| Flight Plan | http://localhost:3200/flight-plan |
| WhatsApp inbox | http://localhost:3200/whatsapp |
| API | http://localhost:3201/v1 |
| API docs (OpenAPI) | http://localhost:3201/docs |
| Dev database | embedded PostgreSQL on **5435** (SchoolOS uses 5433, Sales OS 5434) |

Both providers start mocked (`MOCK_SFMC=true`, `MOCK_WHATSAPP=true`), so the
whole product works end to end with no credentials. Nothing leaves the machine,
message ids are prefixed `mock-`, and every response says so.

## Demo logins

All use `Passw0rd!`

| Email | Role | What they can do |
|---|---|---|
| `shubham@paarsiv.com` | Admin | Everything, including integration config and the audit log |
| `neha@paarsiv.com` | Project manager | Projects, sprints, templates, campaigns, both send channels |
| `arjun@paarsiv.com` | Team lead | Board and sprint, email only |
| `priya@paarsiv.com` | Developer | Tasks and comments — **cannot message customers** |
| `tanvi@paarsiv.com` | Marketing | Templates, campaigns, bulk send |
| `ritu@paarsiv.com` | Agent | One-to-one email and WhatsApp, no bulk |
| `vikram@paarsiv.com` | Viewer | Read only |

The role split is the fastest way to see the permission model: sign in as Priya
and the Send buttons are not there.

## Operator console

Paarsiv's own control plane at **/console** — `ops@paarsiv.com` / `Operator!23`.

It is a separate identity, not a role: operator tokens carry an audience claim
the application rejects, and workspace tokens are refused by the console. That
boundary is what keeps one privilege escalation inside a customer's workspace
from reaching every client's Salesforce credentials.

From it Paarsiv creates workspaces and their first admin, sets plans and seat
caps, suspends and reactivates accounts, resets passwords, decides which backend
each project's data is written to, holds each client's Salesforce credentials,
and opens time-boxed read-only support sessions that are recorded in the
customer's own audit log. See [docs/console.md](docs/console.md).

## The workflow it was built for

1. Open **FNP-107 — Follow up with customer on dispatch delay**
2. **Send email** → pick *Customer Follow-up* → variables fill from the contact
   and the task → review the rendered message, the exact recipient and the
   consent position → send
3. The message appears in the task's Communication panel and on its Activity
   timeline
4. Delivery, open and click events arrive by webhook and update both
5. **Send WhatsApp** → pick an approved template → the same path, and the
   timeline gains Sent → Delivered → Read

Everything stays joined to the task, the project, the contact and the campaign.

## What is built

**Working end to end**

- Auth with rotating refresh-token families, 8 roles, permission-gated routes,
  tenant isolation on every query
- Projects with issue keys (`FNP-101`), customisable statuses, labels and
  validated custom fields
- **Per-project storage** — each project writes its contacts and message history
  to its own client's org — one org per project, enforced by a unique index: a
  Marketing Cloud tenant, a Sales Cloud org (Contact and Activity records,
  upserted by External ID), or Orbit's own database.
  Storage is separate from sending: a Sales Cloud project stores there and sends
  through Marketing Cloud, because Sales Cloud has no sending API. Credentials
  are sealed per client with AES-256-GCM and never returned by the API
- **Project isolation** — a restricted project is invisible to non-members
  across tasks, search, dashboards, reports and the message hub
- **Flight Plan** — the project schedule: a Gantt with start, end, duration in
  working days, dependencies, an expected-date baseline and a slip column.
  Tasks appear on it automatically and a row added there is a real ticket
  immediately, because a plan row *is* a task
- Tasks and subtasks, Kanban board with drag-and-drop that persists, ranked
  backlog with bulk actions, sprints with a burndown that measures against the
  frozen commitment
- Comments with @mentions and internal-only notes, and a task activity timeline
  that includes the messages sent from it
- Contacts with per-channel consent, lists, CSV import with a preview pass, CSV
  export
- Email through SFMC Transactional Messaging; WhatsApp through the Meta Cloud
  API; templates for both, with approval state honoured
- Composer with personalisation, a real preview, test sends, scheduling, draft
  auto-save, consent checks and duplicate-send protection
- Campaigns with an audience breakdown that shows who is skipped and why,
  confirm-count protection, and per-message tracking
- Webhooks for both providers: signature-validated, idempotent, order-tolerant
- WhatsApp inbox: conversations per contact, the 24-hour service window shown
  and enforced, free-text reply while it is open and template-only once it shuts
- Attachments on tasks: drag-and-drop upload, local or S3-compatible storage,
  executable and HTML files refused, downloads served so a browser cannot
  render them
- Dashboard, six reports with CSV export, global search with `project:`,
  `status:`, `assignee:`, `type:` and `is:overdue` filters, notification centre
- Admin: integration status, connection tests with per-check diagnostics, Data
  Extension provisioning — which creates the thirteen tables *and* the
  transactional send definition, verified against a live Marketing Cloud
  tenant — audit log, first-run checklist

**Deliberately left out**

- SSO is architecturally allowed for (role and permission resolution is separate
  from the password check) but not implemented
- Resource levelling and a critical path are not computed. The plan enforces
  dependencies and shows slippage; it does not tell you who is over-committed

## Tests

```bash
npm test
```

106 tests. Unit: rank ordering, template rendering and escaping, the permission
catalogue, the Data Extension field-casing mapping taken from a live tenant, and
the boundary that keeps Orbit's own tables out of a client's Salesforce org.
Integration over a running API: account enumeration, permission enforcement,
issue-key allocation, consent refusal, a consent flag refusing a non-boolean,
duplicate-send protection and the deliberate override, webhook signature
rejection over the raw request bytes rather than a re-serialised copy, tracking
events arriving out of order and replayed, two instances never claiming the same
scheduled message, two Send clicks never mailing a campaign list twice, a
restricted project staying invisible across all five surfaces that claim it —
including the exported CSV — a sprint commitment that does not follow the work,
custom fields refusing a wrong-typed value, plan dependencies (cycles,
breaches, cascade, slippage), attachment type refusal and
round-trip, and the WhatsApp service window. Console: the plane boundary in both
directions, tenant creation, seat and project caps, suspension, password reset,
the last-admin guard, support access being read-only and audited, and the
generated SSJS page being scoped to one client's prefix.

The suite cleans up after itself: every task and plan row it creates is removed
when it finishes. It did not, and the seed degraded on each run — FNP passed 470
tasks and the dashboard began reporting "462 open tasks with nobody on it",
which is the demo the product gets shown with. A task that has messages against
it cannot be deleted (it is part of the record of what was said), so those are
cancelled instead and stay out of the open counts.

The integration suites skip loudly — not silently — if the API is not up. The
webhook tests need `SFMC_WEBHOOK_SECRET` and `WHATSAPP_APP_SECRET`, because the
endpoints refuse every callback without them and a test that never gets past 403
is not a test; they report as skipped, with the reason, rather than passing
vacuously.

## Documentation

| | |
|---|---|
| [Architecture](docs/architecture.md) | Layers, the storage split, and every flow |
| [Operator console](docs/console.md) | The two planes, tenant lifecycle, seats, support access |
| [Data model](docs/data-model.md) | Entities, keys, indexes, and the Data Extension definitions |
| [SFMC setup](docs/sfmc-setup.md) | Installed package, scopes, send definition, webhooks |
| [WhatsApp setup](docs/whatsapp-setup.md) | Cloud API app, number, templates, callbacks |
| [Deployment](docs/deployment.md) | Docker, environments, migrations, what to check |
| [API](http://localhost:3201/docs) | OpenAPI, generated from the code |

## Layout

```
orbit/
├── apps/
│   ├── api/                 NestJS + Prisma
│   │   ├── prisma/          schema, migrations, seed
│   │   └── src/
│   │       ├── auth/        login, tokens, RBAC catalogue
│   │       ├── common/      guards, filters, errors, pagination, rank
│   │       ├── integrations/
│   │       │   ├── sfmc/    auth, client, DEs, email, tracking, content, mock
│   │       │   └── whatsapp/ provider interface + Meta implementation
│   │       ├── console/     the operator control plane (separate identity)
│   │       ├── connections/ per-client credentials, vault, storage router
│   │       ├── plan/        the Flight Plan: scheduling and dependencies
│   │       ├── storage/     file storage: local and S3-compatible drivers
│   │       ├── platform/    activity, notifications, audit
│   │       └── <feature>/   projects, tasks, sprints, contacts, campaigns …
│   └── web/                 Next.js 15, Tailwind v4, TanStack Query, Zustand
└── docs/
```
