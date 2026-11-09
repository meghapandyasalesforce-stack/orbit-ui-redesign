# Architecture

## The layers

```
Browser (Next.js)
   │  REST + JWT
   ▼
Controllers            validation, permissions, HTTP shape
   │
   ▼
Services               business rules: consent, dedupe, rendering, transitions
   │
   ▼
Repositories           where a record lives, and what else must be told
   │
   ├──────────────► PostgreSQL (Prisma)
   └──────────────► Integration layer
                       ├── SFMC        auth · client · DEs · email · tracking · content
                       └── WhatsApp    provider interface → Meta Cloud API
```

Nothing above the integration layer knows what an access token, a Data Extension
key or a Meta phone-number id is. A service asks `SfmcEmailService.send()` and
gets back an accepted flag and a message id.

## Why the storage is split

The brief said to use Data Extensions as the store "wherever practical". The
honest answer is that this is practical for some data and actively harmful for
the rest, so the split is deliberate and documented rather than uniform.

**PostgreSQL is the system of record for what the product reads and edits** —
organisations, users, projects, tasks, sprints, comments. These are joined on
every screen, filtered constantly and need referential integrity. A board render
touches five tables and must come back in tens of milliseconds. Data Extensions
have no joins, no foreign keys, no transactions and a per-tenant API rate limit;
building a Kanban board on them would produce a product that is slow, wrong
under concurrency, and capable of exhausting the tenant's API budget by being
used.

**Marketing Cloud is the system of record for the marketing surface** — the
contact profile a send is addressed to, the send records and the tracking
events. That data belongs where the journeys, segments and reports live.

**Some application records are mirrored into Data Extensions**
(`APP_Projects`, `APP_Tasks`, `APP_Sprints`) so a marketer building a journey
can filter on "open tasks in project FNP" without Orbit being in the request
path. Mirrors are
upserts on the primary key, so replay is idempotent and the whole mirror can be
rebuilt from Postgres at any time.

**Orbit's own operational data never leaves Postgres.** The catalogue labels
each extension `CLIENT` or `PLATFORM`, and only `CLIENT` ones are provisioned
into a customer's org. The workspace list, the user list, the audit trail and
task comments are `PLATFORM`: `Organizations` is every tenant Paarsiv runs,
`Users` is every account across all of them, and comments include notes marked
internal-only. A table for any of those sitting inside one client's Marketing
Cloud is a leak waiting for a future write path to find it — and they were being
created there, empty, until this distinction existed. The control plane runs
entirely on Orbit's database; nothing an operator does in the console reaches a
client's tenant.

Provisioning, the connection test and the generated SSJS page all read
`CLIENT_DATA_EXTENSIONS` rather than the full catalogue, and a test pins the
five platform tables by name so the boundary cannot be edited away by accident.

The catalogue in `data-extensions.catalog.ts` labels each extension `SOURCE` or
`MIRROR`, and `SfmcDataExtensionService.upsert()` treats them differently: a
mirror write that fails is logged and dropped, because losing a copy must never
break a user's edit, while a source write that fails throws, because the app must
not claim something reached Marketing Cloud when it did not.

Every write goes through a repository (`ContactRepository`,
`CommunicationRepository`), so moving a boundary later is a change to one file.

## Two planes

The application and the operator console share a process but not an identity.
`PlatformOperator` is its own table, console tokens carry `aud: orbit-console`,
and each guard rejects the other's tokens. Client credentials and storage
routing live only on the console. Full reasoning in [console.md](console.md).

## Per-project storage

**One client org holds exactly one project.** A `ProjectConnection` and a
`Project` are one-to-one, enforced by a unique index on `Project.connectionId`
rather than by a check in a service — two operators assigning two projects to
the same tenant at the same moment would both pass a read-then-write check, and
one client's Salesforce would end up holding another client's work. The API
check exists on top of it only so the message can name the project already
there.

That constraint is also what makes mirroring `Projects`, `Tasks` and `Sprints`
safe: because the org holds one project, its tables cannot contain a second
client's work by construction, rather than by remembering to filter.

