/**
 * Integration tests against a running API.
 *
 * These exercise the paths that unit tests cannot honestly cover: tenant
 * isolation, permission enforcement, the consent gate, duplicate-send
 * protection and the task timeline. They need the API and a seeded database:
 *
 *   npm run db:dev · npm run api · npm run db:seed · npm test
 *
 * If the API is not listening the suite skips rather than failing, so a unit
 * test run in CI without a database is still meaningful.
 */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { PrismaClient } from '@prisma/client';

const API = process.env.TEST_API_URL ?? 'http://localhost:3201/v1';

/**
 * Every task and plan row this suite creates, removed when it finishes.
 *
 * Without this the seed degrades on each run — FNP grew past 470 tasks across
 * repeated runs and the dashboard began reporting "462 open tasks with nobody
 * on it". The demo data is what the product gets shown with, so a suite that
 * quietly inflates it is breaking something real.
 */
const scratchTasks = new Set<string>();

/**
 * The webhook shared secret, as the running API has it.
 *
 * It lives in the API's own .env rather than this process's environment, so
 * reading `process.env` alone would leave the tracking tests passing without
 * asserting anything — the endpoint refuses every callback when the secret is
 * unset, and a test that never gets past 403 is not a test.
 */
function webhookSecret(): string | undefined {
  if (process.env.SFMC_WEBHOOK_SECRET) return process.env.SFMC_WEBHOOK_SECRET;
  try {
    const env = readFileSync(new URL('../.env', import.meta.url), 'utf8');
    return /^SFMC_WEBHOOK_SECRET=(.+)$/m.exec(env)?.[1]?.trim() || undefined;
  } catch {
    return undefined;
  }
}

const SFMC_SECRET = webhookSecret();

after(async () => {
  if (scratchTasks.size === 0) return;
  const token = await login('shubham@paarsiv.com');

  // A task that has messages against it cannot be deleted — it is part of the
  // record of what was said to a customer, and the product says to cancel it
  // instead. The send tests attach messages to whatever task they pick up, so
  // some of these come back 400. Cancelling keeps them out of the open counts
  // rather than leaving them on the board.
  let cancelStatusId: string | undefined;

  for (const id of scratchTasks) {
    const removed = await call(`/tasks/${id}`, { method: 'DELETE', token });
    if (removed.status < 300) continue;

    const { body: task } = await call<{ projectId: string }>(`/tasks/${id}`, { token });
    if (!task?.projectId) continue;

    if (!cancelStatusId) {
      const { body: statuses } = await call<{ id: string; category: string }[]>(
        `/workflow/statuses?projectId=${task.projectId}`,
        { token },
      );
      cancelStatusId = statuses.find((status) => status.category === 'CANCELLED')?.id;
    }
    if (cancelStatusId) {
      await call(`/tasks/${id}`, { method: 'PATCH', token, body: { statusId: cancelStatusId } });
    }
  }
  scratchTasks.clear();
});

/** Meta signs callbacks with the app secret; same .env caveat as above. */
function envValue(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  try {
    const env = readFileSync(new URL('../.env', import.meta.url), 'utf8');
    return new RegExp(`^${name}=(.+)$`, 'm').exec(env)?.[1]?.trim() || undefined;
  } catch {
    return undefined;
  }
}

const META_SECRET = envValue('WHATSAPP_APP_SECRET');
const META_VERIFY_TOKEN = envValue('WHATSAPP_VERIFY_TOKEN');

