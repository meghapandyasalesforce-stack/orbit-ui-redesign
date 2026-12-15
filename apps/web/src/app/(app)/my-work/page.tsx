'use client';

import { useQuery } from '@tanstack/react-query';
import { TaskTable } from '@/components/task-table';
import { ErrorNote, Loading, Tabs } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import type { Page, Task } from '@/lib/types';
import { useState } from 'react';
import styles from './my-work.module.css';

type TabKey = 'open' | 'overdue' | 'today' | 'reported' | 'done';

/**
 * One person's queue. The default tab is open work sorted by due date, because
 * the first question on a Monday is "what is mine and what is late", not "what
 * exists".
 */
export default function MyWorkPage() {
  const { user } = useAuthStore();
  const [tab, setTab] = useState<TabKey>('open');

  const endOfToday = new Date(new Date().setHours(23, 59, 59, 999)).toISOString();

  const queries: Record<TabKey, Record<string, string | boolean | number>> = {
    open: { mine: true, statusCategory: 'TODO', sort: 'dueDate' },
    overdue: { mine: true, overdue: true, sort: 'dueDate' },
    today: { mine: true, dueBefore: endOfToday, sort: 'dueDate' },
    reported: { reporterId: user?.id ?? '', sort: 'updatedAt' },
    done: { mine: true, statusCategory: 'DONE', sort: 'updatedAt' },
  };

  const { data: inProgress } = useQuery({
    queryKey: ['tasks', 'mine', 'in-progress'],
    queryFn: () =>
      api<Page<Task>>('/tasks', { query: { mine: true, statusCategory: 'IN_PROGRESS', limit: 50 } }),
  });

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['tasks', 'mine', tab, user?.id],
    queryFn: () => api<Page<Task>>('/tasks', { query: { ...queries[tab], limit: 100 } }),
  });

  return (
    <div className="flex flex-col gap-4">
      <header className="orbit-page-header flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold md:text-[28px]">My work</h1>
        <p className="mt-0.5 text-[13px] text-ink-3">Everything assigned to you, and everything you raised.</p>
      </header>

      {inProgress && inProgress.items.length > 0 ? (
        <section>
          <h2 className="label mb-2">In progress right now</h2>
          <TaskTable tasks={inProgress.items} className={styles.taskList} />
        </section>
      ) : null}

      <Tabs<TabKey>
        className={styles.filters}
        active={tab}
        onChange={setTab}
        tabs={[
          { key: 'open', label: 'To do' },
          { key: 'today', label: 'Due today' },
          { key: 'overdue', label: 'Overdue' },
          { key: 'reported', label: 'Reported by me' },
          { key: 'done', label: 'Done' },
        ]}
      />

      {isLoading ? (
        <Loading rows={6} />
      ) : isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <ErrorNote message="Could not load your tasks." />
          <button type="button" className="btn btn-sm" onClick={() => void refetch()}>Try again</button>
        </div>
      ) : (
        <TaskTable
          tasks={data?.items ?? []}
          className={styles.taskList}
          emptyTitle={tab === 'overdue' ? 'Nothing overdue' : 'Nothing here'}
          emptyHint={tab === 'overdue' ? 'Every task you own is inside its due date.' : undefined}
        />
      )}
    </div>
  );
}
