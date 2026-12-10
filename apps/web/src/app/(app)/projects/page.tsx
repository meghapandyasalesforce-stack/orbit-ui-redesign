'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDate } from '@/lib/format';
import type { Page, Project, TeamMemberSummary } from '@/lib/types';
import { Avatar, EmptyState, ErrorNote, Field, Loading, Modal, PriorityBadge, useToast } from '@/components/ui';
import styles from './projects.module.css';

const STATUS_TONE: Record<string, { bg: string; color: string }> = {
  PLANNING: { bg: 'var(--blue-soft)', color: 'var(--blue)' },
  ACTIVE: { bg: 'var(--green-soft)', color: 'var(--green)' },
  ON_HOLD: { bg: 'var(--amber-soft)', color: 'var(--amber)' },
  COMPLETED: { bg: 'var(--surface-3)', color: 'var(--ink-2)' },
  ARCHIVED: { bg: 'var(--surface-3)', color: 'var(--ink-3)' },
};

const QUICK_STATUSES = [
  { value: '', label: 'All' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'PLANNING', label: 'Planning' },
] as const;

function projectProgress(project: Project) {
  const done = project.taskCounts?.done ?? 0;
  const total = done + (project.taskCounts?.open ?? 0);
  return { done, total, percent: total ? Math.round((done / total) * 100) : 0 };
}

