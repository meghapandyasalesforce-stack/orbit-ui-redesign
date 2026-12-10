'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { LineChart } from './charts';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDate } from '@/lib/format';
import type { Sprint } from '@/lib/types';
import { ConfirmDialog, EmptyState, ErrorNote, Field, Modal, useToast } from './ui';

interface Burndown {
  sprint: { id: string; name: string; state: string };
  committed: number;
  scope: number;
  points: { date: string; ideal: number; remaining: number | null }[];
}

const STATE_TONE: Record<string, { bg: string; color: string }> = {
  PLANNED: { bg: 'var(--surface-3)', color: 'var(--ink-2)' },
  ACTIVE: { bg: 'var(--green-soft)', color: 'var(--green)' },
  COMPLETED: { bg: 'var(--blue-soft)', color: 'var(--blue)' },
};

export function SprintPanel({ projectId, sprints }: { projectId: string; sprints: Sprint[] }) {
  const queryClient = useQueryClient();
  const { can } = useAuthStore();
  const { toast, success, failure } = useToast();

  const [creating, setCreating] = useState(false);
  const [completing, setCompleting] = useState<Sprint | null>(null);
  const [moveTo, setMoveTo] = useState('');

  const active = sprints.find((sprint) => sprint.state === 'ACTIVE');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const burndownId = selectedId ?? active?.id ?? null;

  const { data: burndown } = useQuery({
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
    <div className="flex flex-col gap-4">
      {toast}

      <div className="flex items-center justify-between">
        <h2 className="text-[14px] font-semibold">Sprints</h2>
        {can('sprints.manage') ? (
          <button className="btn btn-sm" onClick={() => setCreating(true)}>
            + New sprint
          </button>
        ) : null}
      </div>

      {sprints.length === 0 ? (
        <EmptyState
          title="No sprints yet"
          hint="A sprint gives the backlog a boundary — pull work in, start it, and the burndown starts telling you the truth."
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="flex flex-col gap-2">
            {sprints.map((sprint) => {
              const tone = STATE_TONE[sprint.state];
              const done = sprint.completedPoints ?? 0;
              const total = sprint.totalPoints ?? 0;
              return (
                <div
                  key={sprint.id}
                  className="card cursor-pointer p-3.5"
                  style={burndownId === sprint.id ? { borderColor: 'var(--accent)' } : undefined}
                  onClick={() => setSelectedId(sprint.id)}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium">{sprint.name}</p>
                      {sprint.goal ? (
                        <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">{sprint.goal}</p>
                      ) : null}
                    </div>
                    <span className="badge" style={{ background: tone.bg, color: tone.color }}>
                      {sprint.state}
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-center gap-3 text-[11px] text-ink-3">
                    <span>
                      {formatDate(sprint.startDate)} → {formatDate(sprint.endDate)}
                    </span>
                    <span className="figure">{sprint.taskCount ?? 0} issues</span>
                    <span className="figure">
                      {done}/{total} pts
                    </span>
                  </div>

                  <div className="mt-2 h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--surface-3)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${total === 0 ? 0 : (done / total) * 100}%`,
                        background: 'var(--green)',
                      }}
                    />
                  </div>

                  {can('sprints.manage') ? (
                    <div className="mt-3 flex gap-2">
                      {sprint.state === 'PLANNED' ? (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={(event) => {
                            event.stopPropagation();
                            start.mutate(sprint.id);
                          }}
                          disabled={start.isPending}
                        >
                          Start sprint
                        </button>
                      ) : null}
                      {sprint.state === 'ACTIVE' ? (
                        <button
                          className="btn btn-sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            setCompleting(sprint);
                            setMoveTo('');
                          }}
                        >
                          Complete sprint
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="card p-4">
            <h3 className="text-[14px] font-semibold">
              Burndown {burndown ? `· ${burndown.sprint.name}` : ''}
            </h3>
            {burndown ? (
              <>
                <div className="mt-1 flex gap-4 text-[12px] text-ink-3">
                  <span className="figure">Committed {burndown.committed} pts</span>
                  <span className="figure">Current scope {burndown.scope} pts</span>
                </div>
                {burndown.scope > burndown.committed ? (
                  <p className="mt-1.5 text-[12px]" style={{ color: 'var(--amber)' }}>
                    {burndown.scope - burndown.committed} points were added after the sprint started.
                  </p>
                ) : null}
                <div className="mt-3">
                  <LineChart
                    points={burndown.points}
                    lines={[
                      { key: 'ideal', label: 'Ideal', color: 'var(--line-strong)', dashed: true },
                      { key: 'remaining', label: 'Remaining', color: 'var(--accent)' },
                    ]}
                  />
                </div>
              </>
            ) : (
              <p className="mt-3 text-[13px] text-ink-3">Pick a sprint to see its burndown.</p>
            )}
          </div>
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
