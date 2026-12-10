'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StatTile } from '@/components/charts';
import { QuickCreate } from '@/components/quick-create';
import { TaskTable } from '@/components/task-table';
import { EmptyState, Loading, useToast } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import type { Label, Page, Project, Task, TeamMemberSummary, WorkflowStatus } from '@/lib/types';

const DEFAULT_FILTERS = {
  projectId: '',
  statusId: '',
  assigneeId: '',
  type: '',
  priority: '',
  labelId: '',
  search: '',
  overdue: false,
};

export default function TasksPage() {
  const { can } = useAuthStore();
  const { toast } = useToast();

  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);

  const set = (key: keyof typeof filters, value: string | boolean) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  };

  const { data, isLoading } = useQuery({
    queryKey: ['tasks', 'list', filters, page],
    queryFn: () =>
      api<Page<Task>>('/tasks', {
        query: {
          ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== '' && value !== false)),
          sort: 'updatedAt',
          page,
          limit: 50,
        },
      }),
  });

  const { data: projects } = useQuery({
    queryKey: ['projects', 'options'],
    queryFn: () => api<Page<Project>>('/projects', { query: { limit: 100 } }),
  });
  const { data: totals } = useQuery({
    queryKey: ['tasks', 'overview', filters.projectId],
    enabled: Boolean(projects?.items.length),
    queryFn: async () => {
      const query = { projectId: filters.projectId, limit: 1 };
      const [toDo, inProgress, completed, overdue] = await Promise.all([
        api<Page<Task>>('/tasks', { query: { ...query, statusCategory: 'TODO' } }),
        api<Page<Task>>('/tasks', { query: { ...query, statusCategory: 'IN_PROGRESS' } }),
        api<Page<Task>>('/tasks', { query: { ...query, statusCategory: 'DONE' } }),
        api<Page<Task>>('/tasks', { query: { ...query, overdue: true } }),
      ]);
      return { open: toDo.total + inProgress.total, completed: completed.total, overdue: overdue.total };
    },
  });
  const { data: statuses } = useQuery({
    queryKey: ['statuses', filters.projectId],
    queryFn: () => api<WorkflowStatus[]>('/workflow/statuses', { query: { projectId: filters.projectId } }),
  });
  const { data: people } = useQuery({
    queryKey: ['team', 'options'],
    queryFn: () => api<TeamMemberSummary[]>('/team'),
  });
  const { data: labels } = useQuery({
    queryKey: ['labels'],
    queryFn: () => api<Label[]>('/workflow/labels'),
  });

  return (
    <div className="flex flex-col gap-4">
      {toast}

      <header className="orbit-page-header flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold md:text-[28px]">Tasks</h1>
          <p className="mt-0.5 text-[13px] text-ink-3">
            {(projects?.items ?? []).length === 0
              ? 'Issues live in a project — create one to start'
              : data
                ? `${data.total} issue${data.total === 1 ? '' : 's'} match these filters`
                : '—'}
          </p>
        </div>
        {can('tasks.manage') ? (
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            + Create task
          </button>
        ) : null}
      </header>

      {totals ? (
        <section aria-label="Task totals" className="grid gap-3 sm:grid-cols-3">
          <StatTile label="Open issues" value={totals.open} />
          <StatTile label="Completed" value={totals.completed} tone="good" />
          <StatTile label="Overdue" value={totals.overdue} tone={totals.overdue ? 'bad' : 'default'} />
        </section>
      ) : null}

      <div className="card orbit-filter-bar flex flex-wrap items-center gap-2 p-3">
        <input
          className="input max-w-[240px]"
          placeholder="Search key, title or description"
          value={filters.search}
          onChange={(event) => set('search', event.target.value)}
        />
        <select className="select w-auto" value={filters.projectId} onChange={(event) => set('projectId', event.target.value)}>
          <option value="">All projects</option>
          {(projects?.items ?? []).map((project) => (
            <option key={project.id} value={project.id}>
              {project.key}
            </option>
          ))}
        </select>
        <select className="select w-auto" value={filters.statusId} onChange={(event) => set('statusId', event.target.value)}>
          <option value="">Any status</option>
          {(statuses ?? []).map((status) => (
            <option key={status.id} value={status.id}>
              {status.name}
            </option>
          ))}
        </select>
        <select className="select w-auto" value={filters.assigneeId} onChange={(event) => set('assigneeId', event.target.value)}>
          <option value="">Anyone</option>
          {(people ?? []).map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </select>
        <select className="select w-auto" value={filters.type} onChange={(event) => set('type', event.target.value)}>
          <option value="">Any type</option>
          {['EPIC', 'STORY', 'TASK', 'BUG', 'SUBTASK', 'CAMPAIGN', 'COMMUNICATION'].map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <select className="select w-auto" value={filters.priority} onChange={(event) => set('priority', event.target.value)}>
          <option value="">Any priority</option>
          {['HIGHEST', 'HIGH', 'MEDIUM', 'LOW', 'LOWEST'].map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <select className="select w-auto" value={filters.labelId} onChange={(event) => set('labelId', event.target.value)}>
          <option value="">Any label</option>
          {(labels ?? []).map((label) => (
            <option key={label.id} value={label.id}>
              {label.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-[13px]">
          <input type="checkbox" checked={filters.overdue} onChange={(event) => set('overdue', event.target.checked)} />
          Overdue only
        </label>
        {Object.values(filters).some(Boolean) ? (
          <button
            className="btn btn-ghost ml-auto"
            onClick={() => {
              setFilters(DEFAULT_FILTERS);
              setPage(1);
            }}
          >
            Reset filters
          </button>
        ) : null}
      </div>

      {isLoading ? (
        <Loading rows={8} />
      ) : (projects?.items ?? []).length === 0 ? (
        /*
         * "No issues match these filters" is the wrong thing to say when there
         * are no projects to hold an issue in the first place — it sends people
         * to check their filters for a problem that is not there.
         */
        <EmptyState
          title="No projects yet"
          hint="Issues live in a project, which also gives them their key — FNP-101 and so on."
          action={
            <Link href="/projects" className="btn btn-primary">
              Go to projects
            </Link>
          }
        />
      ) : (
        <TaskTable
          tasks={data?.items ?? []}
          emptyTitle="No matching tasks"
          emptyHint="Try clearing a filter or searching another issue key."
        />
      )}

      {data && data.pages > 1 ? (
        <div className="flex items-center justify-center gap-2">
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

      {creating ? <QuickCreate onClose={() => setCreating(false)} /> : null}
    </div>
  );
}
