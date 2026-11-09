# WhatsApp setup — Meta Cloud API

Orbit sends WhatsApp through the Meta Cloud API directly. The access token stays
in the backend: a Cloud API token can send from your business number to any
number in the world, so exposing it hands over the phone.

Leave `MOCK_WHATSAPP=true` until this is finished.

## 1. App and number

1. developers.facebook.com → **Create App** → Business
2. Add the **WhatsApp** product
3. Attach a WhatsApp Business Account, and a phone number that is **not**
   registered to the consumer WhatsApp or WhatsApp Business app
4. Generate a **permanent** token via System User (Business Settings → System
   Users → Generate Token, with `whatsapp_business_messaging` and
   `whatsapp_business_management`). The 24-hour token in the dashboard is for
   the first curl and nothing else.

## 2. Environment

```bash
WHATSAPP_ACCESS_TOKEN=…            # system user token
WHATSAPP_PHONE_NUMBER_ID=…         # the number's id, not the number
WHATSAPP_BUSINESS_ACCOUNT_ID=…     # WABA id
WHATSAPP_API_VERSION=v21.0
WHATSAPP_APP_SECRET=…              # App settings → Basic → App Secret
WHATSAPP_VERIFY_TOKEN=…            # any random string you also paste into Meta
MOCK_WHATSAPP=false
```

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

## 3. Webhooks

WhatsApp → Configuration → **Webhooks**:

- Callback URL: `https://your-api/v1/webhooks/whatsapp`
- Verify token: whatever you set as `WHATSAPP_VERIFY_TOKEN`
- Subscribe to **messages** (covers both delivery statuses and inbound replies)

Meta verifies with a `GET` carrying `hub.challenge`; Orbit echoes it only when
the token matches.

Every `POST` is verified against `X-Hub-Signature-256`, an HMAC of the **raw**
body using the app secret. Orbit verifies the raw bytes — re-serialising parsed
JSON reorders keys and the signature stops matching. An unsigned or mis-signed
callback is refused.

This is asserted in the test suite in both directions: a pretty-printed body
with a matching raw-byte signature is accepted, and a signature computed over
the re-serialised copy is refused. The second half is the one that matters — it
fails if anyone changes the handler to hash `JSON.stringify(body)`, which would
otherwise show up only as callbacks silently ceasing to work in production.

## 4. Templates

Meta must approve the wording before you can message anyone outside a 24-hour
customer service window. Orbit will not send an unapproved template — it refuses
locally rather than letting Meta reject it with an error the sender cannot act
on.

Create templates in the WhatsApp Manager, then Templates → **Sync from Meta** in
Orbit. The sync treats Meta's status as the truth, because it is: a template you
believe is approved but they rejected would fail on every send.

Variables are positional:

```
Hello {{1}}, your order {{2}} has been dispatched and arrives by {{3}}.
```

The parameter count must match the approved body exactly. Orbit checks this
before the API call and tells the sender which variable is empty.

Categories: **UTILITY** for order and task updates, **MARKETING** for anything
promotional (more expensive, stricter opt-in), **AUTHENTICATION** for codes.

## 5. Opt-in

WhatsApp opt-in is a platform rule, not a preference. Messaging without it draws
blocks, blocks drop the number's quality rating, and a low rating cuts the
sending limit — so the cost lands on the business, not the recipient.

Orbit models this as `whatsappConsent` on the contact:

- Recorded per contact, timestamped, and every change is audited
- Checked before every send, one-to-one and bulk
- A one-to-one send can be overridden with an explicit acknowledgement, which is
  written to the audit log against the sender's name
- A bulk campaign **cannot** be overridden. Consent is a per-person fact, and a
  single click should not be able to wave it away for a whole list.

## 6. Test it

Admin → Integrations → **Test connection**:

| Check | What it verifies |
|---|---|
| Credentials | Token, phone number id and WABA id are all set |
| Phone number | Display name, number and current quality rating |
| Business account | The WABA is reachable with this token |
| Template access | Templates can be listed |
| Webhook secret | App secret and verify token are set, so callbacks can be authenticated |

Quality rating is worth watching: it is the early signal that opt-in hygiene is
slipping.

## Message ids

Meta returns a `wamid.…` id, stored as `providerMessageId`. Status callbacks
carry the same id, which is how Orbit matches `sent → delivered → read` back to
the task the message came from.

## Inbound replies

A customer's reply is stored as an inbound communication, matched to the contact
by number, and attached to the task their last outbound message came from — so
the answer appears under the question. There is no reply-from-Orbit inbox yet;
that is the next piece of this module.