async function call<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    /** Webhook callbacks authenticate with a header, not a bearer token. */
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; body: T }> {
  const response = await fetch(`${API}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers ?? {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  const body = text ? (JSON.parse(text) as T) : (undefined as T);

  // Recorded here rather than in each test: a plan row is a task too, and the
  // next test someone adds should not have to remember. Cleared in the teardown
  // below.
  const created = body as { id?: string } | undefined;
  if (
    response.status === 201 &&
    options.method === 'POST' &&
    (path === '/tasks' || path === '/plan/items') &&
    created?.id
  ) {
    scratchTasks.add(created.id);
  }

  return { status: response.status, body };
}

/**
 * Tokens are cached per account. The login endpoint is deliberately throttled
 * to ten attempts a minute, and a suite that logs in for every test would trip
 * its own rate limiter and fail for a reason that has nothing to do with the
 * behaviour under test.
 */
const tokens = new Map<string, string>();

async function login(email: string): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;

  let attempt = await call<{ accessToken: string }>('/auth/login', {
    method: 'POST',
    body: { email, password: 'Passw0rd!' },
  });

  // Running the suite twice inside a minute can exhaust the login throttle,
  // which would fail tests for a reason unrelated to what they assert. Waiting
  // out the window once is cheaper than weakening the rate limit for tests.
  if (attempt.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    attempt = await call<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: { email, password: 'Passw0rd!' },
    });
  }

  if (attempt.status !== 200 || !attempt.body?.accessToken) {
    throw new Error(`Could not sign in as ${email}: HTTP ${attempt.status}`);
  }

  tokens.set(email, attempt.body.accessToken);
  return attempt.body.accessToken;
}

/**
 * Resolved at module load, before any suite is registered. The test runner
 * evaluates `skip` when it registers a suite, so a value that arrives later —
 * from a `before` hook, say — would leave every suite silently skipped and the
 * run still green, which is the worst outcome a test file can have.
 */
const reachable = await (async () => {
  try {
    const response = await fetch(`${API}/health`, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
})();

if (!reachable) {
  console.log(
    `API not reachable at ${API} — integration tests skipped. ` +
      'Run: npm run db:dev, npm run api, npm run db:seed',
  );
}

const skip = reachable ? false : 'API not reachable';

describe('authentication', { skip }, () => {
  it('rejects a wrong password with the same message as an unknown account', async () => {
    /**
     * Failed attempts count against the same 10/min throttle as real logins, so
     * this can meet a 429 that has nothing to do with what it asserts. Waiting
     * out the window once is cheaper than exempting failures from the limit —
     * failed attempts are exactly what a rate limit on login is for.
     */
    const attempt = async (email: string) => {
      const first = await call('/auth/login', {
        method: 'POST',
        body: { email, password: 'not-the-password' },
      });
      if (first.status !== 429) return first;

      await new Promise((resolve) => setTimeout(resolve, 61_000));
      return call('/auth/login', { method: 'POST', body: { email, password: 'not-the-password' } });
    };

    const wrongPassword = await attempt('shubham@paarsiv.com');
    const unknownUser = await attempt('nobody@paarsiv.com');
    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownUser.status, 401);
    assert.deepEqual(
      (wrongPassword.body as { error: { message: string } }).error.message,
      (unknownUser.body as { error: { message: string } }).error.message,
    );
  });

  it('refuses a request with no token', async () => {
    const { status } = await call('/projects');
    assert.equal(status, 401);
  });

  it('returns the caller with their permissions', async () => {
    const token = await login('shubham@paarsiv.com');
    const { body } = await call<{ role: string; permissions: string[] }>('/auth/me', { token });
    assert.equal(body.role, 'ADMIN');
    assert.ok(body.permissions.includes('integrations.manage'));
  });
});

describe('permissions', { skip }, () => {
  it('stops a developer sending an email', async () => {
    const token = await login('priya@paarsiv.com');
    const { status, body } = await call<{ error: { message: string } }>('/email/send', {
      method: 'POST',
      token,
      body: { to: 'someone@example.com', subject: 'Hi', html: '<p>Hi</p>' },
    });
    assert.equal(status, 403);
    assert.match(body.error.message, /comms\.send\.email/);
  });

  it('stops a support agent sending in bulk', async () => {
    const token = await login('ritu@paarsiv.com');
    const { body: campaigns } = await call<{ id: string }[]>('/campaigns', { token });
    if (campaigns.length === 0) return;
    const { status } = await call(`/campaigns/${campaigns[0].id}/send`, {
      method: 'POST',
      token,
      body: { confirmCount: 1 },
    });
    assert.equal(status, 403);
  });

  it('keeps a viewer read-only', async () => {
    const token = await login('vikram@paarsiv.com');
    const read = await call('/tasks', { token });
    assert.equal(read.status, 200);

    const { body: projects } = await call<{ items: { id: string }[] }>('/projects', { token });
    const write = await call('/tasks', {
      method: 'POST',
      token,
      body: { projectId: projects.items[0].id, title: 'Viewer should not manage to create this' },
    });
    assert.equal(write.status, 403);
  });
});

describe('task lifecycle', { skip }, () => {
  let token: string;
  let projectId: string;

  before(async () => {
    token = await login('neha@paarsiv.com');
    const { body } = await call<{ items: { id: string; key: string }[] }>('/projects', { token });
    projectId = body.items.find((project) => project.key === 'FNP')!.id;
  });

  it('allocates the next issue key in the project', async () => {
    const { status, body } = await call<{ id: string; key: string }>('/tasks', {
      method: 'POST',
      token,
      body: { projectId, title: 'Integration test task', priority: 'LOW' },
    });
    assert.equal(status, 201);
    assert.match(body.key, /^FNP-\d+$/);
  });

  it('records a status change on the timeline', async () => {
    const { body: created } = await call<{ id: string; key: string }>('/tasks', {
      method: 'POST',
      token,
      body: { projectId, title: 'Task that will move' },
    });
    const { body: statuses } = await call<{ id: string; name: string; category: string }[]>(
      `/workflow/statuses?projectId=${projectId}`,
      { token },
    );
    const inProgress = statuses.find((status) => status.category === 'IN_PROGRESS')!;

    await call(`/tasks/${created.id}/move`, {
      method: 'PATCH',
      token,
      body: { statusId: inProgress.id },
    });

    const { body: timeline } = await call<{ type: string; summary: string }[]>(
      `/tasks/${created.key}/activity`,
      { token },
    );
    assert.ok(timeline.some((event) => event.type === 'task.status'));
  });

  it('rejects a status from another project', async () => {
    const { body: created } = await call<{ id: string }>('/tasks', {
      method: 'POST',
      token,
      body: { projectId, title: 'Task with a bad status' },
    });
    const { status } = await call(`/tasks/${created.id}`, {
      method: 'PATCH',
      token,
      body: { statusId: 'not-a-real-status' },
    });
    assert.equal(status, 400);
  });

  it('validates a dropdown custom field against its options', async () => {
    const { status } = await call('/tasks', {
      method: 'POST',
      token,
      body: {
        projectId,
        title: 'Task with an invalid custom field',
        customFields: { environment: 'Mars' },
      },
    });
    assert.equal(status, 400);
  });
});

describe('sending', { skip }, () => {
  let token: string;

  before(async () => {
    token = await login('tanvi@paarsiv.com');
  });

  it('refuses to email a contact who has not consented', async () => {
    const { body: contacts } = await call<{ items: { id: string; emailConsent: boolean }[] }>(
      '/contacts?limit=100',
      { token },
    );
    const withoutConsent = contacts.items.find((contact) => !contact.emailConsent);
    if (!withoutConsent) return;

    const { status, body } = await call<{ error: { message: string } }>('/email/send', {
      method: 'POST',
      token,
      body: { contactId: withoutConsent.id, subject: 'Hello', html: '<p>Hello</p>' },
    });
    assert.equal(status, 400);
    assert.match(body.error.message, /consent/i);
  });

  it('refuses a message whose personalisation is unfilled', async () => {
    const { body: contacts } = await call<{ items: { id: string; emailConsent: boolean }[] }>(
      '/contacts?limit=100',
      { token },
    );
    const consented = contacts.items.find((contact) => contact.emailConsent)!;

    const { status, body } = await call<{ error: { message: string } }>('/email/send', {
      method: 'POST',
      token,
      body: {
        contactId: consented.id,
        subject: 'Hi {{NoSuchVariable}}',
        html: '<p>Hi</p>',
      },
    });
    assert.equal(status, 400);
    assert.match(body.error.message, /NoSuchVariable/);
  });

  it('blocks the same message going twice in one day', async () => {
    const { body: contacts } = await call<{ items: { id: string; emailConsent: boolean }[] }>(
      '/contacts?limit=100',
      { token },
    );
    const consented = contacts.items.find((contact) => contact.emailConsent)!;
    const subject = `Duplicate guard ${Date.now()}`;

    const first = await call('/email/send', {
      method: 'POST',
      token,
      body: { contactId: consented.id, subject, html: '<p>Body</p>' },
    });
    assert.equal(first.status, 200);

    const second = await call<{ error: { message: string } }>('/email/send', {
      method: 'POST',
      token,
      body: { contactId: consented.id, subject, html: '<p>Body</p>' },
    });
    assert.equal(second.status, 400);
    assert.match(second.body.error.message, /already went/i);
  });

  /**
   * `allowDuplicate` skipped the check and then hit the unique index on
   * dedupeKey, so a deliberate resend answered 409 and blamed the database.
   * The flag could never do the one thing it exists for.
   */
  it('lets a deliberate resend through when the caller asks for it', async () => {
    const { body: contacts } = await call<{ items: { id: string; emailConsent: boolean }[] }>(
      '/contacts?limit=100',
      { token },
    );
    const consented = contacts.items.find((contact) => contact.emailConsent)!;
    const subject = `Deliberate resend ${Date.now()}`;
    const body = { contactId: consented.id, subject, html: '<p>Body</p>' };

    assert.equal((await call('/email/send', { method: 'POST', token, body })).status, 200);
    assert.equal((await call('/email/send', { method: 'POST', token, body })).status, 400);

    const forced = await call('/email/send', {
      method: 'POST',
      token,
      body: { ...body, allowDuplicate: true },
    });
    assert.equal(forced.status, 200);

    // The original still holds the key, so a third accidental send is refused.
    assert.equal((await call('/email/send', { method: 'POST', token, body })).status, 400);
  });

  /**
   * `enableImplicitConversion` coerced before validation, so `@IsBoolean()`
   * never saw what was sent: any non-empty string became `true`. Posting
   * `emailConsent: "OPTED_OUT"` stored `true` and the contact became mailable.
   * A type error on a consent flag has to fail the request.
   */
  it('refuses a consent flag that is not a boolean', async () => {
    for (const value of ['OPTED_OUT', 'false', 'no']) {
      const { status } = await call('/contacts', {
        method: 'POST',
        token,
        body: {
          firstName: 'Type',
          lastName: 'Check',
          email: `type.check.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.com`,
          emailConsent: value,
        },
      });
      assert.equal(status, 400, `emailConsent: ${JSON.stringify(value)} must be rejected`);
    }

    const ok = await call<{ emailConsent: boolean }>('/contacts', {
      method: 'POST',
      token,
      body: {
        firstName: 'Type',
        lastName: 'Check',
        email: `type.ok.${Date.now()}@example.com`,
        emailConsent: false,
      },
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.emailConsent, false);
  });

  it('links the send to the task it came from', async () => {
    const { body: tasks } = await call<{ items: { id: string; key: string }[] }>(
      '/tasks?limit=1',
      { token },
    );
    const { body: contacts } = await call<{ items: { id: string; emailConsent: boolean }[] }>(
      '/contacts?limit=100',
      { token },
    );
    const consented = contacts.items.find((contact) => contact.emailConsent)!;

    const { status } = await call('/email/send', {
      method: 'POST',
      token,
      body: {
        contactId: consented.id,
        taskId: tasks.items[0].id,
        subject: `Task linked ${Date.now()}`,
        html: '<p>Body</p>',
      },
    });
    assert.equal(status, 200);

    const { body: history } = await call<{ items: { taskId: string }[] }>(
      `/communications?taskId=${tasks.items[0].id}`,
      { token },
    );
    assert.ok(history.items.length > 0);
  });
});

describe('webhooks', { skip }, () => {
  it('refuses an SFMC callback without the shared secret', async () => {
    const { status } = await call('/webhooks/sfmc', {
      method: 'POST',
      body: [{ eventCategoryType: 'TransactionalSendDeliveryEvents', messageKey: 'anything' }],
    });
    assert.equal(status, 403);
  });

  it('refuses a WhatsApp callback with no signature', async () => {
    const { status } = await call('/webhooks/whatsapp', { method: 'POST', body: { entry: [] } });
    assert.equal(status, 403);
  });

  /**
   * The claims worth testing are the ones that only fail in production: events
   * arrive out of order, and providers replay them. Both are asserted against a
   * real message rather than a fixture, because the interesting behaviour is in
   * how the stored record moves — or refuses to.
   *
   * Needs SFMC_WEBHOOK_SECRET. Without it the endpoint refuses everything by
   * design, so these skip loudly rather than passing vacuously.
   */
  describe(
    'SFMC tracking events',
    { skip: SFMC_SECRET ? false : 'SFMC_WEBHOOK_SECRET is not set — callbacks are refused' },
    () => {
    const secret = SFMC_SECRET;
    let messageId: string;
    let stamp: number;

    before(async () => {
      const token = await login('shubham@paarsiv.com');
      stamp = Date.now();

      const { body: tasks } = await call<{ items: { id: string }[] }>('/tasks?limit=1', { token });
      const { body: contact } = await call<{ id: string }>('/contacts', {
        method: 'POST',
        token,
        body: {
          firstName: 'Hook',
          lastName: 'Test',
          email: `hook.${stamp}@example.com`,
          emailConsent: true,
        },
      });
      const { body: sent } = await call<{ communication: { id: string } }>('/email/send', {
        method: 'POST',
        token,
        body: {
          contactId: contact.id,
          taskId: tasks.items[0].id,
          subject: `Tracking ${stamp}`,
          html: '<p>Body</p>',
        },
      });
      messageId = sent.communication.id;
    });

    const event = (type: string, eventId: string, timestampUTC: string) => ({
      eventCategoryType: type,
      messageKey: messageId,
      timestampUTC,
      info: { eventId },
    });

    const post = (body: unknown) =>
      call<{ received: number; applied: number; duplicates: number; unmatched: number }>(
        '/webhooks/sfmc',
        { method: 'POST', body, headers: { 'x-orbit-signature': secret! } },
      );

    const message = async () => {
      const token = await login('shubham@paarsiv.com');
      const { body } = await call<{ status: string; openedAt: string | null; deliveredAt: string | null }>(
        `/communications/${messageId}`,
        { token },
      );
      return body;
    };

    it('refuses a wrong signature', async () => {
      const { status } = await call('/webhooks/sfmc', {
        method: 'POST',
        body: [event('TransactionalSendOpenEvents', `bad-${stamp}`, '2026-01-01T00:00:00Z')],
        headers: { 'x-orbit-signature': 'not-the-secret' },
      });
      assert.equal(status, 403);
    });

    it('does not walk a message backwards when events arrive out of order', async () => {
      // The open lands first, as it does when a delivery notification is slow.
      const opened = await post([
        event('TransactionalSendOpenEvents', `open-${stamp}`, '2026-08-15T10:05:00Z'),
      ]);
      assert.equal(opened.body.applied, 1);
      assert.equal((await message()).status, 'OPENED');

      // The earlier delivery arrives afterwards. It must stamp deliveredAt
      // without dragging the status back from OPENED.
      const delivered = await post([
        event('TransactionalSendDeliveryEvents', `del-${stamp}`, '2026-08-15T10:01:00Z'),
      ]);
      assert.equal(delivered.body.applied, 1);

      const after = await message();
      assert.equal(after.status, 'OPENED');
      assert.ok(after.deliveredAt, 'the delivery timestamp is still recorded');
    });

    it('treats a replayed event as a duplicate', async () => {
      const replayed = await post([
        event('TransactionalSendOpenEvents', `open-${stamp}`, '2026-08-15T10:05:00Z'),
      ]);
      assert.equal(replayed.body.duplicates, 1);
      assert.equal(replayed.body.applied, 0);
    });

    it('answers 200 for an event it cannot match', async () => {
      // A 500 makes the provider retry the same event indefinitely.
      const unknownMessage = await post([
        {
          eventCategoryType: 'TransactionalSendOpenEvents',
          messageKey: 'does-not-exist',
          timestampUTC: '2026-08-15T10:10:00Z',
          info: { eventId: `ghost-${stamp}` },
        },
      ]);
      assert.equal(unknownMessage.status, 200);
      assert.equal(unknownMessage.body.unmatched, 1);

      const unknownType = await post([event('SomethingElse', `weird-${stamp}`, '2026-08-15T10:11:00Z')]);
      assert.equal(unknownType.status, 200);
      assert.equal(unknownType.body.unmatched, 1);
    });

    it('applies a batch, which is how the service delivers them', async () => {
      const { body } = await post([
        event('TransactionalSendOpenEvents', `b1-${stamp}`, '2026-08-15T11:00:00Z'),
        event('TransactionalSendClickEvents', `b2-${stamp}`, '2026-08-15T11:01:00Z'),
      ]);
      assert.equal(body.received, 2);
      assert.equal(body.applied, 2);
      assert.equal((await message()).status, 'CLICKED');
    });
    },
  );

  /**
   * Meta signs the bytes it sent. Re-serialising the parsed body changes key
   * order and whitespace, so an implementation that hashes `JSON.stringify(body)`
   * rejects every genuine callback — and the symptom is "webhooks silently stop
   * working in production", which is expensive to diagnose.
   *
   * Test 2 is the one that matters: a signature over the *re-serialised* form
   * must be refused, or the endpoint is normalising and the guarantee is gone.
   */
  describe(
    'WhatsApp signatures',
    { skip: META_SECRET ? false : 'WHATSAPP_APP_SECRET is not set — callbacks are refused' },
    () => {
      const payload = {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: '1',
            changes: [
              {
                value: {
                  statuses: [
                    { id: 'wamid.test', status: 'delivered', timestamp: '1786780000', recipient_id: '919820011223' },
                  ],
                },
                field: 'messages',
              },
            ],
          },
        ],
      };

      const sign = (raw: string) =>
        `sha256=${createHmac('sha256', META_SECRET!).update(raw).digest('hex')}`;

      const post = (raw: string, signature?: string) =>
        fetch(`${API}/webhooks/whatsapp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(signature ? { 'x-hub-signature-256': signature } : {}),
          },
          body: raw,
        });

      it('verifies against the bytes it was sent, not a re-serialised copy', async () => {
        // Pretty-printed: same data, different bytes from JSON.stringify(body).
        const pretty = JSON.stringify(payload, null, 2);
        assert.notEqual(pretty, JSON.stringify(payload), 'the two encodings must differ');

        const accepted = await post(pretty, sign(pretty));
        assert.equal(accepted.status, 200);
      });

      it('refuses a signature computed over the re-serialised body', async () => {
        const pretty = JSON.stringify(payload, null, 2);
        const reserialised = sign(JSON.stringify(JSON.parse(pretty)));
        const refused = await post(pretty, reserialised);
        assert.equal(refused.status, 403);
      });

      it('refuses a tampered body', async () => {
        const original = JSON.stringify(payload);
        const tampered = original.replace('delivered', 'read');
        assert.equal((await post(tampered, sign(original))).status, 403);
      });
    },
  );

  describe(
    'WhatsApp subscription handshake',
    { skip: META_VERIFY_TOKEN ? false : 'WHATSAPP_VERIFY_TOKEN is not set' },
    () => {
      it('echoes the challenge when the token matches', async () => {
        const challenge = Math.floor(Math.random() * 1_000_000);
        const response = await fetch(
          `${API}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(
            META_VERIFY_TOKEN!,
          )}&hub.challenge=${challenge}`,
        );
        assert.equal(response.status, 200);
        assert.equal(Number(await response.text()), challenge);
      });

      it('refuses a wrong verify token', async () => {
        const response = await fetch(
          `${API}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`,
        );
        assert.equal(response.status, 403);
      });
    },
  );
});


