'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { KanbanBoard } from '@/components/board';
import { Backlog } from '@/components/backlog';
import { SprintPanel } from '@/components/sprint-panel';
import { QuickCreate } from '@/components/quick-create';
import { Avatar, EmptyState, Loading, Tabs, useToast } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDate } from '@/lib/format';
import type { Board, Project, Sprint } from '@/lib/types';

import styles from './project.module.css';

type TabKey = 'board' | 'backlog' | 'sprints' | 'details';

export default function ProjectPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { can } = useAuthStore();
  const { toast, success, failure } = useToast();

  const [tab, setTab] = useState<TabKey>((searchParams.get('tab') as TabKey) ?? 'board');
  const [sprintFilter, setSprintFilter] = useState<string>('');
  const [creating, setCreating] = useState(false);

  const { data: project, isLoading } = useQuery({
    queryKey: ['project', params.id],
    queryFn: () => api<Project>(`/projects/${params.id}`),
  });

  const { data: board, isLoading: boardLoading } = useQuery({
    queryKey: ['board', params.id, sprintFilter],
    queryFn: () =>
      api<Board>('/tasks/board', {
        query: { projectId: params.id, sprintId: sprintFilter || undefined },
      }),
    enabled: tab === 'board',
  });

  const { data: sprints } = useQuery({
    queryKey: ['sprints', params.id],
    queryFn: () => api<Sprint[]>('/sprints', { query: { projectId: params.id } }),
  });

  const archive = useMutation({
    mutationFn: () => api(`/projects/${params.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      success('Project archived');
      router.push('/projects');
    },
    onError: () => failure('Could not archive this project'),
  });

  if (isLoading || !project) return <Loading rows={5} />;

  const activeSprint = sprints?.find((sprint) => sprint.state === 'ACTIVE');

  return (
    <div className="flex flex-col gap-4">
      {toast}

      <div className={tab === 'sprints' ? styles.sprintOverview : 'contents'}>
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Link href="/projects" className="link text-[12px]">
                Projects
              </Link>
              <span className="text-ink-3">/</span>
              <span className="issue-key">{project.key}</span>
            </div>
            <h1 className="mt-1 text-[20px] font-semibold">{project.name}</h1>
            {project.description ? (
              <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-2">{project.description}</p>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {can('tasks.manage') ? (
              <button className="btn btn-primary" onClick={() => setCreating(true)}>
                + Create issue
              </button>
            ) : null}
          </div>
        </header>

        <div className="flex flex-wrap items-center gap-4 text-[12px] text-ink-2">
          {project.lead ? (
            <span className="flex items-center gap-1.5">
              <Avatar name={project.lead.name} hue={project.lead.avatarHue} size={20} />
              {project.lead.name}
            </span>
          ) : null}
          {project.team ? <span>Team {project.team.name}</span> : null}
          {activeSprint ? (
            <span>
              Active sprint <span className="font-medium text-ink">{activeSprint.name}</span>
            </span>
          ) : null}
          <span>
            {formatDate(project.startDate)} → {formatDate(project.endDate)}
          </span>
        </div>
      </div>

      <Tabs<TabKey>
        active={tab}
        onChange={(key) => {
          setTab(key);
          router.replace(`/projects/${params.id}?tab=${key}`, { scroll: false });
        }}
        tabs={[
          { key: 'board', label: 'Board' },
          { key: 'backlog', label: 'Backlog' },
          { key: 'sprints', label: 'Sprints', count: sprints?.length },
          { key: 'details', label: 'Details' },
        ]}
      />

      {tab === 'board' ? (
        <>
          {(sprints?.length ?? 0) > 0 ? (
            <div className="flex items-center gap-2">
              <span className="label">Sprint</span>
              <select
                className="select w-auto"
                value={sprintFilter}
                onChange={(event) => setSprintFilter(event.target.value)}
              >
                <option value="">All issues</option>
                {sprints?.map((sprint) => (
                  <option key={sprint.id} value={sprint.id}>
                    {sprint.name} · {sprint.state}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {boardLoading || !board ? (
            <Loading rows={3} />
          ) : (
            <KanbanBoard board={board} canMove={can('tasks.transition')} />
          )}
        </>
      ) : null}

      {tab === 'backlog' ? <Backlog projectId={params.id} sprints={sprints ?? []} /> : null}

      {tab === 'sprints' ? <SprintPanel projectId={params.id} sprints={sprints ?? []} /> : null}

      {tab === 'details' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card p-4">
            <h2 className="mb-3 text-[14px] font-semibold">Project</h2>
            <dl className="flex flex-col gap-2 text-[13px]">
              {[
                ['Key', project.key],
                ['Status', project.status.replace('_', ' ')],
                ['Priority', project.priority],
                ['Lead', project.lead?.name ?? '—'],
                ['Team', project.team?.name ?? '—'],
                ['Start', formatDate(project.startDate)],
                ['End', formatDate(project.endDate)],
                ['Issues', String(project._count?.tasks ?? 0)],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 border-b pb-2 last:border-0">
                  <dt className="label">{label}</dt>
                  <dd className="text-right">{value}</dd>
                </div>
              ))}
            </dl>
          </div>

          {can('projects.delete') ? (
            <div className="card p-4">
              <h2 className="text-[14px] font-semibold">Archive</h2>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
                Archiving hides the project from the active list and keeps every issue key intact.
                A project with no issues is deleted outright.
              </p>
              <button className="btn btn-danger mt-3" onClick={() => archive.mutate()} disabled={archive.isPending}>
                {archive.isPending ? 'Archiving…' : 'Archive project'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {board && tab === 'board' && board.columns.every((column) => column.count === 0) ? (
        <EmptyState
          title="This board is empty"
          hint="Create the first issue and it will land in the leftmost column."
        />
      ) : null}

      {creating ? <QuickCreate onClose={() => setCreating(false)} defaultProjectId={params.id} /> : null}
    </div>
  );
}
