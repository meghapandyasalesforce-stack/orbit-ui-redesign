# Salesforce Marketing Cloud setup

Orbit talks to Marketing Cloud with a server-to-server installed package. Every
credential stays in the backend environment — none of these values may ever be
given a `NEXT_PUBLIC_` prefix, because that compiles them into the browser
bundle.

Until you finish this, leave `MOCK_SFMC=true`. The product works fully in mock
mode and reports it everywhere, which is safer than a half-configured live
connection.

## 1. Create the installed package

Setup → Platform Tools → Apps → **Installed Packages** → New.

Add a component: **API Integration**, integration type **Server-to-Server**.

Grant exactly these scopes:

| Scope | Why Orbit needs it |
|---|---|
| `data_extensions_read` | Reading rows back, and the connection test |
| `data_extensions_write` | Writing contacts, sends and tracking events |
| `email_send` | Transactional Messaging API |
| `email_read` | Send definition status |
| `saved_content_read` / `saved_content_write` | Publishing templates to Content Builder |
| `list_and_subscribers_read` / `list_and_subscribers_write` | Subscriber keys |
| `tracking_events_read` | Polling events a webhook missed |

Nothing else. A package with `automations_execute` can start a running journey,
and Orbit has no reason to.

Copy the Client Id, Client Secret and the three tenant-specific endpoints.

## 2. Environment

```bash
SFMC_CLIENT_ID=…
SFMC_CLIENT_SECRET=…
SFMC_AUTH_URL=https://YOUR_SUBDOMAIN.auth.marketingcloudapis.com/
SFMC_REST_BASE_URL=https://YOUR_SUBDOMAIN.rest.marketingcloudapis.com/
SFMC_SOAP_BASE_URL=https://YOUR_SUBDOMAIN.soap.marketingcloudapis.com/
SFMC_ACCOUNT_ID=            # MID, only if the package spans business units
SFMC_EMAIL_DEFINITION_KEY=orbit-transactional-email
SFMC_DE_PREFIX=APP_
SFMC_FOLDER_ID=            # Data Extension folder id — see below
SFMC_MIRROR=true
MOCK_SFMC=false
```

The API refuses to boot with `MOCK_SFMC=false` and missing credentials, rather
than looking healthy until the first send.

## 3. Find the Data Extension folder id

In Email Studio open **Data Extensions**, click the folder Orbit's tables should
live in — create an "Orbit" folder first if you want them grouped — and copy the
number from the end of the address bar. Set it as `SFMC_FOLDER_ID`, or as
**folderId** on the client's connection in the operator console.

This is a manual step for a reason worth knowing. Creating a Data Extension over
REST requires a `categoryId`, and Marketing Cloud has no REST endpoint that
lists Data Extension folders — `/asset/v1/content/categories` returns Content
Builder's asset tree, which is a different tree. Folders are reachable only
through the SOAP `DataFolder` object, and a server-to-server package is often
not permitted to use SOAP at all: the tenant this was verified against answers
`OverallStatus: Error` with an empty status message for **every** SOAP retrieve,
including object types its granted scopes plainly cover.

Orbit still tries SOAP when no folder id is set, so a package that does have
SOAP access gets an "Orbit" folder created for it automatically. Without either,
provisioning fails with `SFMC_FOLDER_ID_REQUIRED` and names this step, rather
than reporting the raw "A valid categoryId must be provided".

## 4. Provision the Data Extensions

Admin → Integrations → **Provision Data Extensions**, or:

```bash
curl -X POST https://your-api/v1/admin/integrations/sfmc/provision \
  -H "Authorization: Bearer <admin token>"
```

This creates any **client-scoped** extension that does not already exist —
eight of the thirteen in the catalogue. The other five hold Orbit's own
operational data (workspaces, users, comments, notifications, the audit trail)
and are never created in a customer's org.