/**
 * Two API containers, one batch of scheduled messages.
 *
 * This is the failure the in-process guard could not prevent: both instances
 * selected the same SCHEDULED rows and both sent them, so the customer got the
 * message twice and nothing anywhere recorded an error. The claim is what makes
 * running more than one container safe, so it is asserted directly against the
 * database rather than through the API — there is no endpoint that races.
 */
describe('scheduled dispatch across instances', { skip }, () => {
  const now = new Date();
  const due = new Date(now.getTime() - 60_000);
  const staleBefore = new Date(now.getTime() - 10 * 60_000);

  // Two clients stand in for two containers.
  let a: PrismaClient;
  let b: PrismaClient;
  let organizationId: string;
  let sentById: string;
  const created: string[] = [];

  before(async () => {
    a = new PrismaClient();
    b = new PrismaClient();
    const organization = await a.organization.findFirstOrThrow({ where: { slug: 'paarsiv' } });
    organizationId = organization.id;
    sentById = (await a.user.findFirstOrThrow({ where: { organizationId } })).id;
  });

  after(async () => {
    if (created.length > 0) await a.communication.deleteMany({ where: { id: { in: created } } });
    await a?.$disconnect();
    await b?.$disconnect();
  });

  const seed = async (count: number, status: 'SCHEDULED' | 'QUEUED', updatedAt?: Date) => {
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const row = await a.communication.create({
        data: {
          organizationId,
          sentById,
          channel: 'EMAIL',
          direction: 'OUTBOUND',
          status,
          toAddress: `claim.${Date.now()}.${i}.${Math.random().toString(36).slice(2, 7)}@example.com`,
          subject: `Claim ${i}`,
          body: '<p>x</p>',
          scheduledAt: due,
        },
      });
      ids.push(row.id);
    }
    if (updatedAt) {
      await a.$executeRaw`UPDATE communications SET "updatedAt" = ${updatedAt} WHERE id = ANY(${ids})`;
    }
    created.push(...ids);
    return ids;
  };

  const claim = (client: PrismaClient) => client.$queryRaw<{ id: string }[]>`
    UPDATE communications
    SET status = 'QUEUED', "updatedAt" = NOW()
    WHERE id IN (
      SELECT id FROM communications
      WHERE "scheduledAt" <= ${now}
        AND "sentAt" IS NULL
        AND (status = 'SCHEDULED' OR (status = 'QUEUED' AND "updatedAt" < ${staleBefore}))
      ORDER BY "scheduledAt"
      LIMIT 100
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id
  `;

  it('never hands the same message to two instances', async () => {
    const ids = await seed(20, 'SCHEDULED');

    const [byA, byB] = await Promise.all([claim(a), claim(b)]);
    const setA = new Set(byA.map((row) => row.id));
    const setB = new Set(byB.map((row) => row.id));

    const twice = ids.filter((id) => setA.has(id) && setB.has(id));
    assert.deepEqual(twice, [], 'a message claimed by both instances would be sent twice');

    // Disjoint is not enough on its own — dropping everything is also disjoint.
    const unclaimed = await a.communication.count({
      where: { id: { in: ids }, status: 'SCHEDULED' },
    });
    assert.equal(unclaimed, 0, 'every due message must be claimed by someone');
  });

  it('retakes messages abandoned by an instance that died mid-send', async () => {
    const ids = await seed(3, 'QUEUED', new Date(now.getTime() - 20 * 60_000));
    const retaken = (await claim(a)).map((row) => row.id);
    assert.equal(
      ids.filter((id) => retaken.includes(id)).length,
      3,
      'otherwise a crash leaves scheduled messages that never go at all',
    );
  });

  it('leaves an in-flight claim alone', async () => {
    const ids = await seed(3, 'QUEUED', now);
    const stolen = (await claim(a)).map((row) => row.id);
    assert.equal(
      ids.filter((id) => stolen.includes(id)).length,
      0,
      'a claim younger than the stale window is still being worked on',
    );
  });
});

