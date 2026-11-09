'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { isOverdue, relative } from '@/lib/format';
import type { Page, Sprint, Task, TeamMemberSummary, WorkflowStatus } from '@/lib/types';
import { Avatar, EmptyState, Loading, PriorityBadge, StatusBadge, TypeIcon } from './ui';

/**
 * The backlog: one ranked list, drag to reprioritise, tick boxes to act on many
 * at once.
 *
 * Selection deliberately survives a filter change — picking twelve issues and
 * losing them because you narrowed the list is the kind of small betrayal that
 * makes people stop using the bulk tools.
 */
export function Backlog({ projectId, sprints }: { projectId: string; sprints: Sprint[] }) {
  const queryClient = useQueryClient();
  const { can } = useAuthStore();

  const [scope, setScope] = useState<'backlog' | 'all'>('backlog');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState<Task | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['tasks', 'backlog', projectId, scope],
    queryFn: () =>
      api<Page<Task>>('/tasks', {
        query: {
          projectId,
          topLevelOnly: true,
          noSprint: scope === 'backlog' ? true : undefined,
          sort: 'rank',
          limit: 200,
        },
      }),
  });

  const { data: statuses } = useQuery({
    queryKey: ['statuses', projectId],
    queryFn: () => api<WorkflowStatus[]>('/workflow/statuses', { query: { projectId } }),
  });

  const { data: people } = useQuery({
    queryKey: ['team', 'options'],
    queryFn: () => api<TeamMemberSummary[]>('/team'),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    void queryClient.invalidateQueries({ queryKey: ['board'] });
    void queryClient.invalidateQueries({ queryKey: ['sprints'] });
  };

  const move = useMutation({
    mutationFn: (input: { id: string; afterId?: string; beforeId?: string }) =>
      api(`/tasks/${input.id}/move`, {
        method: 'PATCH',
        body: { afterId: input.afterId, beforeId: input.beforeId },
      }),
    onError: () => setError('That reorder did not save'),
    onSettled: invalidate,
  });

  const bulk = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api('/tasks/bulk', { method: 'PATCH', body: { taskIds: [...selected], ...body } }),
    onSuccess: () => {
      setSelected(new Set());
      invalidate();
    },
    onError: () => setError('The bulk change did not go through'),
  });

  const tasks = data?.items ?? [];

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const dropOn = (target: Task) => {
    if (!dragging || dragging.id === target.id) return;
    const ordered = tasks.filter((task) => task.id !== dragging.id);
    const index = ordered.findIndex((task) => task.id === target.id);
    move.mutate({
      id: dragging.id,
      afterId: index > 0 ? ordered[index - 1].id : undefined,
      beforeId: ordered[index]?.id,
    });
    setDragging(null);
  };

  if (isLoading) return <Loading rows={6} />;

  return (
    <div className="flex flex-col gap-3">
      {error ? (
        <p className="text-[12px]" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex overflow-hidden rounded-md border">
          {(['backlog', 'all'] as const).map((option) => (
            <button
              key={option}
              className="border-r px-2.5 py-1 text-[12px] last:border-r-0"
              style={
                scope === option
                  ? { background: 'var(--accent-soft)', color: 'var(--accent)', fontWeight: 500 }
                  : { color: 'var(--ink-2)' }
              }
              onClick={() => setScope(option)}
            >
              {option === 'backlog' ? 'Backlog only' : 'All issues'}
            </button>
          ))}
        </div>
        <span className="figure text-[12px] text-ink-3">{tasks.length} issues</span>
      </div>

      {selected.size > 0 && can('tasks.manage') ? (
        <div
          className="card flex flex-wrap items-center gap-2 px-3 py-2"
          style={{ background: 'var(--accent-soft)', borderColor: 'var(--accent)' }}
        >
          <span className="figure text-[12px] font-medium" style={{ color: 'var(--accent)' }}>
            {selected.size} selected
          </span>

          <select
            className="select w-auto"
            value=""
            onChange={(event) => event.target.value && bulk.mutate({ statusId: event.target.value })}
          >
            <option value="">Set status…</option>
            {(statuses ?? []).map((status) => (
              <option key={status.id} value={status.id}>
                {status.name}
              </option>
            ))}
          </select>

          <select
            className="select w-auto"
            value=""
            onChange={(event) => event.target.value && bulk.mutate({ assigneeId: event.target.value })}
          >
            <option value="">Assign to…</option>
            {(people ?? []).map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>

          <select
            className="select w-auto"
            value=""
            onChange={(event) => event.target.value && bulk.mutate({ sprintId: event.target.value === '__none' ? '' : event.target.value })}
          >
            <option value="">Move to sprint…</option>
            <option value="__none">Backlog (no sprint)</option>
            {sprints
              .filter((sprint) => sprint.state !== 'COMPLETED')
              .map((sprint) => (
                <option key={sprint.id} value={sprint.id}>
                  {sprint.name}
                </option>
              ))}
          </select>

          <select
            className="select w-auto"
            value=""
            onChange={(event) => event.target.value && bulk.mutate({ priority: event.target.value })}
          >
            <option value="">Set priority…</option>
            {['HIGHEST', 'HIGH', 'MEDIUM', 'LOW', 'LOWEST'].map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>

          <button className="btn btn-sm ml-auto" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </div>
      ) : null}

      {tasks.length === 0 ? (
        <EmptyState
          title={scope === 'backlog' ? 'The backlog is empty' : 'No issues yet'}
          hint="Everything here is unscheduled work, ranked in the order you would pick it up."
        />
      ) : (
        <div className="card overflow-hidden">
          {tasks.map((task) => (
            <div
              key={task.id}
              draggable={can('tasks.manage')}
              onDragStart={() => setDragging(task)}
              onDragEnd={() => setDragging(null)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => dropOn(task)}
              className={clsx(
                'flex items-center gap-2.5 border-b px-3 py-2 last:border-0 hover:bg-surface-2',
                dragging?.id === task.id && 'dragging',
              )}
            >
              {can('tasks.manage') ? (
                <input
                  type="checkbox"
                  checked={selected.has(task.id)}
                  onChange={() => toggle(task.id)}
                  aria-label={`Select ${task.key}`}
                />
              ) : null}

              <span className="cursor-grab text-ink-3" title="Drag to reorder">
                ⠿
              </span>

              <TypeIcon type={task.type} />
              <Link href={`/tasks/${task.key}`} className="issue-key w-[76px] shrink-0 hover:underline">
                {task.key}
              </Link>

              <Link href={`/tasks/${task.key}`} className="min-w-0 flex-1 truncate text-[13px] hover:underline">
                {task.title}
              </Link>

              {task.sprint ? (
                <span className="badge hidden md:inline-flex" style={{ background: 'var(--violet-soft)', color: 'var(--violet)' }}>
                  {task.sprint.name}
                </span>
              ) : null}

              {task.dueDate ? (
                <span
                  className="hidden text-[11px] md:inline"
                  style={{
                    color: isOverdue(task.dueDate, task.status.category) ? 'var(--red)' : 'var(--ink-3)',
                  }}
                >
                  {relative(task.dueDate)}
                </span>
              ) : null}

              {task.storyPoints ? (
                <span className="figure text-[11px] text-ink-3">{task.storyPoints}p</span>
              ) : null}

              <span className="hidden md:inline">
                <PriorityBadge priority={task.priority} />
              </span>
              <StatusBadge name={task.status.name} category={task.status.category} />

              {task.assignee ? (
                <Avatar name={task.assignee.name} hue={task.assignee.avatarHue} size={20} />
              ) : (
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-dashed text-[10px] text-ink-3">
                  ?
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
