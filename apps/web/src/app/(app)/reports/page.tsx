'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { RangePicker } from '@/components/charts';
import { api, buildUrl } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDate } from '@/lib/format';
import { ErrorNote, Loading, Tabs, useToast } from '@/components/ui';

import styles from './reports.module.css';

type TabKey = 'projects' | 'tasks' | 'team' | 'email' | 'whatsapp' | 'campaigns';

const EXPORT_NAME: Record<TabKey, string> = {
  projects: 'project-progress',
  tasks: 'task-performance',
  team: 'team-performance',
  email: 'email',
  whatsapp: 'whatsapp',
  campaigns: 'campaigns',
};

export default function ReportsPage() {
  const { can } = useAuthStore();
  const { toast, failure } = useToast();
  const [tab, setTab] = useState<TabKey>('projects');
  const [range, setRange] = useState('30d');

  const endpoint: Record<TabKey, string> = {
    projects: '/reports/project-progress',
    tasks: '/reports/task-performance',
    team: '/reports/team-performance',
    email: '/reports/channel/EMAIL',
    whatsapp: '/reports/channel/WHATSAPP',
    campaigns: '/reports/campaigns',
  };

  const { data, isLoading, isError } = useQuery({
    queryKey: ['report', tab, range],
    queryFn: () => api<unknown>(endpoint[tab], { query: { range } }),
  });

  const download = async () => {
    try {
      const { accessToken } = useAuthStore.getState();
      const response = await fetch(buildUrl(`/reports/export/${EXPORT_NAME[tab]}`, { range }), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) throw new Error('Export request failed');
      const csv = await response.text();
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${EXPORT_NAME[tab]}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      failure('Export failed');
    }
  };

  return (
    <div className={styles.page}>
      {toast}

      <header className={styles.header}>
        <div>
          <h1>Reports</h1>
          <p>Delivery, throughput and workload.</p>
        </div>
        <div className={styles.controls}>
          <div className={styles.range} role="group" aria-label="Report date range">
            <RangePicker value={range} onChange={setRange} />
          </div>
          {can('reports.export') ? (
            <button className="btn btn-primary" onClick={download}>
              Export CSV
            </button>
          ) : null}
        </div>
      </header>

      <Tabs<TabKey>
        className={styles.tabs}
        active={tab}
        onChange={setTab}
        tabs={[
          { key: 'projects', label: 'Projects' },
          { key: 'tasks', label: 'Task performance' },
          { key: 'team', label: 'Team' },
          { key: 'email', label: 'Email' },
          { key: 'whatsapp', label: 'WhatsApp' },
          { key: 'campaigns', label: 'Campaigns' },
        ]}
      />

      {isLoading ? (
        <Loading rows={6} />
      ) : isError ? (
        <ErrorNote message="Could not load this report." />
      ) : tab === 'email' || tab === 'whatsapp' ? (
        <ChannelReport data={data as ChannelReportData} />
      ) : tab === 'tasks' ? (
        <TaskReport data={data as TaskReportData} />
      ) : (
        <Table rows={(data as Record<string, unknown>[]) ?? []} campaignLayout={tab === 'campaigns'} />
      )}
    </div>
  );
}

interface ChannelReportData {
  totals: Record<string, number>;
  rates: Record<string, number>;
  byTemplate: { template: string; sent: number; delivered: number; engaged: number; failed: number }[];
  failureReasons: { code: string; count: number }[];
}

function ChannelReport({ data }: { data?: ChannelReportData }) {
  if (!data) return null;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {Object.entries(data.totals).map(([key, value]) => (
          <div key={key} className="card px-3 py-2.5">
            <p className="label">{key}</p>
            <p className="figure mt-1 text-[20px] font-semibold">{value}</p>
            {data.rates[key] !== undefined ? (
              <p className="figure mt-0.5 text-[11px] text-ink-3">{data.rates[key]}%</p>
            ) : null}
          </div>
        ))}
      </div>

      <section>
        <h2 className="label mb-2">By template</h2>
        <Table rows={data.byTemplate} />
      </section>

      {data.failureReasons.length > 0 ? (
        <section>
          <h2 className="label mb-2">Why messages failed</h2>
          <Table rows={data.failureReasons} />
        </section>
      ) : null}
    </div>
  );
}

interface TaskReportData {
  completed: number;
  medianCycleHours: number;
  averageCycleHours: number;
  pointsCompleted: number;
  rows: Record<string, unknown>[];
}

function TaskReport({ data }: { data?: TaskReportData }) {
  if (!data) return null;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Completed', data.completed],
          ['Median cycle', `${data.medianCycleHours}h`],
          ['Average cycle', `${data.averageCycleHours}h`],
          ['Points', data.pointsCompleted],
        ].map(([label, value]) => (
          <div key={label as string} className="card px-3 py-2.5">
            <p className="label">{label as string}</p>
            <p className="figure mt-1 text-[20px] font-semibold">{value as string | number}</p>
          </div>
        ))}
      </div>
      <Table rows={data.rows} />
    </div>
  );
}

/** Renders whatever shape a report returns; the API decides the columns. */
function Table({ rows, campaignLayout = false }: { rows: Record<string, unknown>[]; campaignLayout?: boolean }) {
  if (!rows || rows.length === 0) {
    return <p className="card px-4 py-8 text-center text-[13px] text-ink-3">Nothing in this window</p>;
  }

  const columns = Object.keys(rows[0]);
  const primary = campaignLayout && columns.includes('name') ? 'name' : columns.includes('project') ? 'project' : columns[0];
  const rateColumns = campaignLayout ? ['deliveryRate', 'engagementRate'].filter((column) => columns.includes(column)) : [];
  const detailColumns = columns.filter((column) => column !== primary && !rateColumns.includes(column));
  const label = (column: string) => column.replace(/([A-Z])/g, ' $1');
  const format = (column: string, value: unknown): string => {
    if (value === null || value === undefined) return '—';
    if (typeof value === 'number' && ['completion', 'deliveryRate', 'engagementRate'].includes(column)) return `${value}%`;
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDate(value);
    return String(value);
  };

  return (
    <div className={styles.results}>
      {!campaignLayout ? (
        <div className={styles.tableFrame} tabIndex={0} role="region" aria-label="Report table">
          <table className="table">
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column} scope="col">{label(column)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  {columns.map((column) => (
                    <td
                      key={column}
                      className={typeof row[column] === 'number' ? 'figure' : undefined}
                    >
                      {format(column, row[column])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <ul className={campaignLayout ? styles.campaignEntries : styles.entries} aria-label="Report rows">
        {rows.map((row, index) => {
          return (
            <li key={index}>
              <h3>{format(primary, row[primary])}</h3>
              {rateColumns.length > 0 ? (
                <dl className={styles.campaignRates}>
                  {rateColumns.map((column) => {
                    const value = row[column];
                    return (
                      <div key={column}>
                        <dt>{label(column)}</dt>
                        <dd>{format(column, value)}</dd>
                        {typeof value === 'number' ? (
                          <div className={styles.rateTrack} aria-hidden="true">
                            <span style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </dl>
              ) : null}
              <dl className={campaignLayout ? styles.campaignDetails : undefined}>
                {detailColumns.map((column) => (
                  <div key={column}>
                    <dt>{label(column)}</dt>
                    <dd>{format(column, row[column])}</dd>
                  </div>
                ))}
              </dl>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
