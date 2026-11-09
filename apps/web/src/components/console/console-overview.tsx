'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { consoleApi } from '@/lib/console-api';
import { relative } from '@/lib/format';
import { EmptyState, Loading } from '@/components/ui';

interface TenantSummary {
  id: string;
  name: string;
  isActive: boolean;
  counts: { users: number; projects: number; contacts: number; communications: number };
  connections: { id: string; name: string; status: string; isDegraded: boolean }[];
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
}: {
  tenants: TenantSummary[];
  onOpen: (id: string) => void;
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

  const { data: audit, isLoading: auditLoading } = useQuery({
    queryKey: ['console', 'audit'],
    queryFn: () => consoleApi<AuditRow[]>('/audit'),
  });

  return (
    <div className="flex flex-col gap-4">
      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile value={tenants.length} label="Workspaces" />
        <Tile value={totals.orgs} label="Client orgs" />
        <Tile value={totals.projects} label="Projects" />
        <Tile value={totals.users} label="People" />
        <Tile value={totals.contacts} label="Contacts" />
        <Tile value={totals.messages} label="Messages" />
      </section>

      <section className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold">Needs attention</h2>
            <p className="mt-0.5 text-[12px] text-ink-3">
              Suspended workspaces, projects routed at an org that is not configured, and
              connections that failed their last test.
            </p>
          </div>
          <button
            className="btn btn-sm"
            disabled={sweep.isPending}
            onClick={() => sweep.mutate()}
          >
            {sweep.isPending ? 'Testing every org…' : 'Run health sweep'}
          </button>
        </div>

        {suspended.length === 0 && needsAttention.length === 0 && degraded.length === 0 ? (
          <p className="mt-3 text-[13px] text-ink-3">
            Nothing is asking for you right now.
          </p>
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

      <section className="card p-4">
        <h2 className="text-[14px] font-semibold">Across every workspace</h2>
        <p className="mt-0.5 text-[12px] text-ink-3">
          The most recent changes anywhere, including the ones operators made themselves.
        </p>

        {auditLoading ? (
          <div className="mt-3">
            <Loading rows={4} />
          </div>
        ) : (audit ?? []).length === 0 ? (
          <p className="mt-3 text-[13px] text-ink-3">Nothing has happened yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Workspace</th>
                  <th>Action</th>
                  <th>Who</th>
                </tr>
              </thead>
              <tbody>
                {(audit ?? []).slice(0, 25).map((row) => (
                  <tr key={row.id}>
                    <td className="figure whitespace-nowrap text-[12px] text-ink-3">
                      {relative(row.createdAt)}
                    </td>
                    <td>{row.organization?.name ?? '—'}</td>
                    <td className="figure text-[12px]">{row.action}</td>
                    <td className="text-[12px] text-ink-3">
                      {/* actorLabel is set for operators, whose id cannot go in
                          actorId because it is a foreign key to users. */}
                      {row.actorLabel ?? row.actor?.name ?? 'system'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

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
    <div className="card px-3.5 py-3">
      <p className="figure text-[24px] font-semibold leading-none">{value}</p>
      <p className="label mt-2">{label}</p>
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
