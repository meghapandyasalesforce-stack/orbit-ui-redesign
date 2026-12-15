'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { consoleApi, consoleLogin } from '@/lib/console-api';
import { useConsoleStore } from '@/lib/console-store';
import { relative } from '@/lib/format';
import { ApiError } from '@/lib/api';
import { ConsoleIcon } from '@/components/console/console-icon';
import { ConsoleOverview } from '@/components/console/console-overview';
import { TenantAdminPanel } from '@/components/console/tenant-admin-panel';
import { ConfirmDialog, ErrorNote, Field, Loading, Modal, Tabs, useToast } from '@/components/ui';

import styles from './console.module.css';

type ConnectionProvider = 'SFMC' | 'SALES_CLOUD';
type DataResidency = 'NATIVE' | 'SFMC' | 'SALES_CLOUD';

interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  counts: { users: number; projects: number; contacts: number; communications: number };
  connections: { id: string; name: string; provider: ConnectionProvider; status: string; isDegraded: boolean }[];
  projects: { id: string; key: string; name: string; dataResidency: DataResidency; connectionId: string | null }[];
  warnings: string[];
}

interface TenantDetail {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  plan: 'TRIAL' | 'STANDARD' | 'ENTERPRISE';
  maxAdmins: number;
  maxUsers: number | null;
  maxProjects: number | null;
  suspendedReason: string | null;
  operatorNotes: string | null;
  projects: {
    id: string;
    key: string;
    name: string;
    dataResidency: DataResidency;
    connection: { id: string; name: string; provider: ConnectionProvider } | null;
    _count: { tasks: number; contacts: number };
  }[];
  connections: {
    id: string;
    name: string;
    provider: ConnectionProvider;
    config: Record<string, string>;
    status: string;
    lastTestedAt: string | null;
    credentials: Record<string, string>;
    requiredCredentials: string[];
    optionalCredentials: string[];
    /** One client org holds one project. Null until it is assigned. */
    project: { id: string; key: string; name: string } | null;
  }[];
}

/**
 * The Paarsiv control plane.
 *
 * Console branding distinguishes operator tools from a client workspace.
 */
export default function ConsolePage() {
  const { operator, hydrated } = useConsoleStore();
  if (!hydrated) {
    return (
      <div className="console-root flex items-center justify-center">
        <span className="label">Loading console…</span>
      </div>
    );
  }
  return operator ? <ConsoleShell /> : <ConsoleLogin />;
}

function ConsoleLogin() {
  const { setSession } = useConsoleStore();
  const [email, setEmail] = useState('ops@paarsiv.com');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setSession(await consoleLogin(email, password));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className={`console-root ${styles.loginPage}`}>
      <section className={styles.loginCard} aria-label="Orbit Console sign-in">
        <header className={styles.loginHeader}>
          <span className={styles.mark} aria-hidden="true">P</span>
          <div className={styles.loginDesktopTitle}>
            <h1>Orbit Console</h1>
            <p>Paarsiv internal · Operator sign-in</p>
          </div>
          <span className={styles.loginMobileBrand}>Orbit Console</span>
        </header>

        <div className={styles.loginBody}>
          <div className={styles.loginMobileIntro}>
            <h1>Sign in</h1>
            <p>Use your Paarsiv operator account.</p>
          </div>
          <form onSubmit={submit} className={styles.loginForm}>
            <Field label="Email">
              <input
                className="input"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="username"
                required
              />
            </Field>
            <div className="flex flex-col gap-1.5">
              <label className="label" htmlFor="console-password">Password</label>
              <div className={styles.loginPassword}>
                <input
                  id="console-password"
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((shown) => !shown)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>
            <button
              type="button"
              className={styles.loginRecovery}
              aria-haspopup="dialog"
              onClick={() => setShowRecovery(true)}
            >
              Forgot password?
            </button>
            {error ? <ErrorNote message={error} /> : null}
            <button type="submit" className="btn btn-primary h-9" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
          <p className={styles.loginNote}>Use your Paarsiv operator account to sign in.</p>
        </div>
      </section>
      {showRecovery ? (
        <Modal title="Reset your Console password" onClose={() => setShowRecovery(false)} width={420}>
          <p className="text-[13px] text-ink-2">
            Contact a Paarsiv Console owner and give them the email address you use to sign in.
            They can issue a temporary password for your operator account.
          </p>
        </Modal>
      ) : null}
    </main>
  );
}

