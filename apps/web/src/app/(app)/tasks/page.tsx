'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { QuickCreate } from '@/components/quick-create';
import { TaskTable } from '@/components/task-table';
import { EmptyState, Loading, useToast } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import type { Label, Page, Project, Task, TeamMemberSummary, WorkflowStatus } from '@/lib/types';
import styles from './tasks.module.css';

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

function statusLabel(name: string) {
  return name === name.toUpperCase() ? name.toLowerCase().replace(/^./, (letter) => letter.toUpperCase()) : name;
}

export default function TasksPage() {
  const { can } = useAuthStore();
  const { toast } = useToast();

  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const moreFiltersId = useId();
  const extraFilterCount = Object.entries(filters)
    .filter(([key, value]) => key !== 'search' && key !== 'statusId' && Boolean(value)).length;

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
      return { toDo: toDo.total, inProgress: inProgress.total, completed: completed.total, overdue: overdue.total };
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
    <div className={styles.page}>
      {toast}

      <header className={styles.hero}>
        <div className={styles.heroTop}>
          <div>
            <p className={styles.eyebrow}>Issue tracker</p>
            <h1>Tasks</h1>
            <p className={styles.caption}>
              {projects && projects.items.length === 0
                ? 'Create a project to start adding issues'
                : data
                  ? `${data.total} issue${data.total === 1 ? ' matches' : 's match'} these filters`
                  : 'Browse and filter project issues'}
            </p>
          </div>
          {can('tasks.manage') ? (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              + Create issue
            </button>
          ) : null}
        </div>

        {totals ? (
          <dl aria-label="Task totals" className={styles.summary}>
            <div>
              <dt>Open issues</dt>
              <dd><strong>{totals.toDo + totals.inProgress}</strong><span>{totals.toDo} to do · {totals.inProgress} in progress</span></dd>
            </div>
            <div>
              <dt>Completed</dt>
              <dd><strong>{totals.completed}</strong><span>{totals.completed === 1 ? 'Issue' : 'Issues'} done</span></dd>
            </div>
            <div>
              <dt>Attention needed</dt>
              <dd><strong className={styles.overdueCount}>{totals.overdue}</strong><span>Overdue</span></dd>
            </div>
          </dl>
        ) : null}
      </header>

      <section aria-label="Issue filters" className={styles.filterPanel}>
        <div className={styles.filterTop}>
          <div role="group" aria-label="Issue status" className={styles.statusFilters}>
            <button type="button" aria-pressed={filters.statusId === ''} onClick={() => set('statusId', '')}>
              All
            </button>
            {(statuses ?? []).map((status) => (
              <button
                key={status.id}
                type="button"
                aria-pressed={filters.statusId === status.id}
                onClick={() => set('statusId', status.id)}
              >
                {statusLabel(status.name)}
              </button>
            ))}
          </div>
          <label className={styles.overdue}>
            <input type="checkbox" checked={filters.overdue} onChange={(event) => set('overdue', event.target.checked)} />
            Overdue only
          </label>
        </div>
        <div className={styles.fields}>
          <input
            type="search"
            className="input"
            aria-label="Search issues"
            placeholder="Search key, title or description"
            value={filters.search}
            onChange={(event) => set('search', event.target.value)}
          />
          <div className={styles.mobileFilters}>
            <select
              className="select"
              aria-label="Issue status"
              value={filters.statusId}
              onChange={(event) => set('statusId', event.target.value)}
            >
              <option value="">All statuses</option>
              {(statuses ?? []).map((status) => (
                <option key={status.id} value={status.id}>{statusLabel(status.name)}</option>
              ))}
            </select>
            <button
              type="button"
              className="btn"
              aria-expanded={showMoreFilters}
              aria-controls={moreFiltersId}
              onClick={() => setShowMoreFilters((visible) => !visible)}
            >
              {showMoreFilters ? 'Hide filters' : 'Filters'}{extraFilterCount ? ` (${extraFilterCount})` : ''}
            </button>
          </div>
          <div id={moreFiltersId} className={styles.extraFields} data-open={showMoreFilters}>
            <select className="select" aria-label="Project" value={filters.projectId} onChange={(event) => set('projectId', event.target.value)}>
              <option value="">All projects</option>
              {(projects?.items ?? []).map((project) => (
                <option key={project.id} value={project.id}>
                  {project.key}
                </option>
              ))}
            </select>
            <select className="select" aria-label="Assignee" value={filters.assigneeId} onChange={(event) => set('assigneeId', event.target.value)}>
              <option value="">Anyone</option>
              {(people ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
            <select className="select" aria-label="Issue type" value={filters.type} onChange={(event) => set('type', event.target.value)}>
              <option value="">Any type</option>
              {['EPIC', 'STORY', 'TASK', 'BUG', 'SUBTASK', 'CAMPAIGN', 'COMMUNICATION'].map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <select className="select" aria-label="Priority" value={filters.priority} onChange={(event) => set('priority', event.target.value)}>
              <option value="">Any priority</option>
              {['HIGHEST', 'HIGH', 'MEDIUM', 'LOW', 'LOWEST'].map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <select className="select" aria-label="Label" value={filters.labelId} onChange={(event) => set('labelId', event.target.value)}>
              <option value="">Any label</option>
              {(labels ?? []).map((label) => (
                <option key={label.id} value={label.id}>
                  {label.name}
                </option>
              ))}
            </select>
            <label className={`${styles.overdue} ${styles.mobileOverdue}`}>
              <input type="checkbox" checked={filters.overdue} onChange={(event) => set('overdue', event.target.checked)} />
              Overdue only
            </label>
          </div>
        </div>
        {Object.values(filters).some(Boolean) ? (
          <button
            type="button"
            className="btn btn-ghost self-end"
            onClick={() => {
              setFilters(DEFAULT_FILTERS);
              setPage(1);
            }}
          >
            Reset filters
          </button>
        ) : null}
      </section>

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
        <div className={styles.results}>
          <TaskTable
            tasks={data?.items ?? []}
            emptyTitle="No matching tasks"
            emptyHint="Try clearing a filter or searching another issue key."
          />
        </div>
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

      {creating ? <QuickCreate onClose={() => setCreating(false)} /> : null}
    </div>
  );
}