A project's `dataResidency` decides where its **contacts and message history**
are written: the client's Marketing Cloud, their Sales Cloud, or Orbit's own
database. `StorageRouter` resolves it per project and caches for 30 seconds;
`SfmcCredentialResolver` turns that into one client's credentials, and the whole
SFMC stack — auth, client, Data Extensions, email, Content Builder, tracking —
takes those credentials rather than reading the environment.

The token cache is keyed by connection id. Sharing it across clients would not
be a performance bug, it would be a cross-client data leak.

An incomplete connection is refused rather than falling back to the workspace
credentials, because the fallback would write one client's data into another's
tenant and nobody would notice for weeks.

Operational data — tasks, sprints, comments, board order — is always in
Postgres, whatever the residency setting says.

### Storage is not the same question as sending

Where a project's records live and where its messages go out from are two
different decisions, and treating them as one was a bug worth naming.

Sales Cloud is a CRM. It stores contacts and activity history; it has no
transactional email API and no WhatsApp. So a project routed to a client's Sales
Cloud **stores** there and **sends** through Marketing Cloud — the client's own
tenant if they have one, otherwise the workspace's — and the record of the send
is written back to Salesforce as an Activity afterwards.

`SfmcCredentialResolver` has two entry points for exactly this reason:
`forProject()` answers "whose org does this data belong in?" and `forSending()`
answers "whose tenant does this message leave from?". Before the split, every
send from a Sales Cloud project failed with a confusing storage error — which
would only have surfaced on the first client who had Sales Cloud and no
Marketing Cloud.

| Project routed to | Contacts and history | Messages leave via |
|---|---|---|
| Client Marketing Cloud | their Data Extensions | their Marketing Cloud |
| Client Sales Cloud | their Contact and Activity records | workspace Marketing Cloud |
| Orbit backend | Postgres | workspace Marketing Cloud |

### Reading Data Extensions without spending the REST limit

SSJS on a CloudPage reads a Data Extension through the platform, not the REST
API, so it does not consume the tenant's API allowance. The console generates
that page per connection (`/console/tenants/:org/connections/:id/ssjs`), scoped
to that client's Data Extension prefix, with a shared secret whose hash — not
the secret — is embedded in the page.

What this does not solve, and why the transactional core stays in Postgres:
Data Extensions have no transactions and no unique constraints. Issue-key
allocation increments a counter, so two simultaneous creates would both read
100 and both write 101, and nothing would reject the second. The same applies to
board ranks under concurrent drags and to the duplicate-send guard, which is a
unique index doing the work.

## Authentication

```
POST /auth/login
   → verify password (bcrypt; equal work for unknown accounts)
   → sign a 15-minute access token: sub, org, role, permissions
   → mint a refresh token, store only its SHA-256, tag it with a family id
   → return both plus the session user

Access token expires
   → POST /auth/refresh rotates it: old token revoked, new one issued in the
     same family
   → presenting an already-rotated token means it leaked, so the entire family
     is revoked and the session ends

Role or active state changes
   → every refresh token for that user is revoked, so a demoted user cannot
     keep an old role beyond the access token's 15 minutes
```

Permissions are resolved from the role at token-signing time and carried in the
token, so a request needs no database lookup to be authorised. `JwtAuthGuard`
runs, then the throttler, then `PermissionsGuard`.

## Multi-tenancy

Every tenant-scoped table carries `organizationId`, every composite index leads
with it, and every service query filters on `user.organizationId` taken from the
token — never from the request body or a path parameter. A `findFirst` with both
`id` and `organizationId` is the standard shape, so a valid id from another
tenant returns 404 rather than data.

## Project isolation

A restricted project is visible only to its members. `ProjectScopeService`
answers "which project ids may this caller read?" once, and every surface that
touches project data spreads its `where` fragment: tasks, search, the dashboard,
the message hub, the plan, and reports.