function ConsoleShell() {
  const { operator, clear } = useConsoleStore();
  const [selected, setSelected] = useState<string | null>(null);
  const [creatingTenant, setCreatingTenant] = useState(false);
  const [operators, setOperators] = useState(false);

  const { data: tenants, isLoading } = useQuery({
    queryKey: ['console', 'tenants'],
    queryFn: () => consoleApi<TenantSummary[]>('/tenants'),
  });

  /*
   * Deliberately no auto-select.
   *
   * It used to open whichever workspace came back first, which answers "what is
   * in this client?" but never "which client needs me?" — and quietly implied
   * the operator was already looking at something relevant. The overview is the
   * honest landing.
   */

  return (
    <div className="console-root">
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <span className={styles.mark} aria-hidden="true">P</span>
          <div>
            <p>Orbit Console</p>
            <small>Paarsiv internal · all clients</small>
          </div>
        </div>
        <div className={styles.operatorActions}>
          <span>{operator?.email}</span>
          <button className="btn btn-sm" onClick={() => setOperators(true)}><ConsoleIcon name="orgs" />Operators</button>
          <button className={`btn btn-sm ${styles.signOut}`} onClick={clear}><ConsoleIcon name="logout" />Sign out</button>
        </div>
      </header>

      <main className={styles.main}>
        {isLoading ? (
          <Loading rows={4} />
        ) : (
          <div className={styles.layout}>
            <nav className={styles.navigation} aria-label="Console navigation">
              <label className={styles.workspaceSwitcher}>
                <span>Workspace</span>
                <select
                  className="select"
                  value={selected ?? ''}
                  onChange={(event) => setSelected(event.target.value || null)}
                >
                  <option value="">All workspaces · Overview</option>
                  {(tenants ?? []).map((tenant) => (
                    <option key={tenant.id} value={tenant.id}>
                      {tenant.name}{tenant.isActive === false ? ' (suspended)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn btn-primary" onClick={() => setCreatingTenant(true)}>
                <ConsoleIcon name="plus" />New workspace
              </button>
            </nav>

            {selected ? (
              <TenantPanel organizationId={selected} />
            ) : (tenants ?? []).length > 0 ? (
              <ConsoleOverview tenants={tenants ?? []} onOpen={setSelected} />
            ) : (
              <div className="card flex flex-col items-start gap-3 p-6">
                <div>
                  <p className="text-[15px] font-semibold">No workspaces yet</p>
                  <p className="mt-1 max-w-[52ch] text-[13px] text-ink-3">
                    A workspace is one client. Creating it also creates its first admin and the
                    default board columns, so somebody can sign in to it straight away — a
                    workspace without an admin would need an operator to repair it by hand.
                  </p>
                </div>
                <button className="btn btn-primary" onClick={() => setCreatingTenant(true)}>
                  Create the first workspace
                </button>
                <p className="text-[12px] text-ink-3">
                  Client Salesforce orgs and storage routing are set up inside a workspace, once
                  it exists.
                </p>
              </div>
            )}
          </div>
        )}
      </main>

      {creatingTenant ? (
        <CreateTenantModal onClose={() => setCreatingTenant(false)} onCreated={setSelected} />
      ) : null}
      {operators ? <OperatorsModal onClose={() => setOperators(false)} /> : null}
    </div>
  );
}

function CreateTenantModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (organizationId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: '',
    slug: '',
    plan: 'STANDARD' as 'TRIAL' | 'STANDARD' | 'ENTERPRISE',
    adminName: '',
    adminEmail: '',
  });
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      consoleApi<{
        organization: { id: string; name: string };
        admin: { email: string };
        temporaryPassword: string;
      }>('/tenants', { method: 'POST', body: form }),
    onSuccess: (result) => {
      setCreated({ email: result.admin.email, password: result.temporaryPassword });
      onCreated(result.organization.id);
      void queryClient.invalidateQueries({ queryKey: ['console'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not create the workspace'),
  });

  if (created) {
    return (
      <Modal
        title="Workspace created"
        subtitle="This password is shown once."
        onClose={onClose}
        footer={
          <button className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        }
      >
        <div className="flex flex-col gap-2 text-[13px]">
          <p>
            <span className="label">First admin</span> {created.email}
          </p>
          <p className="card px-3 py-2 font-mono text-[14px]">{created.password}</p>
          <p className="text-[12px] text-ink-3">
            They can sign in at the app immediately. Default board columns are already set up.
          </p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title="New workspace"
      subtitle="Creates the account, its first admin and the default board columns."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!form.name || !form.slug || !form.adminEmail || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? 'Creating…' : 'Create workspace'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Client name" required>
            <input
              className="input"
              value={form.name}
              placeholder="Cobb Italy"
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  name: e.target.value,
                  // Suggested until they type their own.
                  slug: f.slug || e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
                }))
              }
            />
          </Field>
          <Field label="Slug" required hint="Lowercase, used in URLs">
            <input
              className="input font-mono"
              value={form.slug}
              onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value.toLowerCase() }))}
            />
          </Field>
        </div>
        <Field label="Plan">
          <select
            className="select"
            value={form.plan}
            onChange={(e) => setForm((f) => ({ ...f, plan: e.target.value as typeof f.plan }))}
          >
            <option value="TRIAL">Trial — 2 admins, 10 users, 3 projects</option>
            <option value="STANDARD">Standard — 5 admins, 50 users, 25 projects</option>
            <option value="ENTERPRISE">Enterprise — 20 admins, unlimited</option>
          </select>
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="First admin name" required>
            <input
              className="input"
              value={form.adminName}
              onChange={(e) => setForm((f) => ({ ...f, adminName: e.target.value }))}
            />
          </Field>
          <Field label="First admin email" required>
            <input
              type="email"
              className="input"
              value={form.adminEmail}
              onChange={(e) => setForm((f) => ({ ...f, adminEmail: e.target.value }))}
            />
          </Field>
        </div>
      </div>
    </Modal>
  );
}

function OperatorsModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [changing, setChanging] = useState(false);
  const [passwords, setPasswords] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ['console', 'operators'],
    queryFn: () =>
      consoleApi<
        { id: string; name: string; email: string; isActive: boolean; isOwner: boolean; lastLoginAt: string | null }[]
      >('/operators'),
  });

  const changePassword = useMutation({
    mutationFn: () =>
      consoleApi('/auth/change-password', {
        method: 'POST',
        body: { currentPassword: passwords.current, newPassword: passwords.next },
      }),
    onSuccess: () => {
      setNotice('Password changed. Every other console session has been signed out.');
      setPasswords({ current: '', next: '', confirm: '' });
      setChanging(false);
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not change the password'),
  });

  const setActive = useMutation({
    mutationFn: (input: { id: string; isActive: boolean }) =>
      consoleApi(`/operators/${input.id}/active`, {
        method: 'POST',
        body: { isActive: input.isActive },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['console', 'operators'] }),
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not change that'),
  });

  return (
    <Modal
      title="Console accounts"
      subtitle="Paarsiv staff with access to every client's configuration."
      width={620}
      onClose={onClose}
      footer={
        <button className="btn btn-primary" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}
        {notice ? (
          <p className="text-[12px]" style={{ color: 'var(--green)' }}>
            {notice}
          </p>
        ) : null}

        <div className="card overflow-hidden">
          {(data ?? []).map((row) => (
            <div key={row.id} className="flex items-center gap-2 border-b px-3 py-2 last:border-0">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">
                  {row.name}
                  {row.isOwner ? (
                    <span className="badge ml-1.5" style={{ background: 'var(--amber-soft)', color: 'var(--amber)' }}>
                      Owner
                    </span>
                  ) : null}
                </span>
                <span className="block text-[11px] text-ink-3">
                  {row.email} · {row.lastLoginAt ? relative(row.lastLoginAt) : 'never signed in'}
                </span>
              </span>
              <button
                className="btn btn-sm"
                onClick={() => setActive.mutate({ id: row.id, isActive: !row.isActive })}
              >
                {row.isActive ? 'Disable' : 'Enable'}
              </button>
            </div>
          ))}
        </div>

        {changing ? (
          <div className="card flex flex-col gap-2 p-3">
            <Field label="Current password">
              <input
                type="password"
                className="input"
                value={passwords.current}
                onChange={(e) => setPasswords((p) => ({ ...p, current: e.target.value }))}
              />
            </Field>
            <Field label="New password" hint="At least 12 characters">
              <input
                type="password"
                className="input"
                value={passwords.next}
                onChange={(e) => setPasswords((p) => ({ ...p, next: e.target.value }))}
              />
            </Field>
            <button
              className="btn btn-primary"
              disabled={passwords.next.length < 12 || changePassword.isPending}
              onClick={() => changePassword.mutate()}
            >
              {changePassword.isPending ? 'Changing…' : 'Change my password'}
            </button>
          </div>
        ) : (
          <button className="btn self-start" onClick={() => setChanging(true)}>
            Change my password
          </button>
        )}
      </div>
    </Modal>
  );
}

