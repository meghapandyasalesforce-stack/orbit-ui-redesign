'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { formatDateTime, relative } from '@/lib/format';
import type { ActivityEvent } from '@/lib/types';
import { Avatar } from './ui';

const DOT_COLOR: Record<string, string> = {
  'task.created': 'var(--ink-3)',
  'task.status': 'var(--blue)',
  'task.assigned': 'var(--violet)',
  'task.priority': 'var(--amber)',
  'task.due_date': 'var(--amber)',
  'comment.added': 'var(--ink-3)',
  'comms.sent': 'var(--accent)',
  'comms.delivered': 'var(--green)',
  'comms.failed': 'var(--red)',
};

/**
 * Everything that happened to this task, including the messages that went out
 * from it. One list, because the question a user is really asking — "what has
 * happened here?" — does not separate a status change from an email.
 */
export function TaskTimeline({ taskKey }: { taskKey: string }) {
  const { data: events } = useQuery({
    queryKey: ['activity', taskKey],
    queryFn: () => api<ActivityEvent[]>(`/tasks/${taskKey}/activity`),
  });

  if (!events || events.length === 0) return null;

  return (
    <section className="card p-4">
      <h2 className="label mb-3">Activity</h2>
      <ol className="flex flex-col gap-0">
        {events.map((event, index) => (
          <li key={event.id} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span
                className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                style={{ background: DOT_COLOR[event.type] ?? 'var(--line-strong)' }}
              />
              {index < events.length - 1 ? (
                <span className="w-px flex-1" style={{ background: 'var(--line)' }} />
              ) : null}
            </div>
            <div className="flex-1 pb-3.5">
              <p className="text-[13px]">
                {event.actor ? (
                  <span className="mr-1.5 inline-flex translate-y-1 items-center">
                    <Avatar name={event.actor.name} hue={event.actor.avatarHue} size={18} />
                  </span>
                ) : null}
                <span className="font-medium">{event.actor?.name ?? 'System'}</span>{' '}
                <span className="text-ink-2">{event.summary}</span>
              </p>
              <p className="mt-0.5 text-[11px] text-ink-3" title={formatDateTime(event.createdAt)}>
                {relative(event.createdAt)}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