/**
 * Two people press Send at the same moment.
 *
 * The status check at the top of `send()` is read-then-write, so before the
 * claim both requests passed it and both mailed the whole list: six contacts,
 * eleven messages, five of them twice. Bulk send has the largest blast radius
 * in the product and `allowDuplicate` is set for campaign sends, so the
 * per-message dedupe guard does not catch this one.
 *
 * Everything here runs on the project whose storage is Orbit's own, which sends
 * through the mocked workspace tenant. A campaign routed at a client's live org
 * would mail real people.
 */
describe('campaign double-send', { skip }, () => {
  let token: string;
  let campaignId: string;
  let listId: string;
  const contactIds: string[] = [];

  before(async () => {
    token = await login('shubham@paarsiv.com');
    const stamp = Date.now();

    const { body: projects } = await call<{ items: { id: string; dataResidency: string }[] }>(
      '/projects',
      { token },
    );
    const local = projects.items.find((project) => project.dataResidency === 'NATIVE');
    if (!local) return;

    // A campaign has no task behind it, so a template needing TaskId or
    // Assignee cannot be filled and the send correctly refuses rather than
    // mailing "Reference: —". Pick one whose variables come from the contact.
    const fromContact = new Set(['FirstName', 'LastName', 'FullName', 'Email', 'Company', 'City']);
    const { body: templates } = await call<
      { id: string; status: string; variables: string[] }[]
    >('/templates?channel=EMAIL', { token });
    const template = templates.find(
      (row) => row.status === 'APPROVED' && row.variables.every((name) => fromContact.has(name)),
    );
    if (!template) return;

    const { body: list } = await call<{ id: string }>('/contact-lists', {
      method: 'POST',
      token,
      body: { name: `Double send ${stamp}` },
    });
    listId = list.id;

    // Bulk requires marketing consent as well as the channel consent.
    for (let i = 0; i < 4; i += 1) {
      const { body: contact } = await call<{ id: string }>('/contacts', {
        method: 'POST',
        token,
        body: {
          firstName: `Bulk${i}`,
          lastName: 'Test',
          email: `bulk.${stamp}.${i}@example.com`,
          company: 'Paarsiv',
          projectId: local.id,
          emailConsent: true,
          marketingConsent: true,
        },
      });
      contactIds.push(contact.id);
    }
    await call(`/contact-lists/${listId}/members`, {
      method: 'PATCH',
      token,
      body: { contactIds },
    });

    const { body: campaign } = await call<{ id: string }>('/campaigns', {
      method: 'POST',
      token,
      body: {
        code: `DBL-${stamp}`,
        name: `Double send ${stamp}`,
        channel: 'EMAIL',
        projectId: local.id,
        templateId: template.id,
        contactListId: listId,
      },
    });
    campaignId = campaign.id;
  });

  after(async () => {
    for (const id of contactIds) await call(`/contacts/${id}`, { method: 'DELETE', token });
    if (listId) await call(`/contact-lists/${listId}`, { method: 'DELETE', token });
  });

  it('sends the list once when two requests arrive together', async () => {
    if (!campaignId) return;

    const { body: audience } = await call<{ sendable: number }>(
      `/campaigns/${campaignId}/audience`,
      { token },
    );
    assert.ok(audience.sendable > 0, 'the test needs a sendable audience');

    const fire = () =>
      call(`/campaigns/${campaignId}/send`, {
        method: 'POST',
        token,
        body: { confirmCount: audience.sendable },
      });
    const [first, second] = await Promise.all([fire(), fire()]);

    // Exactly one wins; the other is turned away rather than duplicating.
    const accepted = [first, second].filter((response) => response.status === 200);
    assert.equal(accepted.length, 1, 'both requests were accepted — the list would go out twice');

    const { body: messages } = await call<{ items: { contactId: string }[] }>(
      `/communications?campaignId=${campaignId}&limit=200`,
      { token },
    );
    const perContact = new Map<string, number>();
    for (const message of messages.items) {
      perContact.set(message.contactId, (perContact.get(message.contactId) ?? 0) + 1);
    }
    const doubled = [...perContact.values()].filter((count) => count > 1);
    assert.deepEqual(doubled, [], 'a contact received the campaign more than once');
    assert.equal(messages.items.length, audience.sendable);
  });
});