Reports was the one that did not. It filtered on `organizationId` alone, so a
developer belonging to no relevant team could read the name, status, task counts
and overdue count of every restricted project in the workspace — through
`/reports/project-progress`, which the endpoint's own description promised was
covered. Now every report is scoped, including the per-person totals in
`team-performance`: an unscoped count leaks by arithmetic, since "40 open tasks"
against three the reader can account for says precisely how much is hidden and
on whose account.

Two details worth keeping:

- **Nullable links stay visible.** A contact or message with no project belongs
  to no client, so `filterNullable` keeps it — hiding the shared contact book
  would break the product without protecting anyone.
- **An explicit request is refused, not emptied.** Asking for a report on a
  project you may not see returns 404. A bare filter would answer "nothing
  here", which reads as an empty project rather than one you cannot see.

`visibleProjectIds` returns `null` for callers holding `projects.read.all`,
which means "add no clause at all" — an empty array would mean the opposite, and
conflating the two is how this kind of filter fails open.

## Task flow

```
POST /tasks
   → project resolved and checked against the caller's org
   → status validated against the project's own workflow
   → custom field values validated against their definitions
   → transaction: increment project.issueCounter, insert with key FNP-<n>
   → rank minted above the current top card
   → activity: "created this task"
   → notification to the assignee (never to the actor)
```

The counter increment and the insert share a transaction so two simultaneous
creates cannot both take `FNP-104`.

Board and backlog ordering use lexicographic ranks (`common/lib/rank.ts`). A drag
sends the neighbours it was dropped between, and only the dragged row is written
— no renumbering, no lock, and two people dragging at once cannot produce a list
that disagrees with itself.

## The Flight Plan

A plan row is a task. There is no plan-item table.

That is the load-bearing decision in the module. The alternative — a separate
schedule entity that mirrors tasks — needs syncing in both directions, and the
failure mode is a Gantt chart that quietly disagrees with the board about what
is happening. Making them the same record removes the class of bug entirely:
tasks appear on the plan because they *are* the plan, and a row added on the
plan is a ticket before the dialog closes.

What scheduling adds on top of a task:

| Field | Why it exists |
|---|---|
| `startDate` / `dueDate` | The bar |
| `durationDays` | Working days. Stored, not derived, so a row can be scheduled by duration before either date is known |
| `baselineDueDate` | The end date first committed to. Without it, moving a date rewrites history and every plan looks on time |
| `TaskDependency` | "This cannot start until that finishes", with optional lag |

Two of start, end and duration are enough — the third is derived, skipping
weekends, because "it starts Monday and takes five days" is how people actually
plan.

Three rules are enforced on write rather than drawn and left wrong:

- **No cycles.** A breadth-first walk from the proposed successor refuses the
  edge if it can already reach the predecessor. A plan that depends on itself
  has no schedule at all.
- **No starting before your predecessor finishes.** Refused with the date and
  the blocking issue key, and overridable with an explicit flag — sometimes the
  overlap is real.
- **Cascade is opt-in.** Pushing a task can push everything downstream with it,
  because "the whole thing moved a week" is a real instruction; but it happens
  only when asked, since silently rewriting twenty dates is not.

The chart itself is plain divs on a day grid. The hard parts are the dependency
arrows, the baseline ghost and keeping the row list locked to the timeline —
none of which a charting library would solve.

## Attachments

`FileStorageDriver` has two implementations: local disk (the default, and
single-instance only — `describe()` says so and the admin screen shows it) and
any S3-compatible bucket. Files never go near a Data Extension.

Uploads are refused by extension *and* declared MIME type, because either can be
lied about independently. Downloads are always served as
`application/octet-stream` with `nosniff` and a sandbox CSP, so an uploaded file
cannot execute in the workspace's own origin. Storage keys are opaque, prefixed
with the tenant, and resolved through a path-traversal guard.

## Email flow

```
POST /email/send
   → resolve contact and task within the tenant
   → consent gate: refuse unless the contact consented, or the caller passed an
     explicit override (which is audited)
   → render subject and body; a variable with no value aborts the send
   → dedupe key = sha256(org, channel, recipient, subject, day) — a repeat is
     refused unless allowDuplicate
   → persist Communication as QUEUED, mirror to APP_Communications
   → SfmcEmailService.send() with messageKey = our communication id
   → apply SENT or FAILED, append a CommunicationEvent
   → activity on the task; notification to the sender if it failed; audit either way
```

