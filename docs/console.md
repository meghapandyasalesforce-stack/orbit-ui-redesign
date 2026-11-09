# The operator console

Orbit has two planes, and they do not share an identity.

| | Application | Console |
|---|---|---|
| Who | A customer's team | Paarsiv staff |
| Where | `/` | `/console` |
| Identity | `User`, scoped to one workspace | `PlatformOperator`, no workspace |
| Token | no audience claim | `aud: orbit-console` |
| Session | 15-minute access, 30-day refresh | 10-minute access, 7-day refresh |
| Sees | their own workspace | every workspace |

Sign in: `ops@paarsiv.com` / `Operator!23` (seeded).

## Where the console's own data lives

Orbit's database, always. Operators, workspaces, plans, seat caps, client
credentials and routing decisions are Postgres rows — none of it is written to
any customer's Salesforce org, and there is no code path that could.

What the console *decides* is where a **project's** data goes: the client's
Marketing Cloud, their Sales Cloud, or Orbit's own database. That is a setting
the console owns, not data the console stores elsewhere.

Only client-scoped Data Extensions are provisioned into a customer's org — see
[architecture.md](architecture.md#why-the-storage-is-split).

## Why it is separate

A workspace admin manages their own team and workflow. An operator holds *other
people's* Salesforce credentials and decides which backend each client's data is
written to. Those are different jobs with different blast radii.

If the operator surface were a permission on `User`, then one privilege
escalation inside any single tenant would reach every client's Marketing Cloud
credentials. A separate identity with its own token audience means a workspace
token is not a valid credential on the console **at all** — whatever role it
carries, however it was obtained.

The check runs both ways, and both directions are tested:

- `JwtAuthGuard` rejects any token carrying an audience, so an operator token
  cannot act as a workspace user with no organisation and run every query
  unscoped.
- `ConsoleGuard` rejects any token without the console audience.
- The tenant API has no client-credential routes at all — `/v1/connections`
  returns 404.

## What lives here

**Workspace lifecycle.** Create a workspace with its first admin and the default
board columns in one step, because a workspace missing either needs an operator
to repair it by hand. Suspend and reactivate; suspension revokes every refresh
token immediately rather than letting sessions drain, and the customer is told
why at the login screen.

**Plans and seats.**

| Plan | Admins | Users | Projects |
|---|---|---|---|
| Trial | 2 | 10 | 3 |
| Standard | 5 | 50 | 25 |
| Enterprise | 20 | unlimited | unlimited |

Limits are stored per tenant, not derived from the plan at read time, so one
client can be given more admin seats without moving their plan. Enforced on
write, and a cap cannot be set below current usage — that would leave a customer
over quota with no way back.

**People.** Create workspace users, reset passwords, disable accounts. A reset
also revokes that user's sessions: if the reason for the reset is a compromised
account, leaving the attacker's refresh token alive makes it pointless. The last
active admin cannot be disabled.

**Storage routing.** Which backend each project writes to — the client's
Marketing Cloud, their Sales Cloud, or Orbit's own database. **One client org,
one project**: assigning a second project to an org that is taken is refused,
and names the project already there. Any number of projects may share Orbit's
own storage — they are separated by tenant and project id there. This decides where
records are *stored*, not where messages are *sent from*: a Sales Cloud project
still sends through Marketing Cloud, because Sales Cloud has no sending API. See
[architecture.md](architecture.md#storage-is-not-the-same-question-as-sending).

**Sales Cloud setup.** A Sales Cloud connection needs a connected app with the
JWT bearer flow, an integration user who has pre-authorised it, and a unique
**External ID** text field on Contact — `Orbit_Contact_Id__c` by default. The
connection test checks for that field specifically, because without it every
upsert silently becomes an insert and the client accumulates a duplicate contact
per sync.

**Client orgs.** One connection per client Salesforce org, with credentials
sealed by the vault. Test and provision per org, so a failure names the client
whose tenant is broken rather than reporting that "SFMC" is down.

A Marketing Cloud connection also carries a **Data Extension folder id**. It is
the one value that cannot be discovered from the client's credentials — SFMC
exposes no REST endpoint listing Data Extension folders, and the SOAP object
that does is often closed to a server-to-server package. Provisioning fails with
a message naming this field rather than the provider's raw error. See
[sfmc-setup.md](sfmc-setup.md).

**Operator accounts.** Owners can create and disable other operators. The last
owner cannot be disabled, and nobody can disable themselves. Console passwords
require 12 characters against the application's 8, because the credential
reaches every client.

## Support access

Support work needs to see what the customer sees. The alternatives — operators
knowing customer passwords, or a permanent back-door account in every tenant —
are worse in every direction, so Orbit issues a deliberately narrow session:

- **read-only**, so nothing can be changed while "helping"
- **fifteen minutes**, not a working day
- a **written reason is required**, and it is recorded in *the customer's own*
  audit log where they can see it
- the token names the operator, so the trail never reads "admin did it"

Verified in the test suite: the session reads projects and gets **403** on any
write.

## Audit

Operator actions land in the tenant's audit log with `actorLabel` set to the
operator's name and email. `actorId` is a foreign key to `users`, so an operator
id cannot go there — before `actorLabel` existed, every operator write failed
its foreign key and was swallowed by the tolerant logger, and the control plane
had no trail at all.

`GET /console/audit` reads across every workspace; the tenant's own audit screen
shows the same rows for their workspace only.

## Deployment

The console is a separate NestJS module mounted on the same API. That is fine
for now and deliberately easy to change: it can move behind a VPN, an IP
allow-list, or its own deployment without untangling it from the application.

Set `CONSOLE_ACCESS_TTL` to change the operator session length, and
`ORBIT_CREDENTIAL_KEY` to the key that seals client credentials. In production a
missing credential key is fatal at boot rather than silently falling back.
