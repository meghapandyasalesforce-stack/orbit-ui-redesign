'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { formatDateTime, relative } from '@/lib/format';
import type { Page } from '@/lib/types';
import { EmptyState, ErrorNote, Loading, Tabs, useToast } from '@/components/ui';

import styles from './admin.module.css';

type TabKey = 'integrations' | 'data-extensions' | 'audit';

interface Check {
  name: string;
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  detail: string;
  durationMs?: number;
}

interface TestResult {
  ok: boolean;
  mock: boolean;
  checks: Check[];
}

interface Integrations {
  sfmc: { environment: Record<string, string | boolean>; lastTestedAt?: string; lastTestResult?: TestResult };
  whatsapp: { environment: Record<string, string | boolean>; lastTestedAt?: string; lastTestResult?: TestResult };
  dataExtensions: { key: string; role: string; description: string; fields: number }[];
}

interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  createdAt: string;
  actor: { id: string; name: string; email: string } | null;
  newValue: unknown;
}

export default function AdminPage() {
  const queryClient = useQueryClient();
  const { toast, success, failure } = useToast();
  const [tab, setTab] = useState<TabKey>('integrations');
  const [results, setResults] = useState<Record<string, TestResult>>({});

  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin', 'integrations'],
    queryFn: () => api<Integrations>('/admin/integrations'),
  });

  const testSfmc = useMutation({
    mutationFn: () => api<TestResult>('/admin/integrations/sfmc/test', { method: 'POST' }),
    onSuccess: (result) => {
      setResults((current) => ({ ...current, sfmc: result }));
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (error) => failure(error instanceof ApiError ? error.message : 'The test could not run'),
  });

  const testWhatsApp = useMutation({
    mutationFn: () => api<TestResult>('/admin/integrations/whatsapp/test', { method: 'POST' }),
    onSuccess: (result) => setResults((current) => ({ ...current, whatsapp: result })),
    onError: (error) => failure(error instanceof ApiError ? error.message : 'The test could not run'),
  });

  const provision = useMutation({
    mutationFn: () => api<{ created: string[]; existing: string[] }>('/admin/integrations/sfmc/provision', { method: 'POST' }),
    onSuccess: (result) =>
      success(`${result.created.length} Data Extensions created, ${result.existing.length} already there`),
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Provisioning failed'),
  });

  const resync = useMutation({
    mutationFn: () => api<{ synced: number }>('/admin/integrations/sfmc/resync-contacts', { method: 'POST' }),
    onSuccess: (result) => success(`${result.synced} contacts re-sent to Marketing Cloud`),
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Resync failed'),
  });

  if (isLoading) return <Loading rows={6} />;
  if (isError || !data) return <ErrorNote message="Could not load workspace integrations." />;

  return (
    <div className={styles.page}>
      {toast}

      <header className={styles.header}>
        <h1>Admin</h1>
        <p className="mt-0.5 text-[13px] text-ink-3">
          This workspace&apos;s own integrations and audit trail. Where each project stores its data
          is set by Paarsiv in the operator console.
        </p>
      </header>

      <Tabs<TabKey>
        active={tab}
        onChange={setTab}
        tabs={[
          { key: 'integrations', label: 'Integrations' },
          { key: 'data-extensions', label: 'Data Extensions', count: data.dataExtensions.length },
          { key: 'audit', label: 'Audit log' },
        ]}
      />

      {tab === 'integrations' ? (
        <div className={styles.integrations}>
          <IntegrationCard
            title="Salesforce Marketing Cloud"
            environment={data.sfmc.environment}
            result={results.sfmc ?? data.sfmc.lastTestResult}
            lastTestedAt={data.sfmc.lastTestedAt}
            testing={testSfmc.isPending}
            onTest={() => testSfmc.mutate()}
            extra={
              <div className={styles.integrationActions}>
                <button className="btn btn-sm" disabled={provision.isPending} onClick={() => provision.mutate()}>
                  {provision.isPending ? 'Creating…' : 'Provision Data Extensions'}
                </button>
                <button className="btn btn-sm" disabled={resync.isPending} onClick={() => resync.mutate()}>
                  {resync.isPending ? 'Syncing…' : 'Resync contacts'}
                </button>
              </div>
            }
          />
          <IntegrationCard
            title="WhatsApp — Meta Cloud API"
            environment={data.whatsapp.environment}
            result={results.whatsapp ?? data.whatsapp.lastTestResult}
            lastTestedAt={data.whatsapp.lastTestedAt}
            testing={testWhatsApp.isPending}
            onTest={() => testWhatsApp.mutate()}
          />
        </div>
      ) : null}

      {tab === 'data-extensions' ? (
        <>
          <p className="text-[13px] leading-relaxed text-ink-2">
            <strong>Source</strong> extensions are where the data belongs — contacts, sends,
            tracking. <strong>Mirror</strong> extensions are copies of application records, kept so a
            journey can filter on them without calling Orbit. Postgres stays the system of record for
            the mirrored ones.
          </p>
          {data.dataExtensions.length === 0 ? <EmptyState title="No data extensions" /> : (
            <ul className={styles.records} aria-label="Data extensions">
              {data.dataExtensions.map((extension) => (
                <li className={styles.extension} key={extension.key}>
                  <strong>{extension.key}</strong>
                  <span className={styles.recordTag}>{extension.role}</span>
                  <span>{extension.fields} fields</span>
                  <p>{extension.description}</p>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}

      {tab === 'audit' ? <AuditLog /> : null}
    </div>
  );
}

function IntegrationCard({
  title,
  environment,
  result,
  lastTestedAt,
  testing,
  onTest,
  extra,
}: {
  title: string;
  environment: Record<string, string | boolean>;
  result?: TestResult;
  lastTestedAt?: string;
  testing: boolean;
  onTest: () => void;
  extra?: React.ReactNode;
}) {
  return (
    <section className={styles.integration}>
      <header className={styles.integrationHeading}>
        <h2>{title}</h2>
        <span className={styles.recordTag}>{environment.mock ? 'Mock mode' : 'Live'}</span>
      </header>

      <div className={styles.integrationBody}>
        <div className={styles.integrationActions}>
          <button className="btn btn-primary btn-sm" disabled={testing} onClick={onTest}>
            {testing ? 'Testing…' : 'Test connection'}
          </button>
          {extra}
        </div>
        <details className={styles.configurationDisclosure} open>
          <summary>Configuration
            <span>{Object.values(environment).filter((value) => value === 'not set').length} unset</span>
          </summary>
          <dl className={styles.configuration}>
            {Object.entries(environment)
              .filter(([key]) => key !== 'mock')
              .map(([key, value]) => (
                <div key={key}>
                  <dt className="label">{key.replace(/([A-Z])/g, ' $1')}</dt>
                  <dd
                    className="font-mono"
                    style={{
                      color:
                        value === 'not set' ? 'var(--red)' : value === 'configured' ? 'var(--green)' : 'var(--ink-2)',
                    }}
                  >
                    {String(value)}
                  </dd>
                </div>
              ))}
          </dl>
        </details>

        {result ? (
          <div className="mt-3 flex flex-col gap-1.5">
            {result.checks.map((check) => (
              <div key={check.name} className="flex items-start gap-2 text-[12px]">
                <span
                  className="badge shrink-0"
                  style={
                    check.status === 'PASS'
                      ? { background: 'var(--green-soft)', color: 'var(--green)' }
                      : check.status === 'FAIL'
                        ? { background: 'var(--red-soft)', color: 'var(--red)' }
                        : { background: 'var(--surface-3)', color: 'var(--ink-3)' }
                  }
                >
                  {check.status}
                </span>
                <span>
                  <span className="font-medium">{check.name}</span>
                  <span className="block text-ink-2">{check.detail}</span>
                </span>
              </div>
            ))}
            {lastTestedAt ? (
              <p className="mt-1 text-[11px] text-ink-3">Last tested {relative(lastTestedAt)}</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function AuditLog() {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');

  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin', 'audit', page, action],
    queryFn: () =>
      api<Page<AuditEntry>>('/admin/audit', { query: { page, limit: 50, action: action || undefined } }),
  });

  return (
    <div className="flex flex-col gap-3">
      <div className={styles.auditToolbar}>
        <h2>Audit activity</h2>
        <div>
          <input
            className={`input ${styles.auditFilter}`}
            aria-label="Filter audit log by action"
            placeholder="Filter by action, e.g. comms.send"
            value={action}
            onChange={(event) => {
              setAction(event.target.value);
              setPage(1);
            }}
          />
          {action ? <button type="button" className="btn btn-sm" onClick={() => { setAction(''); setPage(1); }}>Clear</button> : null}
        </div>
      </div>

      {isLoading ? <Loading rows={5} /> : isError ? <ErrorNote message="Could not load the audit log." /> : !data?.items.length ? (
        <EmptyState title={action ? 'No matching audit events' : 'No audit events yet'}
          hint={action ? 'Try a different action or clear the filter.' : 'Workspace activity will appear here.'} />
      ) : (
        <ul className={styles.records} aria-label="Audit events">
          {data.items.map((entry) => (
            <li key={entry.id} className={styles.auditEntry}>
              <span className={styles.recordTag}>{entry.action}</span>
              <span>{entry.actor?.name ?? 'System'}</span>
              <time dateTime={entry.createdAt} title={formatDateTime(entry.createdAt)}>{relative(entry.createdAt)}</time>
              <p>
                {entry.entityType} {entry.entityId.slice(0, 12)}
                {entry.newValue ? ` · ${JSON.stringify(entry.newValue).slice(0, 90)}` : ''}
              </p>
            </li>
          ))}
        </ul>
      )}

      {data && data.pages > 1 ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button className="btn btn-sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
            ← Previous
          </button>
          <span className="figure text-[12px] text-ink-3">
            Page {data.page} of {data.pages}
          </span>
          <button className="btn btn-sm" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>
            Next →
          </button>
        </div>
      ) : null}
    </div>
  );
}