/**
 * A restricted project is invisible to non-members.
 *
 * The claim covers five surfaces, and reports was not among the ones actually
 * filtering: `reports.service.ts` scoped every query to the tenant and nothing
 * else, so a developer on no relevant team read the name, status, task counts
 * and overdue count of every restricted project in the workspace. All five are
 * asserted here so the next one added is not silently missed.
 */
describe('restricted project isolation', { skip }, () => {
  let admin: string;
  let outsider: string;
  let projectId: string;
  let projectKey: string;
  let taskTitle: string;

  before(async () => {
    admin = await login('shubham@paarsiv.com');
    // A developer: no projects.read.all, and not a member of what follows.
    outsider = await login('priya@paarsiv.com');

    const stamp = String(Date.now()).slice(-6);
    projectKey = `ISO${stamp}`;
    taskTitle = `Confidential ${stamp}`;

    const { body: project } = await call<{ id: string }>('/projects', {
      method: 'POST',
      token: admin,
      body: { key: projectKey, name: `Isolated client ${stamp}` },
    });
    projectId = project.id;

    await call(`/projects/${projectId}/restricted`, {
      method: 'PATCH',
      token: admin,
      body: { isRestricted: true },
    });
    await call('/tasks', {
      method: 'POST',
      token: admin,
      body: { projectId, title: taskTitle, type: 'TASK' },
    });
  });

  after(async () => {
    if (!projectId) return;
    // A project that still has tasks is archived rather than removed — right for
    // the product, but it would leave this suite's projects piling up run after
    // run, so the task goes first.
    const { body: tasks } = await call<{ items: { id: string }[] }>(
      `/tasks?projectId=${projectId}&limit=200`,
      { token: admin },
    );
    for (const task of tasks.items) {
      await call(`/tasks/${task.id}`, { method: 'DELETE', token: admin });
    }
    await call(`/projects/${projectId}`, { method: 'DELETE', token: admin });
  });

  it('hides it from the project list', async () => {
    const { body } = await call<{ items: { id: string }[] }>('/projects?limit=200', {
      token: outsider,
    });
    assert.ok(!body.items.some((row) => row.id === projectId));
  });

  it('hides its tasks', async () => {
    const { body } = await call<{ items: { projectId: string }[] }>('/tasks?limit=200', {
      token: outsider,
    });
    assert.ok(!body.items.some((row) => row.projectId === projectId));
  });

  it('hides it from search', async () => {
    const { body } = await call<{ hits: { title: string }[] }>(
      `/search?q=${encodeURIComponent(taskTitle)}`,
      { token: outsider },
    );
    assert.ok(!(body.hits ?? []).some((hit) => hit.title === taskTitle));
  });

  it('hides it from the dashboard', async () => {
    const { body } = await call<unknown>('/dashboard', { token: outsider });
    assert.ok(!JSON.stringify(body).includes(projectId));
  });

  it('hides it from reports', async () => {
    const { body } = await call<{ projectKey: string }[]>('/reports/project-progress', {
      token: outsider,
    });
    assert.ok(
      !body.some((row) => row.projectKey === projectKey),
      'the progress report listed a project the caller is not a member of',
    );
  });

  it('refuses a report explicitly asked for by project id', async () => {
    // A bare filter would answer "nothing here", which reads as an empty
    // project rather than one the caller may not see.
    const { status } = await call(`/reports/task-performance?projectId=${projectId}`, {
      token: outsider,
    });
    assert.equal(status, 404);
  });

  /**
   * The CSV path is a separate endpoint, so it gets its own assertion.
   *
   * The role matters: a developer has no `reports.export` at all and would 403,
   * making this pass without exporting anything. MARKETING is the real
   * exposure — it can export and does *not* hold `projects.read.all`.
   */
  it('keeps it out of the exported CSV', async () => {
    const marketing = await login('tanvi@paarsiv.com');
    const response = await fetch(`${API}/reports/export/project-progress`, {
      headers: { Authorization: `Bearer ${marketing}` },
    });
    assert.equal(response.status, 200, 'this role must actually be able to export');

    const csv = await response.text();
    assert.ok(!csv.includes(projectKey), 'the restricted project was in the CSV');
    // Not vacuous: the export still contains the projects it should.
    assert.ok(csv.trim().split('\n').length > 1, 'the CSV had no rows at all');
  });

  it('still shows it to someone who may read every project', async () => {
    // Guards the other direction: a filter that hides everything would pass
    // every assertion above while breaking the product.
    const { body } = await call<{ projectKey: string }[]>('/reports/project-progress', {
      token: admin,
    });
    assert.ok(body.some((row) => row.projectKey === projectKey));
  });
});