Choosing the `messageKey` ourselves is what makes tracking work: a callback
hours later carries our own id, so it needs no lookup table to find the task.

Scheduled sends are stored `SCHEDULED` and picked up by a once-a-minute job. It
does not select them and then send — it claims them with a single
`UPDATE ... FOR UPDATE SKIP LOCKED`, so running several API instances cannot
deliver the same message twice. See [deployment.md](deployment.md#scaling).

## WhatsApp flow

Identical in shape, with three differences forced by the channel: only approved
templates may be sent, variables are positional and their count must match the
approved body exactly, and opt-in is a platform rule rather than a preference —
so the consent gate is worded differently and harder to wave through.

## Campaign flow

A campaign is the one place the product messages many people at once, so the
guards are stricter than a one-to-one send:

- **Marketing consent as well as channel consent.** A bulk send is marketing; a
  reply from a task is not. `rejectionReason()` is the single place that decides,
  and the audience screen reports each reason back — who is dropped, and why —
  before anyone commits.
- **A confirm count.** The client sends back the number it showed the user. If
  the audience changed between the dialog and the click, the send stops rather
  than reaching people nobody agreed to.
- **One sender wins.** The campaign is claimed with an atomic
  `updateMany ... where status not in (RUNNING, COMPLETED)`. The status check
  above it is read-then-write and two clicks a few milliseconds apart both
  passed it — measured at six contacts and eleven messages, five people mailed
  twice. Campaign sends set `allowDuplicate`, so the per-message dedupe guard
  does not catch this; the claim is the only thing that does.
- **Sequential, with each result written before the next send.** Slower than
  firing them in parallel, and deliberate: if the process dies halfway the
  record shows exactly who was reached, and a resend skips them.

A template whose variables cannot be filled from the contact — anything
referring to a task — fails the render rather than sending a message with gaps
in it.

## Webhook flow

```
POST /webhooks/sfmc          POST /webhooks/whatsapp
   shared-secret header         X-Hub-Signature-256 over the raw body
        │                              │
        └──────────────┬───────────────┘
                       ▼
        insert WebhookEvent (provider, externalId) — unique
                       │
          conflict? ───┴──► drop as a duplicate, answer 200
                       │
                       ▼
        map the provider's event onto a CommunicationStatus
                       │
                       ▼
        applyStatus(): timestamps are never overwritten, and the status only
        moves forward — an open arriving before its delivery event cannot walk
        the record backwards
                       │
                       ▼
        activity on the task; notify the sender on failure only
```

Signature verification uses the raw request bytes, because re-serialising parsed
JSON changes key order and the HMAC stops matching. Comparisons are
constant-time. Unmatched events are stored and answered 200 — a 500 makes the
provider retry the same event indefinitely.

## Error handling

One filter produces one envelope:

```json
{
  "success": false,
  "error": { "code": "SFMC_AUTH_ERROR", "message": "Unable to authenticate with Salesforce Marketing Cloud" },
  "requestId": "…",
  "path": "/v1/email/send",
  "timestamp": "…"
}
```

`IntegrationError` carries two messages: a `userMessage` for the toast and a
`providerBody` for the log. Only the first crosses the API boundary.

The SFMC client handles the provider's failure modes in one place: 401 triggers
one re-authentication, 429 respects `Retry-After` and otherwise backs off
exponentially with jitter, 5xx retries, 4xx does not.

## Logging

One structured line per request — request id, tenant, actor, path, duration,
outcome. Integration calls log their own line with provider, operation, status,
duration and attempt number. Recipient addresses are masked in provider logs;
tokens and secrets are never logged at all.

## Performance

Lists paginate (default 50, hard cap 200) and filter server-side. Counts that
would be N+1 — task counts per project, send statistics per campaign, workload
per person — are single `groupBy` queries joined in memory. Data Extension writes
batch at 50 rows. The board loads one query and groups it in the service rather
than one query per column.
