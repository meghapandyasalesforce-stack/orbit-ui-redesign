'use client';

import Link from 'next/link';
import { isOverdue, relative } from '@/lib/format';
import type { Task } from '@/lib/types';
import { Avatar, EmptyState, PriorityBadge, StatusBadge, TypeIcon } from './ui';

/** The list view of issues, shared by Tasks, My Work and any filtered view. */
export function TaskTable({
  tasks,
  emptyTitle = 'Nothing here',
  emptyHint,
  showProject = true,
  className,
}: {
  tasks: Task[];
  emptyTitle?: string;
  emptyHint?: string;
  showProject?: boolean;
  className?: string;
}) {
  if (tasks.length === 0) return <EmptyState title={emptyTitle} hint={emptyHint} />;

  return (
    <div className={`card overflow-x-auto ${className ?? ''}`}>
      <table className="table">
        <thead>
          <tr>
            <th style={{ width: 30 }} />
            <th style={{ width: 92 }}>Key</th>
            <th>Title</th>
            {showProject ? <th style={{ width: 90 }}>Project</th> : null}
            <th style={{ width: 120 }}>Status</th>
            <th style={{ width: 104 }}>Priority</th>
            <th style={{ width: 96 }}>Due</th>
            <th style={{ width: 44 }} />
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => (
            <tr key={task.id}>
              <td>
                <TypeIcon type={task.type} />
              </td>
              <td>
                <Link href={`/tasks/${task.key}`} className="issue-key hover:underline">
                  {task.key}
                </Link>
              </td>
              <td>
                <Link href={`/tasks/${task.key}`} className="hover:underline">
                  {task.title}
                </Link>
                {task.labels.length > 0 ? (
                  <span className="ml-2 inline-flex gap-1">
                    {task.labels.slice(0, 2).map((label) => (
                      <span key={label.id} className="badge" style={{ background: `${label.color}1a`, color: label.color }}>
                        {label.name}
                      </span>
                    ))}
                  </span>
                ) : null}
              </td>
              {showProject ? (
                <td>
                  <Link href={`/projects/${task.project.id}`} className="issue-key hover:underline">
                    {task.project.key}
                  </Link>
                </td>
              ) : null}
              <td>
                <StatusBadge name={task.status.name} category={task.status.category} />
              </td>
              <td>
                <PriorityBadge priority={task.priority} />
              </td>
              <td>
                {task.dueDate ? (
                  <span
                    className="text-[12px]"
                    style={{
                      color: isOverdue(task.dueDate, task.status.category) ? 'var(--red)' : 'var(--ink-2)',
                    }}
                  >
                    {relative(task.dueDate)}
                  </span>
                ) : (
                  <span className="text-ink-3">—</span>
                )}
              </td>
              <td>
                {task.assignee ? (
                  <Avatar name={task.assignee.name} hue={task.assignee.avatarHue} size={22} />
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
    </div>
  );
}
