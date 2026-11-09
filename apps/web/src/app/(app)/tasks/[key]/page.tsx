'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { TaskAttachments } from '@/components/task-attachments';
import { TaskComments } from '@/components/task-comments';
import { TaskCommunications } from '@/components/task-communications';
import { TaskTimeline } from '@/components/task-timeline';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDate, formatDateTime, isOverdue, relative } from '@/lib/format';
import type { Task, TeamMemberSummary, WorkflowStatus } from '@/lib/types';
import {
  Avatar,
  ConfirmDialog,
  ErrorNote,
  LabelChip,
  Loading,
  PriorityBadge,
  StatusBadge,
  TypeIcon,
  useToast,
} from '@/components/ui';

export default function TaskPage() {
  const params = useParams<{ key: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = useAuthStore();
  const { toast, success, failure } = useToast();

  const [editingTitle, setEditingTitle] = useState(false);
  const [title, setTitle] = useState('');
  const [editingDescription, setEditingDescription] = useState(false);
  const [description, setDescription] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const taskKey = decodeURIComponent(params.key);

  const { data: task, isLoading } = useQuery({
    queryKey: ['task', taskKey],
    queryFn: () => api<Task>(`/tasks/${taskKey}`),
  });

  const { data: statuses } = useQuery({
    queryKey: ['statuses', task?.project.id],
    queryFn: () => api<WorkflowStatus[]>('/workflow/statuses', { query: { projectId: task?.project.id } }),
    enabled: Boolean(task?.project.id),
  });

  const { data: people } = useQuery({
    queryKey: ['team', 'options'],
    queryFn: () => api<TeamMemberSummary[]>('/team'),
  });

  useEffect(() => {
    if (!task) return;
    setTitle(task.title);
    setDescription(task.description ?? '');
  }, [task]);

  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<Task>(`/tasks/${task!.id}`, { method: 'PATCH', body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['task', taskKey] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['board'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not save that change'),
  });

  const remove = useMutation({
    mutationFn: () => api(`/tasks/${task!.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      success('Task deleted');
      router.push(`/projects/${task!.project.id}`);
    },
    onError: (err) => {
      setConfirmDelete(false);
      failure(err instanceof ApiError ? err.message : 'Could not delete this task');
    },
  });

  if (isLoading || !task) return <Loading rows={6} />;

  const editable = can('tasks.manage');
  const overdue = isOverdue(task.dueDate, task.status.category);

  return (
    <div className="flex flex-col gap-4">
      {toast}

      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <Link href="/projects" className="link">
          Projects
        </Link>
        <span className="text-ink-3">/</span>
        <Link href={`/projects/${task.project.id}`} className="link">
          {task.project.key}
        </Link>
        <span className="text-ink-3">/</span>
        {task.parent ? (
          <>
            <Link href={`/tasks/${task.parent.key}`} className="link">
              {task.parent.key}
            </Link>
            <span className="text-ink-3">/</span>
          </>
        ) : null}
        <span className="issue-key">{task.key}</span>
      </div>

      {error ? <ErrorNote message={error} /> : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-2.5">
            <span className="mt-1.5">
              <TypeIcon type={task.type} size={17} />
            </span>
            {editingTitle && editable ? (
              <div className="flex-1">
                <input
                  className="input text-[18px] font-semibold"
                  value={title}
                  autoFocus
                  onChange={(event) => setTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      update.mutate({ title: title.trim() });
                      setEditingTitle(false);
                    }
                    if (event.key === 'Escape') {
                      setTitle(task.title);
                      setEditingTitle(false);
                    }
                  }}
                  onBlur={() => {
                    if (title.trim() && title !== task.title) update.mutate({ title: title.trim() });
                    setEditingTitle(false);
                  }}
                />
              </div>
            ) : (
              <h1
                className="flex-1 text-[19px] font-semibold leading-snug"
                onClick={() => editable && setEditingTitle(true)}
                style={editable ? { cursor: 'text' } : undefined}
              >
                {task.title}
              </h1>
            )}
          </div>

          <section className="card p-4">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="label">Description</h2>
              {editable && !editingDescription ? (
                <button className="btn btn-ghost btn-sm" onClick={() => setEditingDescription(true)}>
                  Edit
                </button>
              ) : null}
            </div>

            {editingDescription ? (
              <div className="flex flex-col gap-2">
                <textarea
                  className="textarea"
                  value={description}
                  autoFocus
                  onChange={(event) => setDescription(event.target.value)}
                  style={{ minHeight: 160 }}
                />
                <div className="flex justify-end gap-2">
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setDescription(task.description ?? '');
                      setEditingDescription(false);
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      update.mutate({ description });
                      setEditingDescription(false);
                    }}
                  >
                    Save
                  </button>
                </div>
              </div>
            ) : task.description ? (
              <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink-2">
                {task.description}
              </p>
            ) : (
              <p className="text-[13px] text-ink-3">No description yet.</p>
            )}
          </section>

          {task.children && task.children.length > 0 ? (
            <section className="card overflow-hidden">
              <div className="flex items-center justify-between border-b px-4 py-2.5">
                <h2 className="label">Subtasks</h2>
                <span className="figure text-[11px] text-ink-3">
                  {task.children.filter((child) => child.status.category === 'DONE').length}/
                  {task.children.length} done
                </span>
              </div>
              {task.children.map((child) => (
                <Link
                  key={child.id}
                  href={`/tasks/${child.key}`}
                  className="flex items-center gap-2.5 border-b px-4 py-2 last:border-0 hover:bg-surface-2"
                >
                  <TypeIcon type="SUBTASK" />
                  <span className="issue-key w-[76px] shrink-0">{child.key}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px]">{child.title}</span>
                  <StatusBadge name={child.status.name} category={child.status.category} />
                  {child.assignee ? (
                    <Avatar name={child.assignee.name} hue={child.assignee.avatarHue} size={20} />
                  ) : null}
                </Link>
              ))}
            </section>
          ) : null}

          <TaskAttachments taskId={task.id} />
          <TaskCommunications task={task} />
          <TaskComments taskId={task.id} />
          <TaskTimeline taskKey={task.key} />
        </div>

        <aside className="flex flex-col gap-3">
          <div className="card p-3.5">
            <h2 className="label mb-2.5">Details</h2>
            <div className="flex flex-col gap-2.5 text-[13px]">
              <Row label="Status">
                {editable ? (
                  <select
                    className="select"
                    value={task.status.id}
                    onChange={(event) => update.mutate({ statusId: event.target.value })}
                  >
                    {(statuses ?? []).map((status) => (
                      <option key={status.id} value={status.id}>
                        {status.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <StatusBadge name={task.status.name} category={task.status.category} />
                )}
              </Row>

              <Row label="Assignee">
                {editable ? (
                  <select
                    className="select"
                    value={task.assignee?.id ?? ''}
                    onChange={(event) => update.mutate({ assigneeId: event.target.value || null })}
                  >
                    <option value="">Unassigned</option>
                    {(people ?? []).map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name}
                      </option>
                    ))}
                  </select>
                ) : task.assignee ? (
                  <span className="flex items-center gap-1.5">
                    <Avatar name={task.assignee.name} hue={task.assignee.avatarHue} size={20} />
                    {task.assignee.name}
                  </span>
                ) : (
                  <span className="text-ink-3">Unassigned</span>
                )}
              </Row>

              <Row label="Priority">
                {editable ? (
                  <select
                    className="select"
                    value={task.priority}
                    onChange={(event) => update.mutate({ priority: event.target.value })}
                  >
                    {['HIGHEST', 'HIGH', 'MEDIUM', 'LOW', 'LOWEST'].map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                ) : (
                  <PriorityBadge priority={task.priority} />
                )}
              </Row>

              <Row label="Due date">
                {editable ? (
                  <input
                    type="date"
                    className="input"
                    value={task.dueDate ? task.dueDate.slice(0, 10) : ''}
                    onChange={(event) =>
                      update.mutate({
                        dueDate: event.target.value ? new Date(event.target.value).toISOString() : null,
                      })
                    }
                  />
                ) : (
                  <span style={{ color: overdue ? 'var(--red)' : undefined }}>
                    {formatDate(task.dueDate)}
                  </span>
                )}
              </Row>

              <Row label="Story points">
                {editable ? (
                  <input
                    type="number"
                    min={0}
                    className="input"
                    value={task.storyPoints ?? ''}
                    onChange={(event) =>
                      update.mutate({
                        storyPoints: event.target.value === '' ? null : Number(event.target.value),
                      })
                    }
                  />
                ) : (
                  <span className="figure">{task.storyPoints ?? '—'}</span>
                )}
              </Row>

              <Row label="Sprint">
                <span>{task.sprint?.name ?? 'Backlog'}</span>
              </Row>

              <Row label="Reporter">
                <span>{task.reporter?.name ?? '—'}</span>
              </Row>

              {task.labels.length > 0 ? (
                <Row label="Labels">
                  <span className="flex flex-wrap justify-end gap-1">
                    {task.labels.map((label) => (
                      <LabelChip key={label.id} name={label.name} color={label.color} />
                    ))}
                  </span>
                </Row>
              ) : null}

              {Object.keys(task.customFields ?? {}).length > 0
                ? Object.entries(task.customFields).map(([key, value]) => (
                    <Row key={key} label={key}>
                      <span>{typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value)}</span>
                    </Row>
                  ))
                : null}
            </div>

            <div className="mt-3 border-t pt-2.5 text-[11px] text-ink-3">
              <p title={formatDateTime(task.createdAt)}>Created {relative(task.createdAt)}</p>
              <p title={formatDateTime(task.updatedAt)}>Updated {relative(task.updatedAt)}</p>
              {task.completedAt ? <p>Completed {relative(task.completedAt)}</p> : null}
            </div>
          </div>

          {can('tasks.delete') ? (
            <button className="btn btn-danger" onClick={() => setConfirmDelete(true)}>
              Delete task
            </button>
          ) : null}
        </aside>
      </div>

      {confirmDelete ? (
        <ConfirmDialog
          title={`Delete ${task.key}?`}
          danger
          confirmLabel="Delete"
          busy={remove.isPending}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => remove.mutate()}
          message={
            <>
              <p>
                This removes the task, its subtasks and its comments. A task with sent messages
                against it cannot be deleted — cancel it instead.
              </p>
            </>
          }
        />
      ) : null}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="label shrink-0">{label}</span>
      <span className="min-w-0 flex-1 text-right">{children}</span>
    </div>
  );
}
