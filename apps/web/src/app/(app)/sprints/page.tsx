'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { EmptyState, ErrorNote, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import type { Sprint } from '@/lib/types';
import styles from './sprints.module.css';

const states = [
  { key: 'ACTIVE', label: 'Active' },
  { key: 'PLANNED', label: 'Planned' },
  { key: 'COMPLETED', label: 'Completed' },
] as const;

export default function SprintsPage() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['sprints', 'all'],
    queryFn: () => api<Sprint[]>('/sprints'),
  });

  const groups = states.map(({ key, label }) => ({
    key,
    label,
    sprints: (data ?? []).filter((sprint) => sprint.state === key),
  }));

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div>
          <h1>Sprints</h1>
          <p>Track sprints across projects and manage them from their project boards.</p>
        </div>

        {data?.length ? (
          <dl className={styles.summary} aria-label="Sprint totals">
            {groups.map(({ key, label, sprints }) => (
              <div key={key} data-state={key}>
                <dt>{label}</dt>
                <dd>{sprints.length}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </header>

      {isLoading ? (
        <Loading rows={5} />
      ) : isError ? (
        <ErrorNote message="Could not load sprints." />
      ) : !data?.length ? (
        <EmptyState
          title="No sprints yet"
          hint="Open a project board to create its first sprint."
          action={<Link href="/projects" className="btn btn-primary">Go to projects</Link>}
        />
      ) : (
        <div className={styles.columns}>
          {groups.filter(({ sprints }) => sprints.length).map(({ key, label, sprints }) => (
            <section key={key} className={styles.lane} data-state={key} aria-labelledby={`sprints-${key}`}>
              <header>
                <h2 id={`sprints-${key}`}>{label}</h2>
                <span>{sprints.length}</span>
              </header>
              <ul className={styles.cards}>
                {sprints.map((sprint) => (
                  <li key={sprint.id}><SprintCard sprint={sprint} /></li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function SprintCard({ sprint }: { sprint: Sprint }) {
  const done = sprint.completedPoints ?? 0;
  const total = sprint.totalPoints ?? 0;
  const percent = total > 0 ? Math.min(100, (done / total) * 100) : 0;
  const href = sprint.project?.id ? `/projects/${sprint.project.id}?tab=sprints` : '/projects';

  return (
    <Link href={href} className={styles.card}>
      {sprint.project ? (
        <p className={styles.project}>
          <span>{sprint.project.key}</span>
          <span>{sprint.project.name}</span>
        </p>
      ) : null}
      <div className={styles.cardMain}>
        <div>
          <h3>{sprint.name}</h3>
          {sprint.goal ? <p className={styles.goal}>{sprint.goal}</p> : null}
        </div>
        {total > 0 ? (
          <span className={styles.ring} aria-hidden="true" style={{ background: `conic-gradient(var(--status) ${percent}%, var(--surface-3) 0)` }}>
            <span>{Math.round(percent)}%</span>
          </span>
        ) : null}
      </div>
      <div className={styles.progressBlock}>
        <p><span>{formatDate(sprint.startDate)} → {formatDate(sprint.endDate)}</span><strong>{done}/{total} pts</strong></p>
        <span className={styles.track} aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
      </div>
      <div className={styles.cardFooter}>
        {sprint.project?.id ? 'Open project board' : 'View projects'}
        <span aria-hidden="true" className={styles.arrow} />
      </div>
    </Link>
  );
}