/**
 * A burndown that moves its own goalposts is worse than none: every sprint
 * finishes on target because the target followed the work. The commitment is
 * frozen when the sprint starts, and scope added afterwards shows up as scope,
 * not as a lower bar.
 */
describe('sprint commitment', { skip }, () => {
  let token: string;
  let sprintId: string;
  let projectId: string;
  let taskId: string | undefined;

  before(async () => {
    token = await login('shubham@paarsiv.com');
    // This endpoint answers with a bare array, not a paginated envelope.
    const { body: sprints } = await call<{ id: string; state: string }[]>('/sprints?limit=20', {
      token,
    });
    const active = sprints.find((row) => row.state === 'ACTIVE');
    if (!active) return;
    sprintId = active.id;

    const { body: projects } = await call<{ items: { id: string; key: string }[] }>(
      '/projects?limit=50',
      { token },
    );
    projectId = projects.items.find((row) => row.key === 'FNP')!.id;
  });

  after(async () => {
    if (taskId) await call(`/tasks/${taskId}`, { method: 'DELETE', token });
  });

  it('does not move the commitment when scope is added mid-sprint', async () => {
    // Loudly, not silently: without an active sprint this test proves nothing,
    // and an early return would report a green tick for having done nothing.
    assert.ok(sprintId, 'the seed must contain an active sprint for this to mean anything');

    const { body: before } = await call<{ committed: number; scope: number }>(
      `/sprints/${sprintId}/burndown`,
      { token },
    );

    const { body: task } = await call<{ id: string }>('/tasks', {
      method: 'POST',
      token,
      body: {
        projectId,
        title: `Scope creep ${Date.now()}`,
        type: 'TASK',
        sprintId,
        storyPoints: 8,
      },
    });
    taskId = task.id;

    const { body: after } = await call<{ committed: number; scope: number }>(
      `/sprints/${sprintId}/burndown`,
      { token },
    );

    assert.equal(after.committed, before.committed, 'the commitment followed the work');
    assert.equal(after.scope, before.scope + 8, 'the added points did not show up as scope');
  });
});

