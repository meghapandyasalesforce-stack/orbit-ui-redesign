'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { consoleApi } from '@/lib/console-api';
import { relative } from '@/lib/format';
import { EmptyState, ErrorNote, Loading } from '@/components/ui';

import styles from './console-overview.module.css';

interface TenantSummary {
  id: string;
  name: string;
  isActive: boolean;
  counts: { users: number; projects: number; contacts: number; communications: number };
  connections: { id: string; name: string; status: string; isDegraded: boolean }[];
  projects: { dataResidency: string; connectionId: string | null }[];
  warnings: string[];
}

interface SweepResult {
  tenant: string;
  connection: string;
  ok: boolean;
  mock: boolean;
  error?: string;
  checks?: { name: string; status: string; detail?: string }[];
}

interface AuditRow {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
  actorLabel: string | null;
  organization: { id: string; name: string } | null;
  actor: { name: string } | null;
}

/**
 * The fleet, before any one client.
 *
 * The console used to open straight into whichever workspace happened to be
 * first, which answers "what is in this client?" but never "which client needs
 * me?" — the question an operator running twenty of them actually has. Two
 * things that already existed in the API and were reachable from nothing in the
 * interface live here: the health sweep across every client org, and the audit
 * trail across every workspace.
 */
export function ConsoleOverview({
  tenants,
  onOpen,
  onOpenRouting,
}: {
  tenants: TenantSummary[];
  onOpen: (id: string) => void;
  onOpenRouting: (id: string) => void;
}) {
  const totals = tenants.reduce(
    (sum, tenant) => ({
      users: sum.users + tenant.counts.users,
      projects: sum.projects + tenant.counts.projects,
      contacts: sum.contacts + tenant.counts.contacts,
      messages: sum.messages + tenant.counts.communications,
      orgs: sum.orgs + tenant.connections.length,
    }),
    { users: 0, projects: 0, contacts: 0, messages: 0, orgs: 0 },
  );

  const projects = tenants.flatMap((tenant) => tenant.projects);
  const orbitCount = projects.filter((project) => project.dataResidency === 'NATIVE').length;
  const assignedCount = projects.filter(
    (project) => project.dataResidency !== 'NATIVE' && project.connectionId !== null,
  ).length;
  const routing = [
    { label: 'Stored in Orbit', count: orbitCount },
    { label: 'Client org assigned', count: assignedCount },
    { label: 'Needs a client org', count: projects.length - orbitCount - assignedCount },
  ];

  const suspended = tenants.filter((tenant) => tenant.isActive === false);
  const needsAttention = tenants.filter((tenant) => tenant.warnings.length > 0);
  const degraded = tenants.flatMap((tenant) =>
    tenant.connections
      .filter((connection) => connection.isDegraded || connection.status === 'FAILED')
      .map((connection) => ({ tenant: tenant.name, ...connection })),
  );

  const sweep = useMutation({
    mutationFn: () => consoleApi<SweepResult[]>('/health-sweep', { method: 'POST', body: {} }),
  });

  const { data: audit, isLoading: auditLoading, isError: auditError } = useQuery({
    queryKey: ['console', 'audit'],
    queryFn: () => consoleApi<AuditRow[]>('/audit'),
  });

  return (
    <div className={styles.overview}>
      <h1>Workspace overview</h1>
      <dl className={styles.metrics} aria-label="Workspace totals">
        <Tile value={tenants.length} label="Workspaces" />
        <Tile value={totals.orgs} label="Client orgs" />
        <Tile value={totals.projects} label="Projects" />
        <Tile value={totals.users} label="People" />
        <Tile value={totals.contacts} label="Contacts" />
        <Tile value={totals.messages} label="Messages" />
      </dl>

      <section className={styles.panel} aria-labelledby="routing-chart-title">
        <div className={styles.chartHeader}>
          <h2 id="routing-chart-title" className={styles.sectionTitle}>Project routing</h2>
          {tenants.length === 1 ? (
            <button type="button" className="btn btn-sm" onClick={() => onOpenRouting(tenants[0].id)}>
              View project routing
            </button>
          ) : (
            <select
              className={`select ${styles.chartPicker}`}
              aria-label="View project routing for a workspace"
              value=""
              onChange={(event) => onOpenRouting(event.target.value)}
            >
              <option value="" disabled>View project routing</option>
              {tenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
            </select>
          )}
        </div>
        <dl className={styles.routingChart}>
          {routing.map(({ label, count }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <span className={styles.chartTrack} aria-hidden="true">
                  <span style={{ width: `${100 * count / Math.max(1, projects.length)}%` }} />
                </span>
                <span>{count}</span>
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {tenants.length > 0 ? (
        <section className={styles.panel} aria-labelledby="workspace-directory">
          <h2 id="workspace-directory" className={styles.sectionTitle}>Workspace directory</h2>
          <ul className={styles.directory}>
            {tenants.map((tenant) => (
              <li key={tenant.id} className={styles.workspace}>
                <div className={styles.workspaceIdentity}>
                  <h3>{tenant.name}</h3>
                  <span className="badge">{tenant.isActive ? 'Active' : 'Suspended'}</span>
                </div>
                <dl className={styles.workspaceCounts}>
                  <Tile value={tenant.counts.projects} label="Projects" />
                  <Tile value={tenant.counts.users} label="People" />
                  <Tile value={tenant.counts.contacts} label="Contacts" />
                  <Tile value={tenant.counts.communications} label="Messages" />
                  <Tile value={tenant.connections.length} label="Client orgs" />
                </dl>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Open workspace: ${tenant.name}`}
                  onClick={() => onOpen(tenant.id)}
                >
                  Open workspace <span aria-hidden="true">→</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className={styles.panels}>
        <section className={styles.panel}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold">Needs attention</h2>
              <p className="mt-0.5 text-[12px] text-ink-3">
                Suspended workspaces, projects routed at an org that is not configured, and
                connections that failed their last test.
              </p>
            </div>
            <button
              className="btn btn-primary btn-sm"
              disabled={sweep.isPending}
              onClick={() => sweep.mutate()}
            >
              {sweep.isPending ? 'Testing every org…' : 'Run health sweep'}
            </button>
          </div>

          {suspended.length === 0 && needsAttention.length === 0 && degraded.length === 0 ? (
            <p className={styles.empty}>No workspaces or connections need attention.</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-1.5">
              {suspended.map((tenant) => (
                <Row
                  key={`s-${tenant.id}`}
                  tone="red"
                  tenant={tenant.name}
                  text="Suspended — nobody in this workspace can sign in"
                  onOpen={() => onOpen(tenant.id)}
                />
              ))}
              {degraded.map((connection) => (
                <Row
                  key={`d-${connection.id}`}
                  tone="red"
                  tenant={connection.tenant}
                  text={`${connection.name} failed its last test`}
                />
              ))}
              {needsAttention.flatMap((tenant) =>
                tenant.warnings.map((warning) => (
                  <Row
                    key={`w-${tenant.id}-${warning}`}
                    tone="amber"
                    tenant={tenant.name}
                    text={warning}
                    onOpen={() => onOpen(tenant.id)}
                  />
                )),
              )}
            </ul>
          )}

          {sweep.isError ? <ErrorNote message="The health sweep could not run." /> : null}
          {sweep.data ? (
            <div className="mt-4 border-t pt-3">
              <p className="label mb-2">Health sweep · {sweep.data.length} connection(s)</p>
              {sweep.data.length === 0 ? (
                <p className="text-[13px] text-ink-3">No client orgs are connected yet.</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {sweep.data.map((result) => (
                    <li
                      key={`${result.tenant}-${result.connection}`}
                      className="flex flex-wrap items-center gap-2 text-[13px]"
                    >
                      <span
                        className="badge"
                        style={
                          result.ok
                            ? { background: 'var(--green-soft)', color: 'var(--green)' }
                            : { background: 'var(--red-soft)', color: 'var(--red)' }
                        }
                      >
                        {result.ok ? 'OK' : 'FAILED'}
                      </span>
                      <span className="font-medium">{result.tenant}</span>
                      <span className="text-ink-3">· {result.connection}</span>
                      {result.mock ? <span className="badge">mock</span> : null}
                      {result.error ? (
                        <span className="text-[12px]" style={{ color: 'var(--red)' }}>
                          {result.error}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </section>

        <section className={styles.panel}>
          <h2 className="text-[14px] font-semibold">Recent activity</h2>
          <p className="mt-0.5 text-[12px] text-ink-3">
            Recent changes across all workspaces, including operator actions.
          </p>

          {auditLoading ? (
            <div className="mt-3">
              <Loading rows={4} />
            </div>
          ) : auditError ? (
            <ErrorNote message="Could not load recent activity." />
          ) : (audit ?? []).length === 0 ? (
            <p className={styles.empty}>No recent activity.</p>
          ) : (
            <ul className={styles.activity}>
              {(audit ?? []).slice(0, 25).map((row) => (
                <li key={row.id}>
                  <div>
                    <strong>{row.action}</strong>
                    <p>{row.organization?.name ?? 'Console'} · {row.actorLabel ?? row.actor?.name ?? 'System'}</p>
                  </div>
                  <time dateTime={row.createdAt}>{relative(row.createdAt)}</time>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {tenants.length === 0 ? (
        <EmptyState
          title="No workspaces yet"
          hint="Everything above fills in once the first client is on the platform."
        />
      ) : null}
    </div>
  );
}

function Tile({ value, label }: { value: number; label: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function Row({
  tone,
  tenant,
  text,
  onOpen,
}: {
  tone: 'red' | 'amber';
  tenant: string;
  text: string;
  onOpen?: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center gap-2 text-[13px]">
      <span
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ background: tone === 'red' ? 'var(--red)' : 'var(--amber)' }}
      />
      <span className="font-medium">{tenant}</span>
      <span className="text-ink-3">{text}</span>
      {onOpen ? (
        <button className="btn btn-sm btn-ghost" onClick={onOpen}>
          Open
        </button>
      ) : null}
    </li>
  );
}
