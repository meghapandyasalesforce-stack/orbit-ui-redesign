'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { BarSeries, ProportionBar, RangePicker, StatTile } from '@/components/charts';
import { Avatar, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import type { Page, Project } from '@/lib/types';
import styles from './dashboard.module.css';

interface Summary {
  range: { from: string; to: string; label: string };
  work: {
    projects: number;
    activeProjects: number;
    openTasks: number;
    completedTasks: number;
    overdueTasks: number;
    dueToday: number;
    assignedToMe: number;
    activeSprints: number;
  };
  email: ChannelStats;
  whatsapp: ChannelStats;
}

interface ChannelStats {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  read: number;
  failed: number;
  queued: number;
  scheduled: number;
  deliveryRate: number;
  openRate: number;
  clickRate: number;
  readRate: number;
  failureRate: number;
}

interface Trends {
  buckets: { date: string; completed: number; created: number; email: number; whatsapp: number; failed: number }[];
}

interface Breakdown {
  byStatus: { key: string; label: string; count: number; extra?: { color?: string } }[];
  byProject: { key: string; label: string; count: number; extra?: { id?: string } }[];
  byAssignee: { key: string; label: string; count: number; extra?: { avatarHue?: number } }[];
  unassigned: number;
}

export default function DashboardPage() {
  const { user } = useAuthStore();
  const [range, setRange] = useState('30d');
  const [projectId, setProjectId] = useState('');

  const query = { range, projectId: projectId || undefined };

  const { data: summary, isLoading, isError, refetch } = useQuery({
    queryKey: ['dashboard', 'summary', range, projectId],
    queryFn: () => api<Summary>('/dashboard', { query }),
  });
  const { data: trends, isPending: trendsPending, isError: trendsError } = useQuery({
    queryKey: ['dashboard', 'trends', range, projectId],
    queryFn: () => api<Trends>('/dashboard/trends', { query }),
  });
  const { data: breakdown, isPending: breakdownPending } = useQuery({
    queryKey: ['dashboard', 'breakdown', range, projectId],
    queryFn: () => api<Breakdown>('/dashboard/breakdown', { query }),
  });
  const { data: projects } = useQuery({
    queryKey: ['projects', 'options'],
    queryFn: () => api<Page<Project>>('/projects', { query: { limit: 100 } }),
  });

  const projectName = projects?.items.find((project) => project.id === projectId)?.name;
  const firstName = user?.name.split(' ')[0];
  const assigneeMax = Math.max(1, ...(breakdown?.byAssignee.map((row) => row.count) ?? []));
  const projectMax = Math.max(1, ...(breakdown?.byProject.map((row) => row.count) ?? []));
  const hasActivity = trends?.buckets.some(({ created, completed, email, whatsapp }) =>
    created || completed || email || whatsapp,
  );
  const breakdownMessage = breakdownPending ? 'Loading work…' : 'Could not load work breakdown.';

  return (
    <div className={styles.dashboard}>
      <header className={styles.hero}>
        <div className="min-w-0">
          <h1 className={styles.title}>
            {greeting()}{firstName ? `, ${firstName}` : ''}
          </h1>
          <p className={styles.scope}>
            {summary?.range.label && `${summary.range.label} · `}
            {projectName ?? 'All projects'}
          </p>
        </div>
        <div className={styles.filters}>
          <select
            aria-label="Project"
            className="select"
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
          >
            <option value="">All projects</option>
            {(projects?.items ?? []).map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
          <RangePicker value={range} onChange={setRange} />
        </div>
      </header>

      {isLoading ? (
        <Loading rows={3} />
      ) : isError || !summary ? (
        <div className={styles.panel} role="alert">
          <p>Could not load the dashboard.</p>
          <button type="button" className="btn mt-3" onClick={() => void refetch()}>Try again</button>
        </div>
      ) : summary.work.projects === 0 ? (
        <GetStarted />
      ) : (
        <>
          <section aria-label="Work overview" className={styles.metrics}>
            <StatTile label="Open tasks" value={summary.work.openTasks} />
            <StatTile
              label="Overdue"
              value={summary.work.overdueTasks}
              tone={summary.work.overdueTasks > 0 ? 'bad' : 'good'}
            />
            <StatTile label="Due today" value={summary.work.dueToday} tone={summary.work.dueToday > 0 ? 'warn' : 'default'} />
            <StatTile label="Assigned to me" value={summary.work.assignedToMe} />
            <StatTile label="Completed" value={summary.work.completedTasks} tone="good" hint={summary.range.label} />
            <StatTile label="Active sprints" value={summary.work.activeSprints} />
            <StatTile label="Projects" value={summary.work.activeProjects} hint={`${summary.work.projects} total`} />
          </section>

          <section className={styles.insights}>
            <div className={styles.panel}>
              <div className={styles.panelHeader}>
                <h2>Throughput</h2>
                <span className={styles.rangeLabel}>{summary.range.label}</span>
              </div>
              {trends && hasActivity ? (
                <BarSeries
                  data={trends.buckets}
                  height={156}
                  formatDateLabel={formatChartDate}
                  series={[
                    { key: 'created', label: 'Created', color: 'var(--line-strong)' },
                    { key: 'completed', label: 'Completed', color: 'var(--green)' },
                    { key: 'email', label: 'Email', color: 'var(--accent)' },
                    { key: 'whatsapp', label: 'WhatsApp', color: 'var(--violet)' },
                  ]}
                />
              ) : (
                <p className="py-8 text-center text-[13px] text-ink-3">
                  {trendsPending ? 'Loading activity…' : trendsError ? 'Could not load activity.' : 'No activity in this window'}
                </p>
              )}
            </div>

            <div className={styles.panel}>
              <h2 className={styles.panelTitle}>Work by status</h2>
              {breakdown ? (
                <ProportionBar
                  segments={breakdown.byStatus.map((row) => ({
                    label: row.label,
                    value: row.count,
                    color: row.extra?.color ?? 'var(--ink-3)',
                  }))}
                />
              ) : (
                <p className="text-sm text-ink-3">{breakdownMessage}</p>
              )}
            </div>
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <div className={styles.panel}>
              <h2 className={styles.panelTitle}>Open work per person</h2>
              {breakdown?.byAssignee.length ? (
                <ul className={styles.workList}>
                  {breakdown.byAssignee.map((row) => (
                    <li key={row.key} className={styles.person}>
                      <Avatar name={row.label} hue={row.extra?.avatarHue ?? 0} size={26} />
                      <span className="min-w-0 break-words">{row.label}</span>
                      <WorkBar value={row.count} max={assigneeMax} />
                      <span className="figure text-right">{row.count}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-3">{breakdown ? 'Nothing assigned' : breakdownMessage}</p>
              )}
              {breakdown && breakdown.unassigned > 0 ? (
                <p className={styles.unassigned}>
                  {breakdown.unassigned} unassigned open {breakdown.unassigned === 1 ? 'task' : 'tasks'}
                </p>
              ) : null}
            </div>

            <div className={styles.panel}>
              <h2 className={styles.panelTitle}>Work by project</h2>
              {breakdown?.byProject.length ? (
                <ul className={styles.workList}>
                  {breakdown.byProject.map((row) => (
                    <li key={row.key}>
                      <Link
                        href={row.extra?.id ? `/projects/${row.extra.id}` : '/projects'}
                        className={styles.project}
                      >
                        <span className={styles.projectKey}>{row.key}</span>
                        <span className="min-w-0 break-words">{row.label}</span>
                        <span className="figure text-right">{row.count}</span>
                        <WorkBar value={row.count} max={projectMax} />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-3">{breakdown ? 'No project activity' : breakdownMessage}</p>
              )}
            </div>
          </section>

          {/*
            Messaging sits below the work, and only appears once a team has
            actually sent something. A delivery dashboard that opens with email
            statistics is telling you about the wrong job.
          */}
          {summary.email.sent + summary.whatsapp.sent > 0 ? (
            <section>
              <div className={styles.panelHeader}>
                <h2>Client messaging</h2>
                <Link className="link text-sm" href="/communications">
                  Message history →
                </Link>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <ChannelCard title="Email" stats={summary.email} kind="email" />
                <ChannelCard title="WhatsApp" stats={summary.whatsapp} kind="whatsapp" />
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

const chartDate = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

function formatChartDate(value: string): string {
  return chartDate.format(new Date(value));
}

function WorkBar({ value, max }: { value: number; max: number }) {
  return (
    <span className={styles.workBar} aria-hidden="true">
      <span style={{ width: `${(value / max) * 100}%` }} />
    </span>
  );
}

function ChannelCard({
  title,
  stats,
  kind,
}: {
  title: string;
  stats: ChannelStats;
  kind: 'email' | 'whatsapp';
}) {
  const engagementLabel = kind === 'email' ? 'Opened' : 'Read';
  const engagementValue = kind === 'email' ? stats.opened : stats.read;
  const engagementRate = kind === 'email' ? stats.openRate : stats.readRate;

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <h3>{title}</h3>
        <Link className="link text-[12px]" href={`/communications?channel=${kind.toUpperCase()}`}>
          View all →
        </Link>
      </div>

      <div className={styles.channelMetrics}>
        <Metric label="Sent" value={stats.sent} />
        <Metric label="Delivered" value={stats.delivered} sub={`${stats.deliveryRate}%`} tone="good" />
        <Metric label={engagementLabel} value={engagementValue} sub={`${engagementRate}%`} />
        <Metric label="Failed" value={stats.failed} sub={`${stats.failureRate}%`} tone={stats.failed ? 'bad' : undefined} />
      </div>

      {stats.scheduled + stats.queued > 0 ? (
        <p className="mt-3 text-[12px] text-ink-3">
          {stats.scheduled} scheduled · {stats.queued} in flight
        </p>
      ) : null}
    </div>
  );
}

function Metric({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: number;
  sub?: string;
  tone?: 'good' | 'bad';
}) {
  const color = tone === 'bad' ? 'var(--red)' : tone === 'good' ? 'var(--green)' : 'var(--ink)';
  return (
    <div>
      <p className="label">{label}</p>
      <p className="figure mt-1 text-[19px] font-semibold leading-none" style={{ color }}>
        {value}
      </p>
      {sub ? <p className="figure mt-1 text-[11px] text-ink-3">{sub}</p> : null}
    </div>
  );
}

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/**
 * What a brand-new workspace sees instead of eight zeroes and two empty charts.
 *
 * Every number on this dashboard is derived from work that does not exist yet,
 * so the default view tells a new admin nothing — it reads as a broken product
 * rather than an empty one. These are the three things that actually have to
 * happen, in the order they have to happen in.
 */
function GetStarted() {
  const steps = [
    {
      title: 'Create a project',
      body: 'It owns the board, the backlog and the issue keys your team will quote in emails — FNP-101 and so on.',
      href: '/projects',
      cta: 'Go to projects',
    },
    {
      title: 'Invite the people doing the work',
      body: 'Roles decide what each person can do, including who is allowed to message a customer at all.',
      href: '/team',
      cta: 'Go to team',
    },
    {
      title: 'Add the contacts you talk to',
      body: 'Consent is tracked per channel and checked on every send, so it is worth importing them properly.',
      href: '/settings',
      cta: 'Go to settings',
    },
  ];

  return (
    <section className="card p-6">
      <h2 className="text-[15px] font-semibold">Let’s get this workspace going</h2>
      <p className="mt-1 max-w-[62ch] text-[13px] text-ink-3">
        Nothing has been created yet, so there is nothing to report on. Three things, in this
        order, and the rest of the product starts working.
      </p>

      <ol className="mt-5 flex flex-col gap-4">
        {steps.map((step, index) => (
          <li key={step.href} className="flex gap-3">
            <span
              className="figure mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold"
              style={{ background: 'var(--surface-2)' }}
            >
              {index + 1}
            </span>
            <div>
              <p className="text-[13px] font-medium">{step.title}</p>
              <p className="mt-0.5 max-w-[60ch] text-[12px] text-ink-3">{step.body}</p>
              <Link href={step.href} className="btn btn-sm mt-2 inline-flex">
                {step.cta}
              </Link>
            </div>
          </li>
        ))}
      </ol>

      <p className="mt-5 text-[12px] text-ink-3">
        Email and WhatsApp stay in mock mode until Paarsiv connects this workspace to a Salesforce
        org, so nothing here can reach a real customer by accident. The longer setup checklist —
        workflow, templates, both channels — is in{' '}
        <Link href="/settings" className="underline">
          Settings
        </Link>
        .
      </p>
    </section>
  );
}