describe('flight plan', { skip }, () => {
  let token: string;
  let projectId: string;

  before(async () => {
    token = await login('neha@paarsiv.com');
    const { body } = await call<{ items: { id: string; key: string }[] }>('/projects', { token });
    projectId = body.items.find((project) => project.key === 'FNP')!.id;
  });

  /** The whole point of the module: a plan row is a ticket, not a copy of one. */
  it('creates a real ticket when a row is added to the plan', async () => {
    const { status, body } = await call<{ id: string; key: string }>('/plan/items', {
      method: 'POST',
      token,
      body: {
        projectId,
        title: `Plan row ${Date.now()}`,
        startDate: '2026-10-01T09:00:00Z',
        durationDays: 3,
      },
    });
    assert.equal(status, 201);

    // Reachable through the ordinary task API, on the board, with a key.
    const ticket = await call<{ key: string; project: { key: string } }>(`/tasks/${body.key}`, { token });
    assert.equal(ticket.status, 200);
    assert.equal(ticket.body.project.key, 'FNP');
  });

  it('derives the end date from a start and a duration', async () => {
    const { body } = await call<{ startDate: string; dueDate: string; durationDays: number }>(
      '/plan/items',
      {
        method: 'POST',
        token,
        // Thursday plus five working days lands on the following Wednesday,
        // because weekends are skipped.
        body: { projectId, title: `Duration ${Date.now()}`, startDate: '2026-10-01T09:00:00Z', durationDays: 5 },
      },
    );
    assert.equal(body.durationDays, 5);
    assert.equal(body.dueDate.slice(0, 10), '2026-10-07');
  });

  it('refuses a circular dependency', async () => {
    const first = await call<{ id: string }>('/plan/items', {
      method: 'POST',
      token,
      body: { projectId, title: `Cycle A ${Date.now()}` },
    });
    const second = await call<{ id: string }>('/plan/items', {
      method: 'POST',
      token,
      body: { projectId, title: `Cycle B ${Date.now()}`, dependsOnIds: [first.body.id] },
    });

    const { status, body } = await call<{ error: { message: string } }>('/plan/dependencies', {
      method: 'POST',
      token,
      body: { predecessorId: second.body.id, successorId: first.body.id },
    });
    assert.equal(status, 400);
    assert.match(body.error.message, /circular/i);
  });

  it('refuses to start a task before its predecessor finishes', async () => {
    const first = await call<{ id: string }>('/plan/items', {
      method: 'POST',
      token,
      body: {
        projectId,
        title: `Predecessor ${Date.now()}`,
        startDate: '2026-11-02T09:00:00Z',
        dueDate: '2026-11-06T18:00:00Z',
      },
    });
    const second = await call<{ id: string }>('/plan/items', {
      method: 'POST',
      token,
      body: {
        projectId,
        title: `Successor ${Date.now()}`,
        startDate: '2026-11-09T09:00:00Z',
        dueDate: '2026-11-13T18:00:00Z',
        dependsOnIds: [first.body.id],
      },
    });

    const { status } = await call(`/plan/items/${second.body.id}`, {
      method: 'PATCH',
      token,
      body: { startDate: '2026-11-03T09:00:00Z', dueDate: '2026-11-07T18:00:00Z' },
    });
    assert.equal(status, 400);

    // The same move is allowed when the caller says they mean it.
    const override = await call(`/plan/items/${second.body.id}`, {
      method: 'PATCH',
      token,
      body: {
        startDate: '2026-11-03T09:00:00Z',
        dueDate: '2026-11-07T18:00:00Z',
        ignoreDependencies: true,
      },
    });
    assert.equal(override.status, 200);
  });

  it('pushes dependent tasks when a predecessor moves', async () => {
    const first = await call<{ id: string }>('/plan/items', {
      method: 'POST',
      token,
      body: {
        projectId,
        title: `Cascade head ${Date.now()}`,
        startDate: '2026-12-01T09:00:00Z',
        dueDate: '2026-12-04T18:00:00Z',
      },
    });
    await call('/plan/items', {
      method: 'POST',
      token,
      body: {
        projectId,
        title: `Cascade tail ${Date.now()}`,
        startDate: '2026-12-07T09:00:00Z',
        dueDate: '2026-12-11T18:00:00Z',
        dependsOnIds: [first.body.id],
      },
    });

    const { body } = await call<{ cascadedTasks: number }>(`/plan/items/${first.body.id}`, {
      method: 'PATCH',
      token,
      body: { startDate: '2026-12-14T09:00:00Z', dueDate: '2026-12-18T18:00:00Z', cascade: true },
    });
    assert.ok(body.cascadedTasks >= 1);
  });

  it('reports slippage against the baseline, not against the current date', async () => {
    const { body: created } = await call<{ id: string }>('/plan/items', {
      method: 'POST',
      token,
      body: {
        projectId,
        title: `Slip ${Date.now()}`,
        startDate: '2027-01-04T09:00:00Z',
        dueDate: '2027-01-08T18:00:00Z',
      },
    });
    await call(`/plan/items/${created.id}`, {
      method: 'PATCH',
      token,
      body: { startDate: '2027-01-04T09:00:00Z', dueDate: '2027-01-15T18:00:00Z' },
    });

    const { body: plan } = await call<{ rows: { id: string; slipDays: number }[] }>(
      `/plan/${projectId}`,
      { token },
    );
    const row = plan.rows.find((item) => item.id === created.id)!;
    assert.equal(row.slipDays, 7);
  });
});

