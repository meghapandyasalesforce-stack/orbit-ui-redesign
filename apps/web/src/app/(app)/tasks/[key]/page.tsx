'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { TaskAttachments } from '@/components/task-attachments';
import { TaskComments } from '@/components/task-comments';
import { TaskCommunications } from '@/components/task-communications';
import { TaskTimeline } from '@/components/task-timeline';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDate, formatDateTime, isOverdue, relative } from '@/lib/format';
import type { Attachment, Task, TeamMemberSummary, WorkflowStatus } from '@/lib/types';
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
import styles from './task-detail.module.css';

const workspaceTabs = [
  { key: 'comments', label: 'Comments' },
  { key: 'attachments', label: 'Attachments' },
  { key: 'communication', label: 'Communication' },
] as const;

export default function TaskPage() {
  const params = useParams<{ key: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = useAuthStore();
  const { toast, success, failure } = useToast();

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [title, setTitle] = useState('');
  const [editingDescription, setEditingDescription] = useState(false);
  const [description, setDescription] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<(typeof workspaceTabs)[number]['key']>('comments');
  const attachmentsTab = useRef<HTMLButtonElement>(null);

  const taskKey = decodeURIComponent(params.key);

  const { data: task, isLoading, isError } = useQuery({
    queryKey: ['task', taskKey],
    queryFn: () => api<Task>(`/tasks/${taskKey}`),
  });

  const { data: statuses } = useQuery({
    queryKey: ['statuses', task?.project.id],
    queryFn: () => api<WorkflowStatus[]>('/workflow/statuses', { query: { projectId: task?.project.id } }),
    enabled: Boolean(task?.project.id),
  });

  const { data: files } = useQuery({
    queryKey: ['attachments', task?.id],
    queryFn: () => api<Attachment[]>(`/tasks/${task!.id}/attachments`),
    enabled: Boolean(task?.id),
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

  if (isLoading) return <Loading rows={6} />;
  if (isError || !task) return <ErrorNote message="Could not load this task." />;

  const editable = can('tasks.manage');
  const overdue = isOverdue(task.dueDate, task.status.category);
  const subtasks = task.children ?? [];
  const completedSubtasks = subtasks.filter((child) => child.status.category === 'DONE').length;
  const attachments = files ?? task.attachments ?? [];
  const workflow = [...(statuses ?? [])].sort((a, b) => a.position - b.position);
  const currentStatus = task.status;

  const showAttachments = () => {
    setActiveTab('attachments');
    attachmentsTab.current?.focus();
  };

  return (
    <div className={styles.page}>
      {toast}
      {error ? <ErrorNote message={error} /> : null}

      <header className={styles.hero}>
        <nav aria-label="Task breadcrumb" className={styles.breadcrumb}>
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
          <span className={styles.key} aria-current="page">{task.key}</span>
        </nav>
        <div className={styles.titleRow}>
          <span className={styles.type}><TypeIcon type={task.type} size={18} /></span>
          {editingTitle && editable ? (
            <div className="min-w-0 flex-1">
              <input
                className="input text-[18px] font-semibold"
                aria-label="Task title"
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
            <h1>
              {editable ? (
                <button type="button" className={styles.editTitle} onClick={() => setEditingTitle(true)}>
                  {task.title}
                </button>
              ) : task.title}
            </h1>
          )}
          <div className={styles.headerActions}>
            <PriorityBadge priority={task.priority} />
            <button
              type="button"
              className="btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(window.location.href);
                  success('Task link copied');
                } catch {
                  failure('Could not copy the task link');
                }
              }}
            >
              Copy link
            </button>
          </div>
        </div>

        <div className={styles.workflow}>
          <span className="label">Workflow</span>
          <ol>
            {!workflow.some((status) => status.id === currentStatus.id) ? (
              <li aria-current="step">{currentStatus.name}</li>
            ) : null}
            {workflow.map((status) => (
              <li key={status.id} aria-current={status.id === currentStatus.id ? 'step' : undefined}>
                {status.name}
              </li>
            ))}
          </ol>
        </div>
      </header>

      <div className={styles.layout}>
        <div className={styles.content}>
          <section className={`${styles.panel} ${styles.overview}`}>
            <div className={styles.panelHeading}>
              <h2 className="label">Description</h2>
              {editable && !editingDescription ? (
                <button
                  type="button"
                  className={`btn ${styles.editDescription}`}
                  onClick={() => setEditingDescription(true)}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m16 3 5 5L9 20l-6 1 1-6L16 3ZM13 6l5 5" />
                  </svg>
                  Edit
                </button>
              ) : null}
            </div>

            {editingDescription ? (
              <div className="flex flex-col gap-2">
                <textarea
                  className="textarea"
                  aria-label="Task description"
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

            {subtasks.length ? (
              <div className={styles.subsection}>
                <div className={styles.panelHeading}>
                  <h2 className="label">Subtasks</h2>
                  <span className="figure text-xs text-ink-2">{completedSubtasks}/{subtasks.length} done</span>
                </div>
                <span className={styles.progress} aria-hidden="true">
                  <span style={{ width: `${completedSubtasks / subtasks.length * 100}%` }} />
                </span>
                <ul className={styles.subtasks}>
                  {subtasks.map((child) => (
                    <li key={child.id}>
                      <Link href={`/tasks/${child.key}`}>
                        <span aria-hidden="true" className={styles.check} data-done={child.status.category === 'DONE'}>
                          {child.status.category === 'DONE' ? '✓' : null}
                        </span>
                        <span className="issue-key">{child.key}</span>
                        <span>{child.title}</span>
                        <StatusBadge name={child.status.name} category={child.status.category} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {attachments.length > 0 || can('attachments.write') ? (
              <div className={styles.subsection}>
                <div className={styles.panelHeading}>
                  <h2 className="label">Attachments · {attachments.length}</h2>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={showAttachments}>
                    {can('attachments.write') ? 'Manage attachments' : 'View attachments'}
                  </button>
                </div>
                {attachments.length ? (
                  <div className="flex flex-wrap gap-2">
                    {attachments.map((file) => (
                      <span key={file.id} className={styles.file}>{file.fileName}</span>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>

          <section aria-label="Task workspace" className={`${styles.panel} ${styles.workspace}`}>
            <div role="group" aria-label="Workspace view" className={styles.tabs}>
              {workspaceTabs.map(({ key, label }) => (
                <button
                  key={key}
                  ref={key === 'attachments' ? attachmentsTab : undefined}
                  type="button"
                  aria-pressed={activeTab === key}
                  aria-controls={`task-workspace-${key}`}
                  onClick={() => setActiveTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div id="task-workspace-comments" hidden={activeTab !== 'comments'} className={styles.comments}>
              <TaskComments taskId={task.id} />
            </div>
            <div id="task-workspace-attachments" hidden={activeTab !== 'attachments'}>
              <TaskAttachments taskId={task.id} />
            </div>
            <div id="task-workspace-communication" hidden={activeTab !== 'communication'}>
              <TaskCommunications task={task} />
            </div>
          </section>
        </div>

        <aside className={styles.sidebar} aria-label="Task details and activity">
          <section className={`${styles.panel} ${styles.details}`} data-mobile-expanded={detailsOpen}>
            <div className={styles.panelHeading}>
              <h2 className="label">Details</h2>
              <span className={styles.key}>{task.key}</span>
              <button
                type="button"
                className={`btn btn-sm ${styles.detailsToggle}`}
                aria-expanded={detailsOpen}
                aria-controls="task-details-fields"
                onClick={() => setDetailsOpen((open) => !open)}
              >
                {detailsOpen ? 'Hide details' : 'Show details'}
              </button>
            </div>
            <div id="task-details-fields" className={styles.detailsFields}>
              <Row label="Status">
                {editable ? (
                  <select
                    aria-label="Status"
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
                    aria-label="Assignee"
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
                    aria-label="Priority"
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
                    aria-label="Due date"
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
                    aria-label="Story points"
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
                {task.reporter ? (
                  <span className={styles.person}>
                    <Avatar name={task.reporter.name} hue={task.reporter.avatarHue} size={20} />
                    <span>{task.reporter.name}</span>
                  </span>
                ) : '—'}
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

            <footer className={styles.detailsFooter}>
              <div className={styles.timestamps}>
                <p title={formatDateTime(task.createdAt)}>Created {relative(task.createdAt)}</p>
                <p title={formatDateTime(task.updatedAt)}>Updated {relative(task.updatedAt)}</p>
                {task.completedAt ? <p>Completed {relative(task.completedAt)}</p> : null}
              </div>
              {can('tasks.delete') ? (
                <button
                  type="button"
                  className={`btn btn-ghost ${styles.delete}`}
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete task
                </button>
              ) : null}
            </footer>
          </section>

          <div className={styles.activity}>
            <TaskTimeline taskKey={task.key} />
          </div>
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
    <div className={styles.detailRow}>
      <span className="label">{label}</span>
      <span className={styles.detailValue}>{children}</span>
    </div>
  );
}
