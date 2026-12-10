'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { BarSeries, ProportionBar, RangePicker, StatTile } from '@/components/charts';
import { Avatar, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import type { Page, Project } from '@/lib/types';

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

  const { data: summary, isLoading } = useQuery({
    queryKey: ['dashboard', 'summary', range, projectId],
    queryFn: () => api<Summary>('/dashboard', { query }),
  });
  const { data: trends } = useQuery({
    queryKey: ['dashboard', 'trends', range, projectId],
    queryFn: () => api<Trends>('/dashboard/trends', { query }),
  });
  const { data: breakdown } = useQuery({
    queryKey: ['dashboard', 'breakdown', range, projectId],
    queryFn: () => api<Breakdown>('/dashboard/breakdown', { query }),
  });
  const { data: projects } = useQuery({
    queryKey: ['projects', 'options'],
    queryFn: () => api<Page<Project>>('/projects', { query: { limit: 100 } }),
  });

  return (
    <div className="flex flex-col gap-5">
      <header className="orbit-page-header flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold md:text-[28px]">
            {greeting()}, {user?.name.split(' ')[0]}
          </h1>
          <p className="mt-0.5 text-[13px] text-ink-3">
            {summary?.range.label ?? '—'} across{' '}
            {projectId ? projects?.items.find((p) => p.id === projectId)?.name : 'every project'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="select w-auto"
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
          >
            <option value="">All projects</option>
            {(projects?.items ?? []).map((project) => (
              <option key={project.id} value={project.id}>
                {project.key}
              </option>
            ))}
          </select>
          <RangePicker value={range} onChange={setRange} />
        </div>
      </header>

      {isLoading || !summary ? (
        <Loading rows={3} />
      ) : summary.work.projects === 0 ? (
        <GetStarted />
      ) : (
        <>
          <section className="orbit-metrics grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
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

          <section className="grid gap-4 lg:grid-cols-3">
            <div className="card p-5 md:p-6 lg:col-span-2">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-[14px] font-semibold">Throughput</h2>
                <span className="label">{summary.range.label}</span>
              </div>
              {trends && trends.buckets.length > 0 ? (
                <BarSeries
                  data={trends.buckets}
                  height={140}
                  series={[
                    { key: 'created', label: 'Created', color: 'var(--line-strong)' },
                    { key: 'completed', label: 'Completed', color: 'var(--green)' },
                    { key: 'email', label: 'Email', color: 'var(--accent)' },
                    { key: 'whatsapp', label: 'WhatsApp', color: 'var(--violet)' },
                  ]}
                />
              ) : (
                <p className="py-8 text-center text-[13px] text-ink-3">No activity in this window</p>
              )}
            </div>

            <div className="card bg-surface-2 p-5 md:p-6">
              <h2 className="mb-3 text-[14px] font-semibold">Work by status</h2>
              {breakdown ? (
                <ProportionBar
                  segments={breakdown.byStatus.map((row) => ({
                    label: row.label,
                    value: row.count,
                    color: row.extra?.color ?? 'var(--ink-3)',
                  }))}
                />
              ) : null}
            </div>
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="card p-5 md:p-6">
              <h2 className="mb-3 text-[14px] font-semibold">Open work per person</h2>
              {breakdown && breakdown.byAssignee.length > 0 ? (
                <div className="flex flex-col gap-2">
                  {breakdown.byAssignee.map((row) => {
                    const max = Math.max(...breakdown.byAssignee.map((r) => r.count));
                    return (
                      <div key={row.key} className="flex items-center gap-2.5">
                        <Avatar name={row.label} hue={row.extra?.avatarHue ?? 0} size={22} />
                        <span className="w-28 truncate text-[13px]">{row.label}</span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full" style={{ background: 'var(--surface-3)' }}>
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${(row.count / max) * 100}%`, background: 'var(--accent)' }}
                          />
                        </div>
                        <span className="figure w-6 text-right text-[12px]">{row.count}</span>
                      </div>
                    );
                  })}
                  {breakdown.unassigned > 0 ? (
                    <p className="mt-1 text-[12px]" style={{ color: 'var(--amber)' }}>
                      {breakdown.unassigned} open task{breakdown.unassigned === 1 ? '' : 's'} with nobody on it
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="text-[13px] text-ink-3">Nothing assigned</p>
              )}
            </div>

            <div className="card bg-surface-2 p-5 md:p-6">
              <h2 className="mb-3 text-[14px] font-semibold">Work by project</h2>
              {breakdown && breakdown.byProject.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  {breakdown.byProject.map((row) => (
                    <Link
                      key={row.key}
                      href={row.extra?.id ? `/projects/${row.extra.id}` : '/projects'}
                      className="flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-surface-2"
                    >
                      <span className="flex items-center gap-2 text-[13px]">
                        <span className="issue-key">{row.key}</span>
                        <span className="truncate">{row.label}</span>
                      </span>
                      <span className="figure text-[12px] text-ink-2">{row.count}</span>
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          </section>

          {/*
            Messaging sits below the work, and only appears once a team has
            actually sent something. A delivery dashboard that opens with email
            statistics is telling you about the wrong job.
          */}
          {summary.email.sent + summary.whatsapp.sent > 0 ? (
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="label">Client messaging</h2>
                <Link className="link text-[12px]" href="/settings">
                  Contacts, templates and history →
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
    <div className="card p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[14px] font-semibold">{title}</h2>
        <Link className="link text-[12px]" href={`/communications?channel=${kind.toUpperCase()}`}>
          View all →
        </Link>
      </div>

      <div className="grid grid-cols-4 gap-3">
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
