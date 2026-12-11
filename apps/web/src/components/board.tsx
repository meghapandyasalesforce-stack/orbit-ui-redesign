'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { formatDate, isOverdue, relative } from '@/lib/format';
import type { Board, Task } from '@/lib/types';
import { Avatar, LabelChip, PriorityBadge, TypeIcon } from './ui';

/**
 * The board.
 *
 * Drag and drop is native HTML5 rather than a library — the interaction is one
 * drop target per column with an insertion point, and pulling in a drag engine
 * for that is weight the page pays for on every load.
 *
 * The move is optimistic: the card lands where it was dropped immediately and
 * only snaps back if the API refuses. A board that pauses on every drag makes
 * stand-up feel like filling in a form.
 */
export function KanbanBoard({
  board,
  canMove,
  onOpenTask,
  filter,
}: {
  board: Board;
  canMove: boolean;
  onOpenTask?: (task: Task) => void;
  filter?: ReactNode;
}) {
  const queryClient = useQueryClient();
  const [dragging, setDragging] = useState<Task | null>(null);
  const [overColumn, setOverColumn] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const boardId = useId();
  const boardViewport = useRef<HTMLDivElement>(null);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const viewport = boardViewport.current;
    if (!viewport) return;

    const updateEdges = () => {
      const left = viewport.scrollLeft > 1;
      const right = viewport.scrollWidth - viewport.clientWidth - viewport.scrollLeft > 1;
      setScrollEdges((current) => current.left === left && current.right === right ? current : { left, right });
    };

    updateEdges();
    const observer = new ResizeObserver(updateEdges);
    observer.observe(viewport);
    viewport.addEventListener('scroll', updateEdges, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', updateEdges);
    };
  }, [board.columns.length]);

  const scrollColumns = (direction: number) => {
    const viewport = boardViewport.current;
    if (!viewport) return;
    viewport.scrollBy({ left: direction * viewport.clientWidth * 0.8 });
  };

  const move = useMutation({
    mutationFn: (input: { id: string; statusId: string; afterId?: string; beforeId?: string }) =>
      api<Task>(`/tasks/${input.id}/move`, {
        method: 'PATCH',
        body: { statusId: input.statusId, afterId: input.afterId, beforeId: input.beforeId },
      }),
    onError: () => setError('That move did not stick — refreshing the board'),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['board'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  const drop = (statusId: string, beforeTaskId?: string) => {
    if (!dragging || !canMove) return;
    const column = board.columns.find((c) => c.status.id === statusId);
    const ordered = column?.tasks.filter((t) => t.id !== dragging.id) ?? [];
    const index = beforeTaskId ? ordered.findIndex((t) => t.id === beforeTaskId) : ordered.length;
    const after = index > 0 ? ordered[index - 1] : undefined;
    const before = index >= 0 && index < ordered.length ? ordered[index] : undefined;

    move.mutate({ id: dragging.id, statusId, afterId: after?.id, beforeId: before?.id });
    setDragging(null);
    setOverColumn(null);
  };

  return (
    <div>
      {error ? (
        <p className="mb-2 text-[12px]" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      ) : null}

      {filter || scrollEdges.left || scrollEdges.right ? (
        <div className="board-toolbar">
          {filter}
          {scrollEdges.left || scrollEdges.right ? (
            <div className="board-navigation" role="group" aria-label="Browse board columns">
              <button type="button" className="btn btn-sm" aria-label="Scroll board left" aria-controls={boardId} disabled={!scrollEdges.left} onClick={() => scrollColumns(-1)}>
                <span aria-hidden="true">←</span>
              </button>
              <button type="button" className="btn btn-sm" aria-label="Scroll board right" aria-controls={boardId} disabled={!scrollEdges.right} onClick={() => scrollColumns(1)}>
                <span aria-hidden="true">→</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      <div
        id={boardId}
        ref={boardViewport}
        className="board"
        role="region"
        aria-label="Board columns"
        tabIndex={scrollEdges.left || scrollEdges.right ? 0 : undefined}
      >
        {board.columns.map((column) => (
          <div
            key={column.status.id}
            className={clsx('board-column', overColumn === column.status.id && 'drop-target')}
            onDragOver={(event) => {
              if (!dragging) return;
              event.preventDefault();
              setOverColumn(column.status.id);
            }}
            onDragLeave={() => setOverColumn((current) => (current === column.status.id ? null : current))}
            onDrop={() => drop(column.status.id)}
          >
            <div className="mb-2 flex items-center justify-between px-1.5 pt-1">
              <span className="badge" style={{ background: `${column.status.color}1f`, color: column.status.color }}>
                {column.status.name}
              </span>
              <span className="figure text-[11px] text-ink-3">
                {column.count}
                {column.points > 0 ? ` · ${column.points}p` : ''}
              </span>
            </div>

            <div className="board-cards">
              {column.tasks.map((task) => (
                <div
                  key={task.id}
                  draggable={canMove}
                  onDragStart={() => setDragging(task)}
                  onDragEnd={() => {
                    setDragging(null);
                    setOverColumn(null);
                  }}
                  onDrop={(event) => {
                    event.stopPropagation();
                    drop(column.status.id, task.id);
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  className={clsx(dragging?.id === task.id && 'dragging')}
                >
                  <TaskCard task={task} onOpen={onOpenTask} />
                </div>
              ))}

              {column.tasks.length === 0 ? (
                <p className="px-2 py-6 text-center text-[12px] text-ink-3">Nothing here</p>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TaskCard({ task, onOpen }: { task: Task; onOpen?: (task: Task) => void }) {
  const overdue = isOverdue(task.dueDate, task.status.category);
  const body = (
    <div className="card px-2.5 py-2 hover:border-[var(--line-strong)]" style={{ cursor: 'pointer' }}>
      <div className="flex items-start gap-1.5">
        <TypeIcon type={task.type} />
        <p className="flex-1 text-[13px] leading-snug">{task.title}</p>
      </div>

      {task.labels.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {task.labels.slice(0, 3).map((label) => (
            <LabelChip key={label.id} name={label.name} color={label.color} />
          ))}
        </div>
      ) : null}

      <div className="mt-2 flex items-center gap-2">
        <span className="issue-key">{task.key}</span>
        <PriorityBadge priority={task.priority} />
        {task.storyPoints ? (
          <span className="figure text-[11px] text-ink-3">{task.storyPoints}p</span>
        ) : null}

        <span className="ml-auto flex items-center gap-1.5">
          {task._count && task._count.communications > 0 ? (
            <span className="figure text-[11px] text-ink-3" title="Messages sent from this task">
              ✉{task._count.communications}
            </span>
          ) : null}
          {task._count && task._count.comments > 0 ? (
            <span className="figure text-[11px] text-ink-3" title="Comments">
              ✎{task._count.comments}
            </span>
          ) : null}
          {task.assignee ? (
            <Avatar name={task.assignee.name} hue={task.assignee.avatarHue} size={20} />
          ) : (
            <span
              className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-dashed text-[10px] text-ink-3"
              title="Unassigned"
            >
              ?
            </span>
          )}
        </span>
      </div>

      {task.dueDate ? (
        <p
          className="mt-1.5 text-[11px]"
          style={{ color: overdue ? 'var(--red)' : 'var(--ink-3)' }}
          title={formatDate(task.dueDate)}
        >
          {overdue ? 'Overdue ' : 'Due '}
          {relative(task.dueDate)}
        </p>
      ) : null}
    </div>
  );

  if (onOpen) {
    return (
      <div onClick={() => onOpen(task)} role="button">
        {body}
      </div>
    );
  }
  return <Link href={`/tasks/${task.key}`}>{body}</Link>;
}