function TenantPanel({ organizationId }: { organizationId: string }) {
  const queryClient = useQueryClient();
  const { toast, success, failure } = useToast();
  const [tab, setTab] = useState<'account' | 'storage' | 'orgs'>('account');
  const [editing, setEditing] = useState<TenantDetail['connections'][number] | null>(null);
  const [creating, setCreating] = useState(false);
  const [routing, setRouting] = useState<TenantDetail['projects'][number] | null>(null);
  const [results, setResults] = useState<Record<string, { ok: boolean; mock: boolean; checks: { name: string; status: string; detail: string }[] }>>({});

  const { data, isLoading } = useQuery({
    queryKey: ['console', 'tenant', organizationId],
    queryFn: () => consoleApi<TenantDetail>(`/tenants/${organizationId}`),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['console'] });
  };

  const test = useMutation({
    mutationFn: (id: string) =>
      consoleApi<{ ok: boolean; mock: boolean; checks: { name: string; status: string; detail: string }[] }>(
        `/tenants/${organizationId}/connections/${id}/test`,
        { method: 'POST' },
      ),
    onSuccess: (result, id) => {
      setResults((current) => ({ ...current, [id]: result }));
      invalidate();
    },
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Test failed'),
  });

  const provision = useMutation({
    mutationFn: (id: string) =>
      consoleApi<{ created: string[]; existing: string[]; connection: string }>(
        `/tenants/${organizationId}/connections/${id}/provision`,
        { method: 'POST' },
      ),
    onSuccess: (result) =>
      success(`${result.connection}: ${result.created.length} created, ${result.existing.length} already there`),
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Provisioning failed'),
  });

  if (isLoading || !data) return <Loading rows={5} />;

  const orbitProjects = data.projects.filter((project) => project.dataResidency === 'NATIVE').length;
  const orgProjects = data.projects.filter(
    (project) => project.dataResidency !== 'NATIVE' && project.connection,
  ).length;

  return (
    <div className="flex flex-col gap-4">
      {toast}

      <h1 className="text-[19px] font-semibold">{data.name}</h1>

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: 'account' as const, label: 'Account & people' },
          { key: 'storage' as const, label: 'Project routing', count: data.projects.length },
          { key: 'orgs' as const, label: 'Client orgs', count: data.connections.length },
        ]}
      />

      {tab === 'account' ? (
        <TenantAdminPanel organizationId={organizationId} tenant={data} onChanged={invalidate} />
      ) : null}

      {tab === 'storage' ? (
        <section className="card min-w-0" aria-labelledby="project-routing-title">
          <div className={styles.routingToolbar}>
            <h2 id="project-routing-title" className="text-[15px] font-semibold">Project data routing</h2>
            <dl className={styles.routingSummary}>
              <div>
                <dt>Orbit</dt>
                <dd>{orbitProjects}</dd>
              </div>
              <div>
                <dt>Client org assigned</dt>
                <dd>{orgProjects}</dd>
              </div>
              <div>
                <dt>Needs a client org</dt>
                <dd>{data.projects.length - orbitProjects - orgProjects}</dd>
              </div>
            </dl>
          </div>
          {data.projects.length === 0 ? (
            <p className="border-t p-4 text-[13px] text-ink-3">This workspace has no projects to route.</p>
          ) : (
            <div className={styles.routingScroll}>
              <table className={`table ${styles.routingTable}`}>
                <colgroup>
                  <col className={styles.routingKey} />
                  <col />
                  <col className={styles.routingBackend} />
                  <col className={styles.routingOrg} />
                  <col className={styles.routingRecords} />
                  <col className={styles.routingAction} />
                </colgroup>
                <thead className={styles.routingHead}>
                  <tr>
                    <th>Key</th>
                    <th>Project</th>
                    <th>Backend</th>
                    <th>Client org</th>
                    <th>Records</th>
                    <th><span className="sr-only">Action</span></th>
                  </tr>
                </thead>
                <tbody>
                  {data.projects.map((project) => (
                    <tr key={project.id}>
                      <td>
                        <span className="issue-key">{project.key}</span>
                      </td>
                      <td className={styles.routingName}>{project.name}</td>
                      <td data-label="Backend">
                        <span
                          className="badge"
                          style={
                            project.dataResidency === 'NATIVE'
                              ? { background: 'var(--surface-3)', color: 'var(--ink-2)' }
                              : { background: 'var(--blue-soft)', color: 'var(--blue)' }
                          }
                        >
                          {project.dataResidency === 'NATIVE'
                            ? 'Orbit'
                            : project.dataResidency === 'SFMC'
                              ? 'Marketing Cloud'
                              : 'Sales Cloud'}
                        </span>
                      </td>
                      <td data-label="Client org" className="text-[12px] text-ink-2">
                        {project.connection?.name ?? (
                          <span style={{ color: project.dataResidency === 'NATIVE' ? 'var(--ink-3)' : 'var(--red)' }}>
                            {project.dataResidency === 'NATIVE' ? '—' : 'not attached'}
                          </span>
                        )}
                      </td>
                      <td data-label="Records" className="figure text-[12px] text-ink-3">
                        {project._count.tasks} tasks · {project._count.contacts} contacts
                      </td>
                      <td className={styles.routingControl}>
                        <button className="btn btn-sm" onClick={() => setRouting(project)}>
                          Route
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {tab === 'orgs' ? (
        <section className="flex flex-col gap-3" aria-labelledby="client-orgs-title">
          <div className={styles.clientOrgsHeader}>
            <div>
              <h2 id="client-orgs-title" className="text-[15px] font-semibold">
                {data.connections.length ? 'Client org connections' : 'No client orgs connected'}
              </h2>
              <p className="mt-1 text-[13px] text-ink-3">
                Connect Salesforce Marketing Cloud or Sales Cloud to use it as a project’s storage backend.
              </p>
            </div>
            <button className="btn btn-sm btn-primary" onClick={() => setCreating(true)}>
              + Connect a client org
            </button>
          </div>

          {data.connections.length === 0 ? (
            <section className="card p-4" aria-labelledby="current-storage-title">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="current-storage-title" className="text-[15px] font-semibold">Current project storage</h3>
                {data.projects.length > 0 ? (
                  <button className="btn btn-sm" onClick={() => setTab('storage')}>View project routing</button>
                ) : null}
              </div>
              {data.projects.length > 0 ? (
                <ul className={styles.storageList}>
                  {data.projects.map((project) => (
                    <li key={project.id}>
                      <div>
                        <span className="issue-key">{project.key}</span>
                        <p className="mt-1 text-[13px] font-medium">{project.name}</p>
                      </div>
                      <span className="badge">
                        {project.dataResidency === 'NATIVE' ? 'Orbit' : 'Client org required'}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[13px] text-ink-3">This workspace has no projects yet.</p>
              )}
            </section>
          ) : (
            <div className="grid gap-3 xl:grid-cols-2">
              {data.connections.map((connection) => {
                const result = results[connection.id];
                return (
                  <div key={connection.id} className="card p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-[14px] font-semibold">{connection.name}</h3>
                        <p className="label mt-0.5">
                          {connection.provider === 'SFMC' ? 'Marketing Cloud' : 'Sales Cloud'}
                        </p>
                      </div>
                      <span
                        className="badge"
                        style={
                          connection.status === 'CONNECTED'
                            ? { background: 'var(--green-soft)', color: 'var(--green)' }
                            : connection.status === 'FAILED'
                              ? { background: 'var(--red-soft)', color: 'var(--red)' }
                              : { background: 'var(--surface-3)', color: 'var(--ink-3)' }
                        }
                      >
                        {connection.status}
                      </span>
                    </div>

                    <dl className="mt-2.5 flex flex-col gap-1 text-[11px]">
                      {Object.entries(connection.credentials).map(([field, state]) => (
                        <div key={field} className="flex justify-between gap-3">
                          <dt className="label">{field}</dt>
                          <dd
                            className="font-mono"
                            style={{ color: state === 'not set' ? 'var(--ink-3)' : 'var(--green)' }}
                          >
                            {state}
                          </dd>
                        </div>
                      ))}
                    </dl>

                    <p className="mt-2 text-[11px] text-ink-3">
                      {connection.project
                        ? `Holds ${connection.project.key} — ${connection.project.name}`
                        : 'No project routed here'}
                      {connection.lastTestedAt ? ` · tested ${relative(connection.lastTestedAt)}` : ''}
                    </p>

                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      <button
                        className="btn btn-sm btn-primary"
                        disabled={test.isPending}
                        onClick={() => test.mutate(connection.id)}
                      >
                        Test
                      </button>
                      {connection.provider === 'SFMC' ? (
                        <button
                          className="btn btn-sm"
                          disabled={provision.isPending}
                          onClick={() => provision.mutate(connection.id)}
                        >
                          Provision DEs
                        </button>
                      ) : null}
                      <button className="btn btn-sm" onClick={() => setEditing(connection)}>
                        Edit
                      </button>
                    </div>

                    {result ? (
                      <div className="mt-2.5 flex flex-col gap-1">
                        {result.checks.map((check) => (
                          <p key={check.name} className="text-[11px]">
                            <span
                              style={{
                                color:
                                  check.status === 'PASS'
                                    ? 'var(--green)'
                                    : check.status === 'FAIL'
                                      ? 'var(--red)'
                                      : 'var(--ink-3)',
                              }}
                            >
                              {check.status}
                            </span>{' '}
                            <span className="text-ink-2">
                              {check.name} — {check.detail}
                            </span>
                          </p>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {routing ? (
        <RouteModal
          organizationId={organizationId}
          project={routing}
          connections={data.connections}
          onClose={() => setRouting(null)}
          onSaved={() => {
            success('Routing updated');
            invalidate();
          }}
        />
      ) : null}

      {creating || editing ? (
        <ConnectionModal
          organizationId={organizationId}
          connection={editing ?? undefined}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={() => {
            success(editing ? 'Connection updated' : 'Client org connected');
            invalidate();
          }}
        />
      ) : null}
    </div>
  );
}

function RouteModal({
  organizationId,
  project,
  connections,
  onClose,
  onSaved,
}: {
  organizationId: string;
  project: TenantDetail['projects'][number];
  connections: TenantDetail['connections'];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [residency, setResidency] = useState<DataResidency>(project.dataResidency);
  const [connectionId, setConnectionId] = useState(project.connection?.id ?? '');
  const [error, setError] = useState<string | null>(null);

  const eligible = connections.filter(
    (connection) => residency !== 'NATIVE' && connection.provider === residency,
  );

  const save = useMutation({
    mutationFn: () =>
      consoleApi(`/tenants/${organizationId}/projects/${project.id}/residency`, {
        method: 'PATCH',
        body: { dataResidency: residency, connectionId: residency === 'NATIVE' ? undefined : connectionId },
      }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not save'),
  });

  return (
    <Modal
      title={`Route ${project.key}`}
      subtitle={project.name}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={(residency !== 'NATIVE' && !connectionId) || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}

        <Field label="Contacts and messages go to" required>
          <select
            className="select"
            value={residency}
            onChange={(event) => {
              setResidency(event.target.value as DataResidency);
              setConnectionId('');
            }}
          >
            <option value="NATIVE">Orbit backend — client has no Salesforce</option>
            <option value="SFMC">The client&apos;s Marketing Cloud</option>
            <option value="SALES_CLOUD">The client&apos;s Sales Cloud</option>
          </select>
        </Field>

        {residency !== 'NATIVE' ? (
          eligible.length === 0 ? (
            <ErrorNote message="No connection of that type exists for this workspace. Add one on the Client orgs tab." />
          ) : (
            <Field label="Client org" required>
              <select
                className="select"
                value={connectionId}
                onChange={(event) => setConnectionId(event.target.value)}
              >
                <option value="">Choose…</option>
                {eligible.map((connection) => (
                  <option key={connection.id} value={connection.id}>
                    {connection.name}
                  </option>
                ))}
              </select>
            </Field>
          )
        ) : null}

        <p className="text-[11px] leading-relaxed text-ink-3">
          Tasks, sprints, comments and the plan stay in Orbit regardless. Only the client&apos;s own
          records — contacts and the message history — follow this setting.
        </p>
      </div>
    </Modal>
  );
}

function ConnectionModal({
  organizationId,
  connection,
  onClose,
  onSaved,
}: {
  organizationId: string;
  connection?: TenantDetail['connections'][number];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(connection?.name ?? '');
  const [provider, setProvider] = useState<ConnectionProvider>(connection?.provider ?? 'SFMC');
  const [config, setConfig] = useState<Record<string, string>>(connection?.config ?? {});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  // Only the settings whose value is not self-evident from the name.
  const CONFIG_HINTS: Record<string, string> = {
    folderId: 'Data Extension folder — the number in the Email Studio URL',
    dePrefix: 'Prefixes every table Orbit creates in this org',
    externalIdField: 'Unique External ID on Contact, or upserts become inserts',
  };

  const configFields =
    provider === 'SFMC'
      ? ['authUrl', 'restBaseUrl', 'soapBaseUrl', 'emailDefinitionKey', 'dePrefix', 'folderId']
      : ['loginUrl', 'apiVersion', 'contactObject', 'activityObject', 'externalIdField'];

  const secretFields =
    connection?.requiredCredentials.concat(connection.optionalCredentials) ??
    (provider === 'SFMC'
      ? ['clientId', 'clientSecret', 'accountId', 'webhookSecret']
      : ['clientId', 'username', 'privateKey', 'clientSecret']);

  const save = useMutation({
    mutationFn: () =>
      consoleApi(
        connection
          ? `/tenants/${organizationId}/connections/${connection.id}`
          : `/tenants/${organizationId}/connections`,
        {
          method: connection ? 'PATCH' : 'POST',
          body: {
            name,
            ...(connection ? {} : { provider }),
            config,
            ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
          },
        },
      ),
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not save'),
  });

  return (
    <Modal
      title={connection ? `Edit ${connection.name}` : 'Connect a client org'}
      subtitle="Credentials are encrypted before storage and never returned."
      width={620}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : connection ? 'Save' : 'Connect'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Name" required>
            <input
              className="input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="FNP Marketing Cloud"
            />
          </Field>
          <Field label="Product" required>
            <select
              className="select"
              value={provider}
              disabled={Boolean(connection)}
              onChange={(event) => setProvider(event.target.value as ConnectionProvider)}
            >
              <option value="SFMC">Marketing Cloud</option>
              <option value="SALES_CLOUD">Sales Cloud</option>
            </select>
          </Field>
        </div>

        <div className="grid gap-2.5 md:grid-cols-2">
          {configFields.map((field) => (
            <Field key={field} label={field} hint={CONFIG_HINTS[field]}>
              <input
                className="input font-mono text-[12px]"
                value={config[field] ?? ''}
                onChange={(event) => setConfig((current) => ({ ...current, [field]: event.target.value }))}
              />
            </Field>
          ))}
        </div>

        <div className="grid gap-2.5 md:grid-cols-2">
          {secretFields.map((field) => (
            <Field key={field} label={field} hint={connection?.credentials[field]}>
              <input
                type={field.toLowerCase().includes('secret') || field === 'privateKey' ? 'password' : 'text'}
                className="input font-mono text-[12px]"
                value={secrets[field] ?? ''}
                placeholder={connection ? 'unchanged' : ''}
                onChange={(event) => setSecrets((current) => ({ ...current, [field]: event.target.value }))}
              />
            </Field>
          ))}
        </div>
      </div>
    </Modal>
  );
}
