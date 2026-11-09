'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { EmptyState, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import type { Sprint } from '@/lib/types';

const STATE_TONE: Record<string, { bg: string; color: string }> = {
  PLANNED: { bg: 'var(--surface-3)', color: 'var(--ink-2)' },
  ACTIVE: { bg: 'var(--green-soft)', color: 'var(--green)' },
  COMPLETED: { bg: 'var(--blue-soft)', color: 'var(--blue)' },
};

export default function SprintsPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['sprints', 'all'],
    queryFn: () => api<Sprint[]>('/sprints'),
  });

  if (isLoading) return <Loading rows={5} />;

  const grouped = {
    ACTIVE: (data ?? []).filter((sprint) => sprint.state === 'ACTIVE'),
    PLANNED: (data ?? []).filter((sprint) => sprint.state === 'PLANNED'),
    COMPLETED: (data ?? []).filter((sprint) => sprint.state === 'COMPLETED'),
  };

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="text-[20px] font-semibold">Sprints</h1>
        <p className="mt-0.5 text-[13px] text-ink-3">Across every project. Manage a sprint from its project board.</p>
      </header>

      {(data ?? []).length === 0 ? (
        /*
         * Every group renders null when empty, so with no sprints at all this
         * page was a heading and nothing else — indistinguishable from a page
         * that failed to load.
         */
        <EmptyState
          title="No sprints yet"
          hint="Sprints are created on a project's board, where you can see the backlog you are pulling from. A sprint needs a project first."
          action={
            <Link href="/projects" className="btn btn-primary">
              Go to projects
            </Link>
          }
        />
      ) : null}

      {(['ACTIVE', 'PLANNED', 'COMPLETED'] as const).map((state) =>
        grouped[state].length === 0 ? null : (
          <section key={state}>
            <h2 className="label mb-2">{state}</h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {grouped[state].map((sprint) => {
                const tone = STATE_TONE[sprint.state];
                const done = sprint.completedPoints ?? 0;
                const total = sprint.totalPoints ?? 0;
                return (
                  <Link
                    key={sprint.id}
                    href={`/projects/${sprint.project?.id}?tab=sprints`}
                    className="card p-3.5 hover:border-[var(--line-strong)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="issue-key">{sprint.project?.key}</span>
                        <p className="mt-0.5 text-[14px] font-medium">{sprint.name}</p>
                      </div>
                      <span className="badge" style={{ background: tone.bg, color: tone.color }}>
                        {sprint.state}
                      </span>
                    </div>
                    {sprint.goal ? (
                      <p className="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-ink-2">{sprint.goal}</p>
                    ) : null}
                    <div className="mt-2.5 flex items-center justify-between text-[11px] text-ink-3">
                      <span>
                        {formatDate(sprint.startDate)} → {formatDate(sprint.endDate)}
                      </span>
                      <span className="figure">
                        {done}/{total} pts
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--surface-3)' }}>
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${total === 0 ? 0 : (done / total) * 100}%`, background: 'var(--green)' }}
                      />
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        ),
      )}
    </div>
  );
}
