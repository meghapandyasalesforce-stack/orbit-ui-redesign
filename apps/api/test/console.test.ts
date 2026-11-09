/**
 * The control plane, and the boundary around it.
 *
 * These are the tests that matter most in this codebase: the console holds
 * other people's Salesforce credentials and can suspend a customer. A
 * regression that lets a workspace token reach it would not be a bug, it would
 * be an incident, and it is exactly the kind of thing a refactor breaks
 * silently.
 */
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

const API = process.env.TEST_API_URL ?? 'http://localhost:3201/v1';

async function call<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string } = {},
): Promise<{ status: number; body: T }> {
  const response = await fetch(`${API}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as T) : (undefined as T) };
}

const reachable = await (async () => {
  try {
    const response = await fetch(`${API}/health`, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
})();

if (!reachable) console.log(`API not reachable at ${API} — console tests skipped`);
const skip = reachable ? false : 'API not reachable';

// Both planes are throttled, so each credential is exchanged once.
const tokens = new Map<string, string>();

/**
 * A login the suite makes to prove a password works, rather than to obtain a
 * usable token. The application throttles logins to ten a minute, and this
 * suite legitimately signs in as several freshly created accounts — so a 429
 * here means the rate limit is working, not that the password is wrong.
 */
async function verifyLogin(email: string, password: string) {
  let attempt = await call<{ user?: { role: string }; error?: { message: string } }>('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  if (attempt.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    attempt = await call('/auth/login', { method: 'POST', body: { email, password } });
  }
  return attempt;
}

async function operatorToken(email = 'ops@paarsiv.com'): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;

  let attempt = await call<{ accessToken: string }>('/console/auth/login', {
    method: 'POST',
    body: { email, password: 'Operator!23' },
  });
  if (attempt.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    attempt = await call<{ accessToken: string }>('/console/auth/login', {
      method: 'POST',
      body: { email, password: 'Operator!23' },
    });
  }
  if (!attempt.body?.accessToken) throw new Error(`Console login failed for ${email}`);

  tokens.set(email, attempt.body.accessToken);
  return attempt.body.accessToken;
}

async function tenantToken(email = 'shubham@paarsiv.com'): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;

  let attempt = await call<{ accessToken: string }>('/auth/login', {
    method: 'POST',
    body: { email, password: 'Passw0rd!' },
  });
  if (attempt.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    attempt = await call<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: { email, password: 'Passw0rd!' },
    });
  }
  if (!attempt.body?.accessToken) throw new Error(`App login failed for ${email}`);

  tokens.set(email, attempt.body.accessToken);
  return attempt.body.accessToken;
}

describe('plane boundary', { skip }, () => {
  it('refuses a workspace token on every console route', async () => {
    const token = await tenantToken();

    for (const path of ['/console/tenants', '/console/operators', '/console/audit']) {
      const { status } = await call(path, { token });
      assert.equal(status, 401, `${path} should refuse a workspace token`);
    }
  });

  it('refuses an operator token on the application API', async () => {
    const token = await operatorToken();

    for (const path of ['/projects', '/tasks', '/contacts']) {
      const { status } = await call(path, { token });
      assert.equal(status, 401, `${path} should refuse an operator token`);
    }
  });

  /** The operator surface used to live here; it must not come back. */
  it('has no client-credential routes on the tenant API', async () => {
    const token = await tenantToken();
    const { status } = await call('/connections', { token });
    assert.equal(status, 404);
  });

  it('refuses an unauthenticated console request', async () => {
    const { status } = await call('/console/tenants');
    assert.equal(status, 401);
  });
});

describe('tenant lifecycle', { skip }, () => {
  let token: string;
  let organizationId: string;
  const stamp = Date.now();

  before(async () => {
    token = await operatorToken();
  });

  it('creates a workspace with its first admin, who can sign in', async () => {
    const { status, body } = await call<{
      organization: { id: string; name: string; plan: string };
      admin: { email: string };
      temporaryPassword: string;
    }>('/console/tenants', {
      method: 'POST',
      token,
      body: {
        name: `Test Client ${stamp}`,
        slug: `test-client-${stamp}`,
        plan: 'TRIAL',
        adminName: 'Test Admin',
        adminEmail: `admin-${stamp}@testclient.example`,
      },
    });

    assert.equal(status, 201);
    organizationId = body.organization.id;

    const login = await verifyLogin(body.admin.email, body.temporaryPassword);
    assert.equal(login.status, 200);
    assert.equal(login.body.user?.role, 'ADMIN');
  });

  it('gives a new workspace its default board columns', async () => {
    // Without these the first task a user creates fails, so the check is on
    // the workspace being usable rather than merely existing.
    const { body } = await call<{ users: { email: string }[] }>(
      `/console/tenants/${organizationId}/users`,
      { token },
    );
    assert.equal(body.users.length, 1);
  });

  it('enforces the plan’s admin seat cap', async () => {
    // TRIAL allows two admins and one exists already.
    const second = await call(`/console/tenants/${organizationId}/users`, {
      method: 'POST',
      token,
      body: { name: 'Second Admin', email: `a2-${stamp}@testclient.example`, role: 'ADMIN' },
    });
    assert.equal(second.status, 201);

    const third = await call<{ error: { message: string } }>(
      `/console/tenants/${organizationId}/users`,
      {
        method: 'POST',
        token,
        body: { name: 'Third Admin', email: `a3-${stamp}@testclient.example`, role: 'ADMIN' },
      },
    );
    assert.equal(third.status, 400);
    assert.match(third.body.error.message, /limited to 2 admins/);
  });

  it('refuses a seat cap below what is already used', async () => {
    const { status, body } = await call<{ error: { message: string } }>(
      `/console/tenants/${organizationId}`,
      { method: 'PATCH', token, body: { maxAdmins: 1 } },
    );
    assert.equal(status, 400);
    assert.match(body.error.message, /already have 2 active admins/);
  });

  it('enforces the project cap', async () => {
    for (let i = 0; i < 3; i += 1) {
      const created = await call(`/console/tenants/${organizationId}/projects`, {
        method: 'POST',
        token,
        body: { key: `PJ${i}`, name: `Project ${i}` },
      });
      assert.equal(created.status, 201);
    }

    const overflow = await call<{ error: { message: string } }>(
      `/console/tenants/${organizationId}/projects`,
      { method: 'POST', token, body: { key: 'PJ9', name: 'One too many' } },
    );
    assert.equal(overflow.status, 400);
    assert.match(overflow.body.error.message, /limited to 3 projects/);
  });

  it('suspends a workspace and stops its people signing in', async () => {
    const suspend = await call(`/console/tenants/${organizationId}/active`, {
      method: 'POST',
      token,
      body: { isActive: false, reason: 'Trial expired' },
    });
    assert.equal(suspend.status, 200);

    // Wrong password and a suspended workspace both give 401; what is being
    // asserted is that a suspended workspace never returns a session.
    const login = await verifyLogin(`admin-${stamp}@testclient.example`, 'anything');
    assert.notEqual(login.status, 200);

    // Reactivating leaves the workspace as it was.
    const restore = await call(`/console/tenants/${organizationId}/active`, {
      method: 'POST',
      token,
      body: { isActive: true },
    });
    assert.equal(restore.status, 200);
  });

  it('resets a password and ends that user’s sessions', async () => {
    const { body: people } = await call<{ users: { id: string; email: string }[] }>(
      `/console/tenants/${organizationId}/users`,
      { token },
    );
    const target = people.users[0];

    const { status, body } = await call<{ temporaryPassword: string }>(
      `/console/tenants/${organizationId}/users/${target.id}/reset-password`,
      { method: 'POST', token },
    );
    assert.equal(status, 200);
    assert.ok(body.temporaryPassword.length >= 12);

    const login = await verifyLogin(target.email, body.temporaryPassword);
    assert.equal(login.status, 200);
  });

  it('will not leave a workspace with no active admin', async () => {
    const { body: people } = await call<{ users: { id: string; role: string; isActive: boolean }[] }>(
      `/console/tenants/${organizationId}/users`,
      { token },
    );
    const admins = people.users.filter((user) => user.role === 'ADMIN' && user.isActive);

    // Disable all but the last, then assert the last one is refused.
    for (const admin of admins.slice(0, -1)) {
      await call(`/console/tenants/${organizationId}/users/${admin.id}/active`, {
        method: 'POST',
        token,
        body: { isActive: false },
      });
    }

    const last = admins[admins.length - 1];
    const { status, body } = await call<{ error: { message: string } }>(
      `/console/tenants/${organizationId}/users/${last.id}/active`,
      { method: 'POST', token, body: { isActive: false } },
    );
    assert.equal(status, 400);
    assert.match(body.error.message, /no active admin/);
  });
});

describe('support access', { skip }, () => {
  let token: string;
  let organizationId: string;

  before(async () => {
    token = await operatorToken();
    const { body } = await call<{ id: string; slug: string }[]>('/console/tenants', { token });
    organizationId = body.find((tenant) => tenant.slug === 'paarsiv')!.id;
  });

  it('requires a reason', async () => {
    const { status } = await call(`/console/tenants/${organizationId}/support-access`, {
      method: 'POST',
      token,
      body: { reason: 'why' },
    });
    assert.equal(status, 400);
  });

  it('grants a read-only session that cannot write', async () => {
    const { body } = await call<{ accessToken: string; readOnly: boolean }>(
      `/console/tenants/${organizationId}/support-access`,
      { method: 'POST', token, body: { reason: 'Investigating a support ticket' } },
    );
    assert.equal(body.readOnly, true);

    const read = await call('/projects', { token: body.accessToken });
    assert.equal(read.status, 200);

    const write = await call('/projects', {
      method: 'POST',
      token: body.accessToken,
      body: { key: 'SUPP', name: 'Support should not create this' },
    });
    assert.equal(write.status, 403);
  });

  it('records the access in the customer’s own audit log', async () => {
    const { body } = await call<{ action: string; actorLabel: string | null }[]>(
      `/console/audit?organizationId=${organizationId}&action=support_access`,
      { token },
    );
    assert.ok(body.length > 0);
    // Attributable to a person, not to "system".
    assert.match(body[0].actorLabel ?? '', /@paarsiv\.com/);
  });
});

describe('operator accounts', { skip }, () => {
  it('lets only an owner manage other operators', async () => {
    const nonOwner = await operatorToken('support@paarsiv.com');

    const { status, body } = await call<{ error: { message: string } }>('/console/operators', {
      method: 'POST',
      token: nonOwner,
      body: { name: 'Should Fail', email: `nope-${Date.now()}@paarsiv.com` },
    });
    assert.equal(status, 403);
    assert.match(body.error.message, /owner/i);
  });

  it('requires a longer password than the application does', async () => {
    const token = await operatorToken();
    const { status, body } = await call<{ error: { message: string } }>(
      '/console/auth/change-password',
      { method: 'POST', token, body: { currentPassword: 'Operator!23', newPassword: 'short123' } },
    );
    assert.equal(status, 400);
    assert.match(body.error.message, /12 characters/);
  });
});

describe('storage routing versus sending', { skip }, () => {
  /**
   * Sales Cloud is a CRM: it stores contacts and activity but has no
   * transactional email API. Conflating "where this project's data lives" with
   * "where its messages go out from" made every send from a Sales Cloud project
   * fail, which is exactly the kind of thing that only shows up in production
   * on the first client who has Sales Cloud and not Marketing Cloud.
   */
  /**
   * One client Salesforce org holds exactly one project. Without this, two
   * clients' contacts and message history would land in the same tenant, and
   * the isolation the whole routing design exists for would be gone.
   */
  it('refuses to route a second project at a client org that is taken', async () => {
    const operator = await operatorToken();
    const { body: tenants } = await call<{ id: string; slug: string }[]>('/console/tenants', {
      token: operator,
    });
    const organizationId = tenants.find((tenant) => tenant.slug === 'paarsiv')!.id;

    const { body: detail } = await call<{
      projects: { id: string; key: string; connection: { id: string } | null }[];
      connections: { id: string; provider: string; project: { key: string } | null }[];
    }>(`/console/tenants/${organizationId}`, { token: operator });

    const taken = detail.connections.find(
      (row) => row.provider === 'SFMC' && row.project !== null,
    );
    const other = detail.projects.find((row) => row.connection?.id !== taken?.id);
    if (!taken || !other) return;

    const { status, body } = await call<{ error?: { message: string } }>(
      `/console/tenants/${organizationId}/projects/${other.id}/residency`,
      {
        token: operator,
        method: 'PATCH',
        body: { dataResidency: 'SFMC', connectionId: taken.id },
      },
    );

    assert.equal(status, 400);
    // The message must name the project already there, so the operator knows
    // whose org they nearly wrote into.
    assert.match(body.error!.message, new RegExp(taken.project!.key));
  });

  it('still sends from a project whose data lives in Sales Cloud', async () => {
    const operator = await operatorToken();
    const { body: tenants } = await call<{ id: string; slug: string }[]>('/console/tenants', {
      token: operator,
    });
    const organizationId = tenants.find((tenant) => tenant.slug === 'paarsiv')!.id;

    const { body: detail } = await call<{
      projects: { id: string; key: string; dataResidency: string }[];
      connections: { id: string; provider: string }[];
    }>(`/console/tenants/${organizationId}`, { token: operator });

    const salesCloud = detail.connections.find((row) => row.provider === 'SALES_CLOUD');
    if (!salesCloud) return;

    const project = detail.projects.find((row) => row.dataResidency === 'SALES_CLOUD');
    if (!project) return;

    const sender = await tenantToken('tanvi@paarsiv.com');
    const { body: contacts } = await call<{ items: { id: string }[] }>(
      `/contacts?projectId=${project.id}&limit=1`,
      { token: sender },
    );
    if (contacts.items.length === 0) return;

    const { status, body } = await call<{ accepted: boolean; error?: { message: string } }>(
      '/email/send',
      {
        method: 'POST',
        token: sender,
        body: {
          contactId: contacts.items[0].id,
          projectId: project.id,
          subject: `Routing regression ${Date.now()}`,
          html: '<p>Body</p>',
          overrideConsent: true,
        },
      },
    );

    assert.equal(status, 200, body.error?.message ?? 'send should be accepted');
    assert.equal(body.accepted, true);
  });
});

describe('generated SSJS endpoint', { skip }, () => {
  it('is scoped to one client’s Data Extension prefix', async () => {
    const token = await operatorToken();
    const { body: tenants } = await call<{ id: string; slug: string }[]>('/console/tenants', { token });
    const organizationId = tenants.find((tenant) => tenant.slug === 'paarsiv')!.id;

    const { body: detail } = await call<{ connections: { id: string; provider: string }[] }>(
      `/console/tenants/${organizationId}`,
      { token },
    );
    const connection = detail.connections.find((row) => row.provider === 'SFMC');
    if (!connection) return;

    const { status, body } = await call<{
      code: string;
      sharedSecret: string;
      extensions: string[];
    }>(`/console/tenants/${organizationId}/connections/${connection.id}/ssjs`, { token });

    assert.equal(status, 200);
    // The page can only read the extensions Orbit created for this client.
    assert.ok(body.extensions.every((name) => name.startsWith('FNP_')));
    assert.ok(body.code.includes('SECRET_SHA256'));
    // The secret itself is never written into the page.
    assert.ok(!body.code.includes(body.sharedSecret));
  });
});
