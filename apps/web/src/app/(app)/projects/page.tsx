'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDate } from '@/lib/format';
import type { Page, Project, TeamMemberSummary } from '@/lib/types';
import { Avatar, EmptyState, ErrorNote, Field, Loading, Modal, PriorityBadge, useToast } from '@/components/ui';

const STATUS_TONE: Record<string, { bg: string; color: string }> = {
  PLANNING: { bg: 'var(--blue-soft)', color: 'var(--blue)' },
  ACTIVE: { bg: 'var(--green-soft)', color: 'var(--green)' },
  ON_HOLD: { bg: 'var(--amber-soft)', color: 'var(--amber)' },
  COMPLETED: { bg: 'var(--surface-3)', color: 'var(--ink-2)' },
  ARCHIVED: { bg: 'var(--surface-3)', color: 'var(--ink-3)' },
};

export default function ProjectsPage() {
  const { can } = useAuthStore();
  const { toast, success } = useToast();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['projects', status, search],
    queryFn: () =>
      api<Page<Project>>('/projects', {
        query: { status: status || undefined, search: search || undefined, limit: 100 },
      }),
  });

  return (
    <div className="flex flex-col gap-4">
      {toast}

      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold">Projects</h1>
          <p className="mt-0.5 text-[13px] text-ink-3">
            Every project owns its issue-key prefix and its board.
          </p>
        </div>
        {can('projects.manage') ? (
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            + New project
          </button>
        ) : null}
      </header>

      <div className="flex flex-wrap gap-2">
        <input
          className="input max-w-[260px]"
          placeholder="Search name or key"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select className="select w-auto" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">Any status</option>
          {Object.keys(STATUS_TONE).map((option) => (
            <option key={option} value={option}>
              {option.replace('_', ' ')}
            </option>
          ))}
        </select>
      </div>

      {isLoading ? (
        <Loading />
      ) : (data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="No projects yet"
          hint="A project holds the board, the backlog and the issue keys your team will quote in emails."
          action={
            can('projects.manage') ? (
              <button className="btn btn-primary" onClick={() => setCreating(true)}>
                Create the first project
              </button>
            ) : null
          }
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data?.items.map((project) => {
            const tone = STATUS_TONE[project.status];
            const total = (project.taskCounts?.open ?? 0) + (project.taskCounts?.done ?? 0);
            const donePercent = total === 0 ? 0 : Math.round(((project.taskCounts?.done ?? 0) / total) * 100);

            return (
              <Link key={project.id} href={`/projects/${project.id}`} className="card p-4 hover:border-[var(--line-strong)]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="issue-key">{project.key}</span>
                    <h2 className="mt-0.5 truncate text-[15px] font-semibold">{project.name}</h2>
                  </div>
                  <span className="badge" style={{ background: tone.bg, color: tone.color }}>
                    {project.status.replace('_', ' ')}
                  </span>
                </div>

                {project.description ? (
                  <p className="mt-2 line-clamp-2 text-[12px] leading-relaxed text-ink-2">
                    {project.description}
                  </p>
                ) : null}

                <div className="mt-3">
                  <div className="flex items-center justify-between text-[11px] text-ink-3">
                    <span className="figure">
                      {project.taskCounts?.done ?? 0}/{total} done
                    </span>
                    <span className="figure">{donePercent}%</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--surface-3)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${donePercent}%`, background: 'var(--green)' }}
                    />
                  </div>
                </div>

                <div className="mt-3 flex items-center gap-2">
                  {project.lead ? (
                    <>
                      <Avatar name={project.lead.name} hue={project.lead.avatarHue} size={20} />
                      <span className="text-[12px] text-ink-2">{project.lead.name}</span>
                    </>
                  ) : (
                    <span className="text-[12px] text-ink-3">No lead</span>
                  )}
                  <span className="ml-auto">
                    <PriorityBadge priority={project.priority} />
                  </span>
                </div>

                {project.endDate ? (
                  <p className="mt-2 text-[11px] text-ink-3">Ends {formatDate(project.endDate)}</p>
                ) : null}
              </Link>
            );
          })}
        </div>
      )}

      {creating ? (
        <CreateProjectModal
          onClose={() => setCreating(false)}
          onCreated={(project) => success(`${project.key} created`)}
        />
      ) : null}
    </div>
  );
}

function CreateProjectModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (project: Project) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [leadId, setLeadId] = useState('');
  const [priority, setPriority] = useState('MEDIUM');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { data: people } = useQuery({
    queryKey: ['team', 'options'],
    queryFn: () => api<TeamMemberSummary[]>('/team'),
  });

  // The key is suggested from the name — initials for multi-word names, the
  // first letters otherwise — until the user types their own.
  const suggestKey = (value: string) => {
    const words = value.trim().split(/\s+/).filter(Boolean);
    const suggestion =
      words.length > 1
        ? words.slice(0, 4).map((word) => word[0]).join('')
        : words[0]?.slice(0, 4) ?? '';
    return suggestion.toUpperCase().replace(/[^A-Z0-9]/g, '');
  };

  const create = useMutation({
    mutationFn: () =>
      api<Project>('/projects', {
        method: 'POST',
        body: {
          name: name.trim(),
          key: key.toUpperCase(),
          description: description.trim() || undefined,
          leadId: leadId || undefined,
          priority,
          startDate: startDate ? new Date(startDate).toISOString() : undefined,
          endDate: endDate ? new Date(endDate).toISOString() : undefined,
        },
      }),
    onSuccess: (project) => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      onCreated(project);
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not create the project'),
  });

  const valid = name.trim().length > 1 && /^[A-Z][A-Z0-9]{1,9}$/.test(key.toUpperCase());

  return (
    <Modal
      title="New project"
      subtitle="The key becomes the prefix on every issue — pick one you can say out loud."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!valid || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? 'Creating…' : 'Create project'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}

        <Field label="Name" required>
          <input
            className="input"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (!keyTouched) setKey(suggestKey(event.target.value));
            }}
            placeholder="FNP Campaign Automation"
          />
        </Field>

        <Field label="Key" required hint="2–10 characters. Issues will read like FNP-101.">
          <input
            className="input font-mono uppercase"
            value={key}
            onChange={(event) => {
              setKeyTouched(true);
              setKey(event.target.value.toUpperCase());
            }}
            maxLength={10}
          />
        </Field>

        <Field label="Description">
          <textarea
            className="textarea"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What this project delivers, and for whom."
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Lead">
            <select className="select" value={leadId} onChange={(event) => setLeadId(event.target.value)}>
              <option value="">Unassigned</option>
              {(people ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select className="select" value={priority} onChange={(event) => setPriority(event.target.value)}>
              {['HIGHEST', 'HIGH', 'MEDIUM', 'LOW', 'LOWEST'].map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Start date">
            <input type="date" className="input" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
          </Field>
          <Field label="End date">
            <input type="date" className="input" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
