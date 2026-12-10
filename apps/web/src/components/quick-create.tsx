'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import type { Page, Project, Task, TeamMemberSummary, WorkflowStatus } from '@/lib/types';
import { ErrorNote, Field, Modal } from './ui';

/**
 * The C shortcut. Deliberately the short form of the task editor: a title, a
 * project and an assignee. Anything more belongs on the task page, where there
 * is room to think.
 */
export function QuickCreate({
  onClose,
  defaultProjectId,
  onCreated,
}: {
  onClose: () => void;
  defaultProjectId?: string;
  onCreated?: (task: Task) => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();

  const [projectId, setProjectId] = useState(defaultProjectId ?? '');
  const [title, setTitle] = useState('');
  const [type, setType] = useState('TASK');
  const [priority, setPriority] = useState('MEDIUM');
  const [assigneeId, setAssigneeId] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [statusId, setStatusId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { data: projects } = useQuery({
    queryKey: ['projects', 'options'],
    queryFn: () => api<Page<Project>>('/projects', { query: { limit: 100 } }),
  });

  const { data: people } = useQuery({
    queryKey: ['team', 'options'],
    queryFn: () => api<TeamMemberSummary[]>('/team'),
  });

  const { data: statuses } = useQuery({
    queryKey: ['statuses', projectId],
    queryFn: () => api<WorkflowStatus[]>('/workflow/statuses', { query: { projectId } }),
    enabled: Boolean(projectId),
  });

  useEffect(() => {
    if (!projectId && projects?.items.length) setProjectId(projects.items[0].id);
  }, [projects, projectId]);

  const create = useMutation({
    mutationFn: () =>
      api<Task>('/tasks', {
        method: 'POST',
        body: {
          projectId,
          title: title.trim(),
          type,
          priority,
          assigneeId: assigneeId || undefined,
          statusId: statusId || undefined,
          description: description.trim() || undefined,
          dueDate: dueDate ? new Date(dueDate).toISOString() : undefined,
        },
      }),
    onSuccess: (task) => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['board'] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      onClose();
      if (onCreated) onCreated(task);
      else router.push(`/tasks/${task.key}`);
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not create the task'),
  });

  const canCreate = Boolean(projectId && title.trim().length > 1);

  return (
    <Modal
      title="Create task"
      appearance="create"
      width={600}
      subtitle="The issue key is allocated from the project."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!canCreate || create.isPending}
            onClick={() => {
              setError(null);
              create.mutate();
            }}
          >
            {create.isPending ? 'Creating…' : 'Create'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <ErrorNote message={error} /> : null}

        <Field label="Project" required>
          <select
            className="select"
            value={projectId}
            onChange={(event) => {
              setProjectId(event.target.value);
              setStatusId('');
            }}
          >
            {(projects?.items ?? []).map((project) => (
              <option key={project.id} value={project.id}>
                {project.key} — {project.name}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Title" required>
          <input
            className="input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Follow up with customer on dispatch delay"
            onKeyDown={(event) => {
              if (event.key === 'Enter' && canCreate) create.mutate();
            }}
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Type">
            <select className="select" value={type} onChange={(event) => setType(event.target.value)}>
              {['EPIC', 'STORY', 'TASK', 'BUG', 'CAMPAIGN', 'COMMUNICATION'].map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select
              className="select"
              value={priority}
              onChange={(event) => setPriority(event.target.value)}
            >
              {['HIGHEST', 'HIGH', 'MEDIUM', 'LOW', 'LOWEST'].map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Assignee">
            <select
              className="select"
              value={assigneeId}
              onChange={(event) => setAssigneeId(event.target.value)}
            >
              <option value="">Unassigned</option>
              {(people ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                  {person.id === user?.id ? ' (me)' : ''}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Due date">
            <input
              type="date"
              className="input"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
            />
          </Field>
        </div>

        {statuses && statuses.length > 0 ? (
          <Field label="Status">
            <select
              className="select"
              value={statusId}
              onChange={(event) => setStatusId(event.target.value)}
            >
              <option value="">Default ({statuses.find((s) => s.isDefault)?.name ?? statuses[0].name})</option>
              {statuses.map((status) => (
                <option key={status.id} value={status.id}>
                  {status.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        <Field label="Description">
          <textarea
            className="textarea"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What needs to happen, and how we will know it is done."
          />
        </Field>
      </div>
    </Modal>
  );
}