Existing extensions are left untouched — altering a live DE from an app deploy
is how a marketer loses the column their journey filters on. The full field list is in
[data-model.md](data-model.md).

`APP_Contacts` is created sendable, keyed on `ContactKey` against Subscriber Key.

The same call also creates the send definition (step 5), because a connection
with every table and no send definition provisions "successfully" and then fails
its own test.

## 5. The send definition

Provisioning creates this for you: a Content Builder email whose subject and
body are AMPscript placeholders, and a Transactional Messaging definition keyed
to `SFMC_EMAIL_DEFINITION_KEY` pointing at it. The placeholders are the point —
a transactional send takes its subject and body from the recipient attributes on
each message, so the asset is a shell and the authored copy stays in Orbit,
editable without an SFMC login.

An existing definition with that key is left alone. A client who has already
wired theirs to a reviewed, brand-approved asset should not have Orbit quietly
repoint it.

To build it by hand instead, it must accept these attributes:

| Attribute | Contents |
|---|---|
| `Subject` | Rendered subject line |
| `HtmlBody` | Rendered HTML |
| `TextBody` | Plain-text part |

## 6. Event notifications

Marketing Cloud → Setup → **Event Notification Service**, subscribed to:

- `TransactionalSendEvents`
- `TransactionalSendDeliveryEvents`
- `TransactionalSendOpenEvents`
- `TransactionalSendClickEvents`
- `TransactionalSendBounceEvents`

Callback URL: `https://your-api/v1/webhooks/sfmc`

Orbit authenticates the callback with a shared secret sent as `X-Orbit-Signature`.
Generate one and set it as `SFMC_WEBHOOK_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

If `SFMC_WEBHOOK_SECRET` is unset the endpoint refuses every callback. That is
intentional: an open endpoint that writes delivery status lets anyone mark a
customer's message as read.

The events carry the `messageKey` Orbit chose at send time — its own
communication id — so no lookup table is needed.

## 7. Test it

Admin → Integrations → **Test connection**. Four checks, in the order a real
setup fails:

| Check | What a failure means |
|---|---|
| Authentication | Client id or secret is wrong, or the package is in another business unit |
| REST API | The REST base URL does not belong to this tenant |
| Data Extension access | Provisioning has not run, or `data_extensions_read` is missing |
| Email capability | The send definition key does not exist, or `email_send` is missing |

If authentication fails the rest are skipped — running them would produce four
identical auth errors and hide the one that matters.

## What a live tenant does differently

Everything below was found by running against a real Marketing Cloud account,
not by reading the documentation. Each is handled in code; they are recorded
because the next person to touch this will otherwise re-discover them one 400 at
a time.

**Creating a Data Extension rejects the documented field shape.** The endpoint
refuses one missing property per request, so it takes five round trips to learn
that `ordinal`, `isNullable`, `isTemplateField` and `mustOverride` are all
"required for Field" — even though every value is the obvious default and the
docs list them as optional.

**`Decimal` needs a length and a scale**, and `EmailAddress` needs a length too.
The error for a missing email length says the opposite of what is wrong —
"Length is invalid for field F because it does not have a data type of Text" —
so it reads as though the length is the problem rather than its absence.

**Rows read back lower-cased.** A field written as `EmailAddress` returns as
`emailaddress`. `restoreFieldCase` puts the declared casing back on every row
`lookup()` returns; without it a caller gets the right value from the mock and
`undefined` from a real tenant.

**SOAP may be closed even when the scopes are open.** See step 3.

## Ongoing

**Rate limits.** The client retries 429s with exponential backoff and honours
`Retry-After`. Bulk sends are sequential rather than parallel, which is slower
and stays inside the tenant's budget.

**Mirror drift.** If a mirror write fails it is logged and dropped, so the local
record is authoritative. Admin → **Resync contacts** re-pushes everything.

**Rotating the secret.** Update `SFMC_CLIENT_SECRET`, restart the API — the
token cache is in-memory only, so nothing stale survives a restart.