export default function ProjectsPage() {
  const { can } = useAuthStore();
  const { toast, success } = useToast();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const filtered = Boolean(status || search.trim());

  const portfolioQuery = useQuery({
    queryKey: ['projects', '', ''],
    queryFn: () => api<Page<Project>>('/projects', { query: { limit: 100 } }),
  });
  const filteredQuery = useQuery({
    queryKey: ['projects', status, search],
    queryFn: () => api<Page<Project>>('/projects', {
      query: { status: status || undefined, search: search || undefined, limit: 100 },
    }),
    enabled: filtered,
  });
  const { data, isLoading, isError } = filtered ? filteredQuery : portfolioQuery;

  const portfolio = portfolioQuery.data;
  const projects = portfolio?.items ?? [];
  const active = projects.filter((project) => project.status === 'ACTIVE').length;
  const planning = projects.filter((project) => project.status === 'PLANNING').length;
  const totalTasks = projects.reduce((total, project) => total + projectProgress(project).total, 0);
  const doneTasks = projects.reduce((total, project) => total + projectProgress(project).done, 0);
  const completion = totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0;
  const today = new Date().toISOString().slice(0, 10);
  const scheduled = projects
    .filter((project): project is Project & { endDate: string } => project.endDate !== null)
    .sort((a, b) => a.endDate.localeCompare(b.endDate));
  const upcoming = scheduled.filter((project) => project.endDate.slice(0, 10) >= today
    && project.status !== 'COMPLETED' && project.status !== 'ARCHIVED');
  const timeline = [
    ...scheduled,
    ...projects.filter((project) => project.status === 'PLANNING' && !project.endDate),
  ];
  const withLeads = projects.filter((project) => project.lead)
    .sort((a, b) => projectProgress(b).total - projectProgress(a).total);
  const completePortfolio = portfolio?.total === projects.length;
  const quickCounts = { '': portfolio?.total, ACTIVE: active, PLANNING: planning };

  return (
    <div className={styles.page}>
      {toast}
      <header className={styles.hero}>
        <div className={styles.heroTop}>
          <div>
            <p className={styles.eyebrow}>Delivery portfolio</p>
            <h1>Projects</h1>
            <p className="mt-1 text-sm text-ink-2">Every project owns its issue-key prefix and its board.</p>
          </div>
          {can('projects.manage') ? (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              + New project
            </button>
          ) : null}
        </div>

        {portfolio ? (
          <dl className={styles.summary} aria-label="Portfolio overview">
            <div>
              <dt>Total projects</dt>
              <dd><strong>{portfolio.total}</strong>{completePortfolio ? <span>{active} active · {planning} planning</span> : null}</dd>
            </div>
            <div>
              <dt>{completePortfolio ? 'Overall completion' : 'Listed project completion'}</dt>
              <dd><strong>{completion}%</strong><span>{doneTasks}/{totalTasks} tasks done</span></dd>
              <ProgressBar percent={completion} />
            </div>
            <div>
              <dt>{completePortfolio ? 'Upcoming targets' : 'Listed upcoming targets'}</dt>
              <dd><strong>{upcoming.length}</strong><span>{upcoming[0] ? `Next: ${formatDate(upcoming[0].endDate)}` : 'No upcoming dates'}</span></dd>
            </div>
          </dl>
        ) : null}
      </header>

      <section className={styles.filters} aria-label="Project filters">
        <input
          type="search"
          aria-label="Search by project name or key"
          className="input"
          placeholder="Search name or key"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div role="group" aria-label="Common statuses" className={styles.segments}>
          {QUICK_STATUSES.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}>
              {label}{quickCounts[value] !== undefined && (value === '' || completePortfolio) ? ` (${quickCounts[value]})` : ''}
            </button>
          ))}
        </div>
        <select className="select" aria-label="Project status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">Any status</option>
          {Object.keys(STATUS_TONE).map((option) => (
            <option key={option} value={option}>{option.replace('_', ' ')}</option>
          ))}
        </select>
      </section>

      {isLoading ? (
        <Loading />
      ) : isError ? (
        <ErrorNote message="Could not load projects." />
      ) : !data?.items.length ? (
        <EmptyState
          title={filtered ? 'No matching projects' : 'No projects yet'}
          hint={filtered ? 'Try another project name or status.' : 'Create a project to start organizing issues.'}
          action={filtered ? (
            <button type="button" className="btn" onClick={() => { setSearch(''); setStatus(''); }}>Clear filters</button>
          ) : can('projects.manage') ? (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>Create the first project</button>
          ) : null}
        />
      ) : (
        <section aria-label="Projects list" className={styles.cards}>
          {data.items.map((project) => <ProjectCard key={project.id} project={project} />)}
        </section>
      )}

      {timeline.length || withLeads.length ? (
        <div className={styles.panels}>
          {timeline.length ? (
            <section className={styles.panel}>
              <div className={styles.panelHeading}>
                <h2>Delivery timeline</h2>
                <span>{scheduled.length} with target {scheduled.length === 1 ? 'date' : 'dates'}</span>
              </div>
              <ul className={styles.rows}>
                {timeline.map((project) => {
                  const { done, total, percent } = projectProgress(project);
                  return (
                    <li key={project.id} className={styles.timelineRow}>
                      <span className={styles.key}>{project.key}</span>
                      <div>
                        <Link href={`/projects/${project.id}`} className={styles.rowLink}>{project.name}</Link>
                        <p className={styles.rowMeta}>{project.endDate ? formatDate(project.endDate) : 'Planning'} · {done}/{total} done</p>
                      </div>
                      <ProgressBar percent={percent} />
                      <PriorityBadge priority={project.priority} />
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          {withLeads.length ? (
            <section className={styles.panel}>
              <div className={styles.panelHeading}>
                <h2>Project leads</h2>
                <span>{totalTasks} {completePortfolio ? 'total' : 'listed'} tasks</span>
              </div>
              <ul className={styles.rows}>
                {withLeads.map((project) => {
                  const { total } = projectProgress(project);
                  const { lead } = project;
                  return lead ? (
                    <li key={project.id} className={styles.leadRow}>
                      <Avatar name={lead.name} hue={lead.avatarHue} size={28} />
                      <span>{lead.name}</span>
                      <Link href={`/projects/${project.id}`} className={styles.rowLink}>
                        {project.key} · {total} {total === 1 ? 'task' : 'tasks'}
                      </Link>
                      <ProgressBar percent={totalTasks ? total / totalTasks * 100 : 0} />
                    </li>
                  ) : null;
                })}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}

      {creating ? (
        <CreateProjectModal
          onClose={() => setCreating(false)}
          onCreated={(project) => success(`${project.key} created`)}
        />
      ) : null}
    </div>
  );
}

function ProgressBar({ percent }: { percent: number }) {
  return <span aria-hidden="true" className={styles.progress}><span style={{ width: `${percent}%` }} /></span>;
}

function ProjectCard({ project }: { project: Project }) {
  const { done, total, percent } = projectProgress(project);
  const tone = STATUS_TONE[project.status];

  return (
    <Link href={`/projects/${project.id}`} className={styles.projectCard}>
      <div className={styles.cardTop}>
        <div>
          <span className={styles.key}>{project.key}</span>
          <span className="badge" style={{ background: tone.bg, color: tone.color }}>
            {project.status.replace('_', ' ')}
          </span>
        </div>
        <span className={styles.ring} style={{ background: `conic-gradient(var(--accent) ${percent}%, var(--surface-3) 0)` }} aria-hidden="true">
          <span>{percent}%</span>
        </span>
      </div>
      <h2>{project.name}</h2>
      {project.description ? <p className="mt-1 line-clamp-3 text-sm leading-relaxed text-ink-2">{project.description}</p> : null}
      <div className={styles.cardBottom}>
        <p className={styles.workDone}><span>{done}/{total} done</span><strong>{percent}%</strong></p>
        <ProgressBar percent={percent} />
        <div className={styles.cardFooter}>
          {project.lead ? <Avatar name={project.lead.name} hue={project.lead.avatarHue} size={28} /> : null}
          <span>{project.lead?.name ?? 'No lead'}</span>
          <PriorityBadge priority={project.priority} />
          <span className={styles.arrow} aria-hidden="true" />
        </div>
        {project.endDate ? <p className={styles.rowMeta}>Ends {formatDate(project.endDate)}</p> : null}
      </div>
    </Link>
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

        <Field label="Key" required hint="2–10 characters. Start with a letter and use only letters or numbers.">
          <span className={styles.keyField}>
            <input
              className="input font-mono uppercase"
              value={key}
              onChange={(event) => {
                setKeyTouched(true);
                setKey(event.target.value.toUpperCase());
              }}
              maxLength={10}
            />
            {/^[A-Z][A-Z0-9]{1,9}$/.test(key) ? (
              <span className={styles.keyPreview} aria-hidden="true">{key}-101</span>
            ) : null}
          </span>
        </Field>

        <Field label="Description">
          <textarea
            className="textarea"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What this project delivers, and for whom."
          />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