describe('attachments', { skip }, () => {
  it('refuses a file type that would execute in the browser', async () => {
    const token = await login('priya@paarsiv.com');
    const { body: tasks } = await call<{ items: { id: string }[] }>('/tasks?limit=1', { token });

    const form = new FormData();
    form.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html');

    const response = await fetch(`${API}/tasks/${tasks.items[0].id}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    assert.equal(response.status, 400);
  });

  it('stores a file and gives it back byte for byte', async () => {
    const token = await login('priya@paarsiv.com');
    const { body: tasks } = await call<{ items: { id: string }[] }>('/tasks?limit=1', { token });
    const contents = `client,amount\nFNP,${Date.now()}\n`;

    const form = new FormData();
    form.append('file', new Blob([contents], { type: 'text/csv' }), 'spec.csv');

    const upload = await fetch(`${API}/tasks/${tasks.items[0].id}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    assert.equal(upload.status, 201);
    const attachment = (await upload.json()) as { id: string; fileName: string };

    const download = await fetch(`${API}/attachments/${attachment.id}/download`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(download.status, 200);
    // Served as a download, never as something the browser will render. All
    // four headers matter together: octet-stream and nosniff stop the browser
    // guessing a renderable type, the sandbox CSP stops anything that does run
    // from reaching the workspace's own origin, and the disposition stops it
    // being displayed inline in the first place.
    assert.equal(download.headers.get('content-type'), 'application/octet-stream');
    assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
    assert.match(download.headers.get('content-security-policy') ?? '', /sandbox/);
    assert.match(download.headers.get('content-disposition') ?? '', /^attachment/);
    assert.equal(await download.text(), contents);

    await call(`/attachments/${attachment.id}`, { method: 'DELETE', token });
  });
});

/**
 * Custom fields arrive as a JSON blob, so they bypass the DTO validation that
 * covers the rest of a task. Their own validator has to do the work — and it
 * does, including refusing a string where a checkbox expects a boolean, which
 * is exactly the coercion that made `emailConsent: "OPTED_OUT"` store `true`
 * before the pipe was tightened.
 */
describe('custom field validation', { skip }, () => {
  let token: string;
  let projectId: string;
  let fields: { key: string; type: string; options?: string[] }[];
  const created: string[] = [];

  before(async () => {
    token = await login('shubham@paarsiv.com');
    const { body: projects } = await call<{ items: { id: string; key: string }[] }>(
      '/projects?limit=50',
      { token },
    );
    projectId = projects.items.find((row) => row.key === 'LK')!.id;
    const { body } = await call<{ key: string; type: string; options?: string[] }[]>(
      '/workflow/custom-fields',
      { token },
    );
    fields = body;
  });

  after(async () => {
    for (const id of created) await call(`/tasks/${id}`, { method: 'DELETE', token });
  });

  const create = (customFields: Record<string, unknown>) =>
    call<{ id: string; customFields: Record<string, unknown> }>('/tasks', {
      method: 'POST',
      token,
      body: { projectId, title: `Custom field ${Date.now()}`, type: 'TASK', customFields },
    });

  it('refuses a dropdown value outside its options', async () => {
    const dropdown = fields.find((field) => field.type === 'DROPDOWN' && field.options?.length);
    assert.ok(dropdown, 'the seed must define a dropdown field');

    const bad = await create({ [dropdown.key]: 'Mars' });
    assert.equal(bad.status, 400);

    const good = await create({ [dropdown.key]: dropdown.options![0] });
    assert.equal(good.status, 201);
    created.push(good.body.id);
    assert.equal(good.body.customFields[dropdown.key], dropdown.options![0]);
  });

  it('refuses a string where a checkbox expects a boolean', async () => {
    const checkbox = fields.find((field) => field.type === 'CHECKBOX');
    assert.ok(checkbox, 'the seed must define a checkbox field');

    // "false" is the dangerous one: coerced, it becomes true.
    for (const value of ['yes', 'false']) {
      const { status } = await create({ [checkbox.key]: value });
      assert.equal(status, 400, `checkbox accepted ${JSON.stringify(value)}`);
    }

    const good = await create({ [checkbox.key]: false });
    assert.equal(good.status, 201);
    created.push(good.body.id);
    assert.equal(good.body.customFields[checkbox.key], false);
  });

  it('refuses a field that is not defined', async () => {
    const { status } = await create({ not_a_real_field: 'x' });
    assert.equal(status, 400);
  });
});

describe('whatsapp service window', { skip }, () => {
  /**
   * An open window needs an inbound message from the last 24 hours. The seed
   * creates one 90 minutes old, but a database seeded yesterday no longer has
   * it — the suite would then fail for its own staleness rather than for
   * anything the product did, and only after a day had passed.
   *
   * So the test makes its own: a signed inbound callback, which is how a real
   * one arrives. Needs WHATSAPP_APP_SECRET, like the other callback tests.
   */
  before(async () => {
    if (!META_SECRET) return;

    const token = await login('ritu@paarsiv.com');
    const { body: contacts } = await call<{ items: { whatsappNumber: string | null }[] }>(
      '/contacts?limit=100',
      { token },
    );
    const number = contacts.items.find((contact) => contact.whatsappNumber)?.whatsappNumber;
    if (!number) return;

    const raw = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '1',
          changes: [
            {
              field: 'messages',
              value: {
                messages: [
                  {
                    id: `wamid.window.${Date.now()}`,
                    from: number.replace(/\D/g, ''),
                    text: { body: 'Is this still available?' },
                    timestamp: String(Math.floor(Date.now() / 1000)),
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    await fetch(`${API}/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': `sha256=${createHmac('sha256', META_SECRET).update(raw).digest('hex')}`,
      },
      body: raw,
    });
  });

  it('reports which conversations can still be answered freely', async () => {
    const token = await login('ritu@paarsiv.com');
    const { status, body } = await call<
      { contactId: string; window: { open: boolean }; awaitingReply: boolean }[]
    >('/whatsapp/conversations', { token });

    assert.equal(status, 200);
    assert.ok(Array.isArray(body));
    // Both states must be represented: one conversation answered just now, and
    // the seed's three-day-old one.
    assert.ok(
      body.some((row) => row.window.open),
      'no open window — the inbound callback above should have opened one',
    );
    assert.ok(body.some((row) => !row.window.open));
  });

  it('refuses free text once the 24-hour window has closed', async () => {
    const token = await login('ritu@paarsiv.com');
    const { body: conversations } = await call<
      { contactId: string; window: { open: boolean } }[]
    >('/whatsapp/conversations', { token });

    const closed = conversations.find((row) => !row.window.open);
    if (!closed) return;

    const { status, body } = await call<{ error: { message: string } }>(
      `/whatsapp/conversations/${closed.contactId}/reply`,
      { method: 'POST', token, body: { text: 'Yes, we ship to Pune.' } },
    );
    assert.equal(status, 400);
    assert.match(body.error.message, /template/i);
  });

  it('allows free text while the window is open', async () => {
    const token = await login('ritu@paarsiv.com');
    const { body: conversations } = await call<
      { contactId: string; window: { open: boolean } }[]
    >('/whatsapp/conversations', { token });

    const open = conversations.find((row) => row.window.open);
    if (!open) return;

    const { status } = await call(`/whatsapp/conversations/${open.contactId}/reply`, {
      method: 'POST',
      token,
      body: { text: `Checking with the courier now. ${Date.now()}` },
    });
    assert.equal(status, 200);
  });
});

describe('health', { skip }, () => {
  it('reports the database and whether the providers are mocked', async () => {
    const { body } = await call<{ status: string; database: string; mockSfmc: boolean }>('/health');
    assert.equal(body.status, 'ok');
    assert.equal(body.database, 'up');
    assert.equal(typeof body.mockSfmc, 'boolean');
  });
});
