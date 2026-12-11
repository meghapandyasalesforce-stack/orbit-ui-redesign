'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { LineChart } from './charts';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDate } from '@/lib/format';
import type { Sprint } from '@/lib/types';
import styles from './sprint-panel.module.css';
import { ConfirmDialog, EmptyState, ErrorNote, Field, Modal, useToast } from './ui';

interface Burndown {
  sprint: { id: string; name: string; state: string };
  committed: number;
  scope: number;
  points: { date: string; ideal: number; remaining: number | null }[];
}

export function SprintPanel({ projectId, sprints }: { projectId: string; sprints: Sprint[] }) {
  const queryClient = useQueryClient();
  const { can } = useAuthStore();
  const { toast, success, failure } = useToast();

  const chartHeading = useRef<HTMLHeadingElement>(null);
  const [creating, setCreating] = useState(false);
  const [completing, setCompleting] = useState<Sprint | null>(null);
  const [moveTo, setMoveTo] = useState('');

  const active = sprints.find((sprint) => sprint.state === 'ACTIVE');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const burndownId = selectedId ?? active?.id ?? null;

  const { data: burndown, isFetching, isError } = useQuery({
    queryKey: ['burndown', burndownId],
    queryFn: () => api<Burndown>(`/sprints/${burndownId}/burndown`),
    enabled: Boolean(burndownId),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['sprints'] });
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    void queryClient.invalidateQueries({ queryKey: ['board'] });
  };

  const start = useMutation({
    mutationFn: (id: string) => api(`/sprints/${id}/start`, { method: 'POST' }),
    onSuccess: () => {
      success('Sprint started — the commitment is now frozen');
      invalidate();
    },
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Could not start the sprint'),
  });

  const complete = useMutation({
    mutationFn: (input: { id: string; moveToSprintId?: string }) =>
      api<{ movedTasks: number }>(`/sprints/${input.id}/complete`, {
        method: 'POST',
        body: { moveToSprintId: input.moveToSprintId || undefined },
      }),
    onSuccess: (result) => {
      success(`Sprint completed, ${result.movedTasks} unfinished issue(s) moved on`);
      setCompleting(null);
      invalidate();
    },
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Could not complete the sprint'),
  });

  return (
    <div className={styles.panel}>
      {toast}

      <div className={styles.toolbar}>
        <h2>Sprints <span>{sprints.length}</span></h2>
        {can('sprints.manage') ? (
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            + New sprint
          </button>
        ) : null}
      </div>

      {sprints.length === 0 ? (
        <EmptyState
          title="No sprints yet"
          hint="Create a sprint to plan issues from the backlog."
        />
      ) : (
        <div className={styles.layout}>
          <div className={styles.list}>
            {sprints.map((sprint) => {
              const selected = burndownId === sprint.id;
              const done = sprint.completedPoints ?? 0;
              const total = sprint.totalPoints ?? 0;
              const percent = total > 0 ? Math.min(100, Math.max(0, (done / total) * 100)) : 0;

              return (
                <article key={sprint.id} className={styles.card} data-selected={selected}>
                  <div className={styles.cardHeading}>
                    <h3>{sprint.name}</h3>
                    <span className={styles.status} data-state={sprint.state}>{sprint.state}</span>
                  </div>
                  {sprint.goal ? <p className={styles.goal}>{sprint.goal}</p> : null}

                  <div className={styles.metadata}>
                    <span>{formatDate(sprint.startDate)} → {formatDate(sprint.endDate)}</span>
                    <span>{sprint.taskCount ?? 0} issues</span>
                  </div>

                  <div className={styles.progress}>
                    <span>Completed points</span>
                    <strong>{done}/{total}</strong>
                    <div className={styles.track} aria-hidden="true">
                      <div style={{ width: `${percent}%` }} />
                    </div>
                  </div>

                  <div className={styles.actions}>
                    <button
                      className={styles.chartButton}
                      type="button"
                      aria-pressed={selected}
                      aria-controls="project-sprint-burndown"
                      aria-label={`View burndown for ${sprint.name}`}
                      onClick={() => {
                        setSelectedId(sprint.id);
                        chartHeading.current?.scrollIntoView({ block: 'nearest' });
                      }}
                    >
                      {selected ? 'Viewing burndown' : 'View burndown'}
                    </button>
                    {can('sprints.manage') && sprint.state === 'PLANNED' ? (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => start.mutate(sprint.id)}
                        disabled={start.isPending}
                      >
                        Start sprint
                      </button>
                    ) : null}
                    {can('sprints.manage') && sprint.state === 'ACTIVE' ? (
                      <button
                        className="btn btn-sm"
                        onClick={() => {
                          setCompleting(sprint);
                          setMoveTo('');
                        }}
                      >
                        Complete sprint
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>

          <section id="project-sprint-burndown" className={styles.chart} aria-labelledby="sprint-burndown-title" aria-busy={isFetching}>
            <h3 id="sprint-burndown-title" ref={chartHeading}>Burndown</h3>
            {burndown ? (
              <>
                <p className={styles.chartSubtitle}>{burndown.sprint.name}</p>
                <dl className={styles.metrics}>
                  <div><dt>Committed</dt><dd>{burndown.committed} pts</dd></div>
                  <div><dt>Current scope</dt><dd>{burndown.scope} pts</dd></div>
                </dl>
                {burndown.scope > burndown.committed ? (
                  <p className={styles.scopeNote}>
                    {burndown.scope - burndown.committed} points were added after the sprint started.
                  </p>
                ) : null}
                <div className={styles.plot}>
                  <LineChart
                    points={burndown.points}
                    height={175}
                    lines={[
                      { key: 'ideal', label: 'Ideal', color: 'var(--line-strong)', dashed: true },
                      { key: 'remaining', label: 'Remaining', color: 'var(--accent)' },
                    ]}
                  />
                </div>
              </>
            ) : (
              <p className={styles.chartSubtitle} role="status">
                {isFetching ? 'Loading burndown…' : isError ? 'Could not load the burndown.' : 'Choose a sprint to see its burndown.'}
              </p>
            )}
          </section>
        </div>
      )}

      {creating ? (
        <CreateSprintModal
          projectId={projectId}
          onClose={() => setCreating(false)}
          onCreated={() => {
            success('Sprint created');
            invalidate();
          }}
        />
      ) : null}

      {completing ? (
        <ConfirmDialog
          title={`Complete ${completing.name}`}
          confirmLabel="Complete sprint"
          busy={complete.isPending}
          onCancel={() => setCompleting(null)}
          onConfirm={() => complete.mutate({ id: completing.id, moveToSprintId: moveTo })}
          message={
            <div className="flex flex-col gap-3">
              <p>
                Unfinished issues have to land somewhere. Choose the sprint they move into, or leave
                it as the backlog.
              </p>
              <select className="select" value={moveTo} onChange={(event) => setMoveTo(event.target.value)}>
                <option value="">Move to backlog</option>
                {sprints
                  .filter((sprint) => sprint.state === 'PLANNED')
                  .map((sprint) => (
                    <option key={sprint.id} value={sprint.id}>
                      {sprint.name}
                    </option>
                  ))}
              </select>
            </div>
          }
        />
      ) : null}
    </div>
  );
}

function CreateSprintModal({
  projectId,
  onClose,
  onCreated,
}: {
  projectId: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      api('/sprints', {
        method: 'POST',
        body: {
          projectId,
          name: name.trim(),
          goal: goal.trim() || undefined,
          startDate: startDate ? new Date(startDate).toISOString() : undefined,
          endDate: endDate ? new Date(endDate).toISOString() : undefined,
        },
      }),
    onSuccess: () => {
      onCreated();
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not create the sprint'),
  });

  return (
    <Modal
      title="New sprint"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={name.trim().length < 2 || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? 'Creating…' : 'Create sprint'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}
        <Field label="Name" required>
          <input className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="FNP Sprint 9" />
        </Field>
        <Field label="Goal" hint="One sentence the team can hold in their head.">
          <textarea className="textarea" value={goal} onChange={(event) => setGoal(event.target.value)} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Start">
            <input type="date" className="input" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
          </Field>
          <Field label="End">
            <input type="date" className="input" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
