'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Gantt } from '@/components/gantt';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDate } from '@/lib/format';
import type { FlightPlan, Page, PlanRow, Project, TeamMemberSummary } from '@/lib/types';
import {
  Avatar,
  EmptyState,
  ErrorNote,
  Field,
  Loading,
  Modal,
  StatusBadge,
  Toggle,
  useToast,
} from '@/components/ui';

/**
 * The Flight Plan.
 *
 * One screen per project: a table of what has to happen and a Gantt of when.
 * A row here is a task — tasks created anywhere show up automatically, and a
 * row added here is a ticket the moment it is saved. There is no sync, because
 * there is nothing to sync.
 */
import styles from './flight-plan.module.css';

export default function FlightPlanPage() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { can } = useAuthStore();
  const { toast, success, failure } = useToast();

  const [projectId, setProjectId] = useState(searchParams.get('projectId') ?? '');
  const [mobileView, setMobileView] = useState<'list' | 'timeline'>('list');
  const [includeDone, setIncludeDone] = useState(true);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<PlanRow | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: projects } = useQuery({
    queryKey: ['projects', 'options'],
    queryFn: () => api<Page<Project>>('/projects', { query: { limit: 100 } }),
  });

  useEffect(() => {
    if (!projectId && projects?.items.length) setProjectId(projects.items[0].id);
  }, [projects, projectId]);

  const { data: plan, isLoading } = useQuery({
    queryKey: ['plan', projectId, includeDone],
    queryFn: () => api<FlightPlan>(`/plan/${projectId}`, { query: { includeDone } }),
    enabled: Boolean(projectId),
  });

  const reschedule = useMutation({
    mutationFn: (input: { id: string; startDate: Date; dueDate: Date; cascade?: boolean }) =>
      api<{ cascadedTasks: number }>(`/plan/items/${input.id}`, {
        method: 'PATCH',
        body: {
          startDate: input.startDate.toISOString(),
          dueDate: input.dueDate.toISOString(),
          cascade: input.cascade,
        },
      }),
    onSuccess: (result) => {
      setError(null);
      if (result.cascadedTasks > 0) {
        success(`Moved, and pushed ${result.cascadedTasks} dependent task(s) with it`);
      }
      void queryClient.invalidateQueries({ queryKey: ['plan'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['board'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not move that task'),
  });

  const removeDependency = useMutation({
    mutationFn: (id: string) => api(`/plan/dependencies/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      success('Dependency removed');
      void queryClient.invalidateQueries({ queryKey: ['plan'] });
    },
    onError: () => failure('Could not remove that dependency'),
  });

  const editable = can('tasks.manage');

  return (
    <div className={styles.page}>
      {toast}

      <header className={styles.hero}>
        <div>
          <h1>Flight Plan</h1>
          <p>Plan and track the schedule for a project.</p>
        </div>
        <div className={styles.controls}>
          <label>
            <span className="label">Project</span>
            <select
              className="select"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              {(projects?.items ?? []).map((project) => (
                <option key={project.id} value={project.id}>
                  {project.key} — {project.name}
                </option>
              ))}
            </select>
          </label>
          <div className={styles.actions}>
            <Toggle checked={includeDone} onChange={setIncludeDone} label="Show finished" />
            {editable ? (
              <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
                + Add to plan
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {error ? <ErrorNote message={error} /> : null}

      {!projectId ? (
        /*
         * With no projects the plan query never runs, so `plan` stays undefined
         * and the branch below rendered a loading skeleton that never resolved.
         * An empty workspace is not a slow one, and it should not look like it.
         */
        <EmptyState
          title="No projects to plan"
          hint="A plan row is a real ticket in a project, so there has to be a project for it to live in."
          action={
            <Link href="/projects" className="btn btn-primary">
              Go to projects
            </Link>
          }
        />
      ) : isLoading || !plan ? (
        <Loading rows={6} />
      ) : plan.rows.length === 0 ? (
        <EmptyState
          title="Nothing planned yet"
          hint="Add the first item and it becomes a ticket straight away."
          action={
            editable ? (
              <button className="btn btn-primary" onClick={() => setAdding(true)}>
                Add the first item
              </button>
            ) : null
          }
        />
      ) : (
        <>
          <dl aria-label="Schedule summary" className={styles.metrics}>
            {[
              ['Items', plan.summary.total, undefined],
              ['Scheduled', plan.summary.scheduled, undefined],
              ['Unscheduled', plan.summary.unscheduled, plan.summary.unscheduled > 0 ? 'var(--amber)' : undefined],
              ['Late', plan.summary.late, plan.summary.late > 0 ? 'var(--red)' : 'var(--green)'],
              ['Slipped', plan.summary.slipped, plan.summary.slipped > 0 ? 'var(--amber)' : undefined],
              [
                'Broken links',
                plan.summary.breachedDependencies,
                plan.summary.breachedDependencies > 0 ? 'var(--red)' : undefined,
              ],
            ].map(([label, value, colour]) => (
              <div key={label as string}>
                <dt>{label as string}</dt>
                <dd
                  className="figure"
                  style={{ color: (colour as string) ?? 'var(--ink)' }}
                >
                  {value as number}
                </dd>
              </div>
            ))}
          </dl>

          <div className={styles.mobileViews} role="group" aria-label="Plan view">
            <button type="button" className="btn btn-sm" aria-pressed={mobileView === 'list'} onClick={() => setMobileView('list')}>List</button>
            <button type="button" className="btn btn-sm" aria-pressed={mobileView === 'timeline'} onClick={() => setMobileView('timeline')}>Timeline</button>
          </div>
          <div className={styles.timelineView} data-mobile-view={mobileView}>
            <Gantt
              rows={plan.rows}
              windowStart={new Date(plan.window.start)}
              windowEnd={new Date(plan.window.end)}
              editable={editable}
              selectedId={selected?.id ?? null}
              onSelect={setSelected}
              onReschedule={(id, startDate, dueDate) => reschedule.mutate({ id, startDate, dueDate })}
            />
          </div>

          <section aria-label="Plan items" className={styles.schedule} data-mobile-view={mobileView}>
            <h2>Plan items</h2>
            <table className="table" role="table" aria-label="Project schedule">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col" style={{ width: 88 }}>Ticket</th>
                  <th role="columnheader" scope="col">Topic</th>
                  <th role="columnheader" scope="col" style={{ width: 108 }}>Start</th>
                  <th role="columnheader" scope="col" style={{ width: 108 }}>End</th>
                  <th role="columnheader" scope="col" style={{ width: 62 }}>Days</th>
                  <th role="columnheader" scope="col" style={{ width: 116 }}>Expected</th>
                  <th role="columnheader" scope="col" style={{ width: 70 }}>Slip</th>
                  <th role="columnheader" scope="col" style={{ width: 150 }}>Depends on</th>
                  <th role="columnheader" scope="col" style={{ width: 118 }}>Status</th>
                  <th role="columnheader" scope="col" style={{ width: 44 }}>Owner</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {plan.rows.map((row) => (
                  <tr
                    key={row.id}
                    role="row"
                    onClick={() => setSelected(row)}
                    style={{ cursor: 'pointer' }}
                    className={selected?.id === row.id ? 'bg-surface-2' : undefined}
                  >
                    <td role="cell">
                      <Link
                        href={`/tasks/${row.key}`}
                        className="issue-key hover:underline"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {row.key}
                      </Link>
                    </td>
                    <td role="cell">
                      {row.parentKey ? (
                        <span className="mr-1 text-[11px] text-ink-3">{row.parentKey} ›</span>
                      ) : null}
                      <button
                        type="button"
                        className={styles.rowTitle}
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelected(row);
                        }}
                      >
                        {row.title}
                      </button>
                    </td>
                    <td role="cell" data-label="Start" className="text-[12px]">{formatDate(row.startDate)}</td>
                    <td
                      role="cell"
                      data-label="End"
                      className="text-[12px]"
                      style={{ color: row.isLate ? 'var(--red)' : undefined }}
                    >
                      {formatDate(row.dueDate)}
                    </td>
                    <td role="cell" data-label="Days" className="figure">{row.durationDays ?? '—'}</td>
                    <td role="cell" data-label="Expected" className="text-[12px] text-ink-3">{formatDate(row.baselineDueDate)}</td>
                    <td
                      role="cell"
                      data-label="Slip"
                      className="figure"
                      style={{
                        color:
                          row.slipDays > 0
                            ? 'var(--red)'
                            : row.slipDays < 0
                              ? 'var(--green)'
                              : 'var(--ink-3)',
                      }}
                    >
                      {row.slipDays === 0 ? '—' : `${row.slipDays > 0 ? '+' : ''}${row.slipDays}d`}
                    </td>
                    <td role="cell" data-label="Depends on">
                      {row.dependsOn.length === 0 ? (
                        <span className="text-ink-3">—</span>
                      ) : (
                        <span className="flex flex-wrap gap-1">
                          {row.dependsOn.map((edge) => (
                            <span
                              key={edge.id}
                              className="badge"
                              style={
                                edge.breached
                                  ? { background: 'var(--red-soft)', color: 'var(--red)' }
                                  : { background: 'var(--surface-3)', color: 'var(--ink-2)' }
                              }
                              title={
                                edge.breached
                                  ? `Starts before ${edge.predecessor.key} finishes`
                                  : edge.predecessor.title
                              }
                            >
                              {edge.predecessor.key}
                            </span>
                          ))}
                        </span>
                      )}
                    </td>
                    <td role="cell">
                      <StatusBadge name={row.status.name} category={row.status.category} />
                    </td>
                    <td role="cell">
                      {row.assignee ? (
                        <Avatar name={row.assignee.name} hue={row.assignee.avatarHue} size={22} />
                      ) : (
                        <span className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full border border-dashed text-[10px] text-ink-3">
                          ?
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

      {adding && plan ? (
        <AddPlanItem
          projectId={projectId}
          rows={plan.rows}
          onClose={() => setAdding(false)}
          onAdded={(key) => {
            success(`${key} created and added to the plan`);
            void queryClient.invalidateQueries({ queryKey: ['plan'] });
            void queryClient.invalidateQueries({ queryKey: ['tasks'] });
            void queryClient.invalidateQueries({ queryKey: ['board'] });
          }}
        />
      ) : null}

      {selected ? (
        <RowDetail
          row={selected}
          rows={plan?.rows ?? []}
          editable={editable}
          onClose={() => setSelected(null)}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ['plan'] });
            setSelected(null);
          }}
          onRemoveDependency={(id) => removeDependency.mutate(id)}
          onFailure={failure}
        />
      ) : null}
    </div>
  );
}

function AddPlanItem({
  projectId,
  rows,
  onClose,
  onAdded,
}: {
  projectId: string;
  rows: PlanRow[];
  onClose: () => void;
  onAdded: (key: string) => void;
}) {
  const [form, setForm] = useState({
    title: '',
    description: '',
    type: 'TASK',
    priority: 'MEDIUM',
    assigneeId: '',
    startDate: '',
    dueDate: '',
    durationDays: '',
  });
  const [dependsOnIds, setDependsOnIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const { data: people } = useQuery({
    queryKey: ['team', 'options'],
    queryFn: () => api<TeamMemberSummary[]>('/team'),
  });

  const create = useMutation({
    mutationFn: () =>
      api<{ key: string }>('/plan/items', {
        method: 'POST',
        body: {
          projectId,
          title: form.title.trim(),
          description: form.description.trim() || undefined,
          type: form.type,
          priority: form.priority,
          assigneeId: form.assigneeId || undefined,
          startDate: form.startDate ? new Date(form.startDate).toISOString() : undefined,
          dueDate: form.dueDate ? new Date(form.dueDate).toISOString() : undefined,
          durationDays: form.durationDays ? Number(form.durationDays) : undefined,
          dependsOnIds: dependsOnIds.length > 0 ? dependsOnIds : undefined,
        },
      }),
    onSuccess: (task) => {
      onAdded(task.key);
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not add that item'),
  });

  return (
    <Modal
      title="Add to the plan"
      subtitle="This creates a ticket. It will be on the board before you close this dialog."
      width={640}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={form.title.trim().length < 2 || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? 'Creating…' : 'Create ticket'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}

        <Field label="Topic" required>
          <input
            className="input"
            value={form.title}
            onChange={(event) => setForm((f) => ({ ...f, title: event.target.value }))}
            placeholder="Provision data extensions"
          />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Start">
            <input
              type="date"
              className="input"
              value={form.startDate}
              onChange={(event) => setForm((f) => ({ ...f, startDate: event.target.value }))}
            />
          </Field>
          <Field label="End">
            <input
              type="date"
              className="input"
              value={form.dueDate}
              onChange={(event) => setForm((f) => ({ ...f, dueDate: event.target.value }))}
            />
          </Field>
          <Field label="Days" hint="Any two of the three">
            <input
              type="number"
              min={1}
              className="input"
              value={form.durationDays}
              onChange={(event) => setForm((f) => ({ ...f, durationDays: event.target.value }))}
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Type">
            <select
              className="select"
              value={form.type}
              onChange={(event) => setForm((f) => ({ ...f, type: event.target.value }))}
            >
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
              value={form.priority}
              onChange={(event) => setForm((f) => ({ ...f, priority: event.target.value }))}
            >
              {['HIGHEST', 'HIGH', 'MEDIUM', 'LOW', 'LOWEST'].map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Owner">
            <select
              className="select"
              value={form.assigneeId}
              onChange={(event) => setForm((f) => ({ ...f, assigneeId: event.target.value }))}
            >
              <option value="">Unassigned</option>
              {(people ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="Depends on" hint="Hold ⌘ or Ctrl to pick more than one">
          <select
            multiple
            className="select"
            style={{ height: 108 }}
            value={dependsOnIds}
            onChange={(event) =>
              setDependsOnIds(Array.from(event.target.selectedOptions).map((option) => option.value))
            }
          >
            {rows.map((row) => (
              <option key={row.id} value={row.id}>
                {row.key} — {row.title}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Description">
          <textarea
            className="textarea"
            value={form.description}
            onChange={(event) => setForm((f) => ({ ...f, description: event.target.value }))}
          />
        </Field>
      </div>
    </Modal>
  );
}

function RowDetail({
  row,
  rows,
  editable,
  onClose,
  onChanged,
  onRemoveDependency,
  onFailure,
}: {
  row: PlanRow;
  rows: PlanRow[];
  editable: boolean;
  onClose: () => void;
  onChanged: () => void;
  onRemoveDependency: (id: string) => void;
  onFailure: (message: string) => void;
}) {
  const [startDate, setStartDate] = useState(row.startDate?.slice(0, 10) ?? '');
  const [dueDate, setDueDate] = useState(row.dueDate?.slice(0, 10) ?? '');
  const [durationDays, setDurationDays] = useState(String(row.durationDays ?? ''));
  const [cascade, setCascade] = useState(true);
  const [predecessorId, setPredecessorId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      api(`/plan/items/${row.id}`, {
        method: 'PATCH',
        body: {
          startDate: startDate ? new Date(startDate).toISOString() : undefined,
          dueDate: dueDate ? new Date(dueDate).toISOString() : undefined,
          durationDays: durationDays ? Number(durationDays) : undefined,
          cascade,
        },
      }),
    onSuccess: onChanged,
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not save'),
  });

  const addDependency = useMutation({
    mutationFn: () =>
      api('/plan/dependencies', {
        method: 'POST',
        body: { predecessorId, successorId: row.id },
      }),
    onSuccess: onChanged,
    onError: (err) =>
      onFailure(err instanceof ApiError ? err.message : 'Could not add that dependency'),
  });

  return (
    <Modal
      title={`${row.key} — ${row.title}`}
      subtitle="Scheduling only. Everything else lives on the ticket."
      width={560}
      onClose={onClose}
      footer={
        <>
          <Link className="btn mr-auto" href={`/tasks/${row.key}`}>
            Open ticket →
          </Link>
          <button className="btn" onClick={onClose}>
            Close
          </button>
          {editable ? (
            <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? 'Saving…' : 'Save dates'}
            </button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Start">
            <input
              type="date"
              className="input"
              value={startDate}
              disabled={!editable}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </Field>
          <Field label="End">
            <input
              type="date"
              className="input"
              value={dueDate}
              disabled={!editable}
              onChange={(event) => setDueDate(event.target.value)}
            />
          </Field>
          <Field label="Days">
            <input
              type="number"
              min={1}
              className="input"
              value={durationDays}
              disabled={!editable}
              onChange={(event) => setDurationDays(event.target.value)}
            />
          </Field>
        </div>

        {row.baselineDueDate ? (
          <p className="text-[12px] text-ink-2">
            Originally expected {formatDate(row.baselineDueDate)}
            {row.slipDays !== 0 ? (
              <span style={{ color: row.slipDays > 0 ? 'var(--red)' : 'var(--green)' }}>
                {' '}
                · {row.slipDays > 0 ? `${row.slipDays} days late` : `${Math.abs(row.slipDays)} days early`}
              </span>
            ) : null}
          </p>
        ) : null}

        {editable ? (
          <Toggle
            checked={cascade}
            onChange={setCascade}
            label="Push dependent tasks along with this one"
          />
        ) : null}

        <div className="card p-3">
          <p className="label mb-2">Depends on</p>
          {row.dependsOn.length === 0 ? (
            <p className="text-[13px] text-ink-3">Nothing — this can start whenever.</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {row.dependsOn.map((edge) => (
                <div key={edge.id} className="flex items-center gap-2 text-[13px]">
                  <span className="issue-key">{edge.predecessor.key}</span>
                  <span className="min-w-0 flex-1 truncate">{edge.predecessor.title}</span>
                  {edge.breached ? (
                    <span className="badge" style={{ background: 'var(--red-soft)', color: 'var(--red)' }}>
                      Starts too early
                    </span>
                  ) : null}
                  {editable ? (
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => onRemoveDependency(edge.id)}
                    >
                      ✕
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          )}

          {editable ? (
            <div className="mt-2.5 flex gap-2">
              <select
                className="select"
                value={predecessorId}
                onChange={(event) => setPredecessorId(event.target.value)}
              >
                <option value="">Add a dependency…</option>
                {rows
                  .filter(
                    (candidate) =>
                      candidate.id !== row.id &&
                      !row.dependsOn.some((edge) => edge.predecessor.id === candidate.id),
                  )
                  .map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.key} — {candidate.title}
                    </option>
                  ))}
              </select>
              <button
                className="btn"
                disabled={!predecessorId || addDependency.isPending}
                onClick={() => addDependency.mutate()}
              >
                Add
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
