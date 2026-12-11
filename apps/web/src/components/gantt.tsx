'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PlanRow } from '@/lib/types';

const DAY = 86_400_000;

/**
 * The Gantt chart.
 *
 * Drawn with plain divs on a day grid rather than a charting library, because
 * the hard parts here are not rendering — they are the dependency arrows, the
 * baseline ghost that shows slippage, and keeping the row list and the timeline
 * scrolled together. A library would solve none of those and would still have
 * to be styled to match.
 *
 * Bars are dragged to move and edged to resize. Every drag is snapped to a
 * whole day: an hour-level Gantt implies a precision nobody planning in days
 * actually has.
 */
export function Gantt({
  rows,
  windowStart,
  windowEnd,
  editable,
  onReschedule,
  onSelect,
  selectedId,
}: {
  rows: PlanRow[];
  windowStart: Date;
  windowEnd: Date;
  editable: boolean;
  onReschedule: (id: string, startDate: Date, dueDate: Date) => void;
  onSelect?: (row: PlanRow) => void;
  selectedId?: string | null;
}) {
  const [dayWidth, setDayWidth] = useState(28);
  const [drag, setDrag] = useState<{
    id: string;
    mode: 'move' | 'start' | 'end';
    originX: number;
    offsetDays: number;
  } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // A whole number of days, padded so bars never touch the edges.
  const { start, days } = useMemo(() => {
    const from = startOfDay(new Date(windowStart.getTime() - 2 * DAY));
    const to = startOfDay(new Date(windowEnd.getTime() + 2 * DAY));
    return { start: from, days: Math.max(14, Math.ceil((to.getTime() - from.getTime()) / DAY)) };
  }, [windowStart, windowEnd]);

  const xFor = (date: Date) => Math.round(((startOfDay(date).getTime() - start.getTime()) / DAY) * dayWidth);
  const widthFor = (from: Date, to: Date) =>
    Math.max(dayWidth, Math.round(((startOfDay(to).getTime() - startOfDay(from).getTime()) / DAY + 1) * dayWidth));

  const rowY = (index: number) => index * 34 + 8;
  const indexOf = (id: string) => rows.findIndex((row) => row.id === id);

  // Open on today rather than on the earliest date in the plan. A project that
  // started in March would otherwise show three months of finished work and
  // none of the week the reader came to look at.
  const centred = useRef(false);
  useEffect(() => {
    if (centred.current || !scrollRef.current || rows.length === 0) return;
    scrollRef.current.scrollLeft = Math.max(0, xFor(new Date()) - 180);
    centred.current = true;
    // xFor depends on start and dayWidth, both stable on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.length, start]);

  const months = useMemo(() => {
    const out: { label: string; offset: number; width: number }[] = [];
    for (let i = 0; i < days; i += 1) {
      const date = new Date(start.getTime() + i * DAY);
      const label = date.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
      const last = out[out.length - 1];
      if (last?.label === label) last.width += dayWidth;
      else out.push({ label, offset: i * dayWidth, width: dayWidth });
    }
    return out;
  }, [start, days, dayWidth]);

  const onPointerMove = (event: React.PointerEvent) => {
    if (!drag) return;
    const deltaDays = Math.round((event.clientX - drag.originX) / dayWidth);
    if (deltaDays === drag.offsetDays) return;
    setDrag({ ...drag, offsetDays: deltaDays });
  };

  const commit = () => {
    if (!drag || drag.offsetDays === 0) return setDrag(null);
    const row = rows.find((item) => item.id === drag.id);
    if (!row?.startDate || !row.dueDate) return setDrag(null);

    const shift = drag.offsetDays * DAY;
    const nextStart =
      drag.mode === 'end' ? new Date(row.startDate) : new Date(new Date(row.startDate).getTime() + shift);
    const nextEnd =
      drag.mode === 'start' ? new Date(row.dueDate) : new Date(new Date(row.dueDate).getTime() + shift);

    if (nextEnd >= nextStart) onReschedule(drag.id, nextStart, nextEnd);
    setDrag(null);
  };

  const previewShift = (row: PlanRow, edge: 'start' | 'end'): number => {
    if (!drag || drag.id !== row.id) return 0;
    if (drag.mode === 'move') return drag.offsetDays;
    return drag.mode === edge ? drag.offsetDays : 0;
  };

  return (
    <section aria-label="Timeline" className="card min-w-0 overflow-hidden rounded-2xl">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <h2 className="text-base font-semibold">Timeline</h2>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 rounded-md bg-surface-2 px-2 py-1">
            <span className="text-[11px] font-medium text-ink-2">Zoom</span>
            <input
              type="range"
              min={14}
              max={56}
              value={dayWidth}
              onChange={(event) => setDayWidth(Number(event.target.value))}
              className="w-[clamp(50px,12vw,90px)] accent-accent"
              aria-label="Zoom"
            />
          </label>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const today = scrollRef.current;
              if (today) today.scrollLeft = Math.max(0, xFor(new Date()) - 200);
            }}
          >
            Today
          </button>
        </div>
      </div>

      <div className="flex">
        {/* The row labels stay put while the timeline scrolls. */}
        <div className="w-[clamp(94px,28%,260px)] shrink-0 border-r">
          <div className="h-[42px] border-b bg-surface-2" />
          {rows.map((row, index) => (
            <div
              key={row.id}
              className={clsx(
                'flex h-[34px] min-w-0 items-center gap-1.5 overflow-hidden border-b px-1.5 text-[12px] sm:px-2.5',
                selectedId === row.id && 'bg-surface-2',
              )}
              onClick={() => onSelect?.(row)}
              style={{ cursor: onSelect ? 'pointer' : undefined }}
            >
              <Link
                href={`/tasks/${row.key}`}
                className="issue-key shrink-0 hover:underline"
                onClick={(event) => event.stopPropagation()}
              >
                {row.key}
              </Link>
              <span className="truncate" title={row.title}>
                {row.title}
              </span>
              {row.dependsOn.length > 0 ? (
                <span className="ml-auto shrink-0 text-[10px] text-ink-3" title="Has dependencies">
                  ⇤{row.dependsOn.length}
                </span>
              ) : null}
            </div>
          ))}
        </div>

        <div
          ref={scrollRef}
          className="min-w-0 flex-1 overflow-x-auto overscroll-x-contain"
          tabIndex={0}
          role="region"
          aria-label="Timeline dates"
          onPointerMove={onPointerMove}
          onPointerUp={commit}
          onPointerLeave={() => drag && commit()}
        >
          <div style={{ width: days * dayWidth, minWidth: '100%', position: 'relative' }}>
            <div className="sticky top-0 z-10 h-[42px] border-b bg-surface-2">
              <div className="relative h-[21px]">
                {months.map((month) => (
                  <span
                    key={month.label + month.offset}
                    className="label absolute top-1 whitespace-nowrap px-1"
                    style={{ left: month.offset }}
                  >
                    {month.label}
                  </span>
                ))}
              </div>
              <div className="relative h-[21px]">
                {Array.from({ length: days }).map((_, index) => {
                  const date = new Date(start.getTime() + index * DAY);
                  if (dayWidth < 22 && date.getUTCDate() % 2 === 0) return null;
                  return (
                    <span
                      key={index}
                      className="figure absolute top-0.5 text-center text-[9px] text-ink-3"
                      style={{ left: index * dayWidth, width: dayWidth }}
                    >
                      {date.getUTCDate()}
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="relative" style={{ height: rows.length * 34 + 16 }}>
              {/* Weekend shading and the day grid. */}
              {Array.from({ length: days }).map((_, index) => {
                const date = new Date(start.getTime() + index * DAY);
                const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
                return (
                  <div
                    key={index}
                    className="absolute top-0 h-full border-r"
                    style={{
                      left: index * dayWidth,
                      width: dayWidth,
                      background: weekend ? 'var(--surface-2)' : undefined,
                    }}
                  />
                );
              })}

              {/* Today. The one line everybody looks for first. */}
              <div
                className="absolute top-0 z-20 h-full"
                style={{ left: xFor(new Date()), width: 2, background: 'var(--red)', opacity: 0.7 }}
                title="Today"
              />

              {/* Dependency arrows, drawn behind the bars. */}
              <svg className="absolute inset-0 h-full w-full" style={{ pointerEvents: 'none' }}>
                {rows.flatMap((row, index) =>
                  row.dependsOn.map((edge) => {
                    const fromIndex = indexOf(edge.predecessor.id);
                    if (fromIndex < 0 || !edge.predecessor.dueDate || !row.startDate) return null;

                    const x1 = xFor(new Date(edge.predecessor.dueDate)) + dayWidth;
                    const y1 = rowY(fromIndex) + 9;
                    const x2 = xFor(new Date(row.startDate));
                    const y2 = rowY(index) + 9;
                    const mid = x2 - 8;

                    return (
                      <g key={edge.id}>
                        <path
                          d={`M ${x1} ${y1} H ${Math.max(mid, x1 + 6)} V ${y2} H ${x2}`}
                          fill="none"
                          stroke={edge.breached ? 'var(--red)' : 'var(--line-strong)'}
                          strokeWidth="1.5"
                          strokeDasharray={edge.breached ? '4 3' : undefined}
                        />
                        <path
                          d={`M ${x2} ${y2} l -5 -3 v 6 z`}
                          fill={edge.breached ? 'var(--red)' : 'var(--line-strong)'}
                        />
                      </g>
                    );
                  }),
                )}
              </svg>

              {rows.map((row, index) => {
                if (!row.startDate || !row.dueDate) {
                  return (
                    <div
                      key={row.id}
                      className="absolute flex items-center text-[10px] text-ink-3"
                      style={{ top: rowY(index), left: xFor(new Date()) + 6, height: 18 }}
                    >
                      not scheduled
                    </div>
                  );
                }

                const startDate = new Date(row.startDate);
                const dueDate = new Date(row.dueDate);
                const left = xFor(startDate) + previewShift(row, 'start') * dayWidth;
                const right = xFor(dueDate) + dayWidth + previewShift(row, 'end') * dayWidth;
                const width = Math.max(dayWidth * 0.6, right - left);

                const done = row.status.category === 'DONE';
                const colour = done
                  ? 'var(--green)'
                  : row.isLate
                    ? 'var(--red)'
                    : row.status.category === 'IN_PROGRESS'
                      ? 'var(--accent)'
                      : 'var(--line-strong)';

                return (
                  <div key={row.id}>
                    {/* The baseline, when the row has moved: a faint ghost of
                        where it was first committed to finish. */}
                    {row.baselineDueDate && row.slipDays !== 0 ? (
                      <div
                        className="absolute rounded"
                        style={{
                          top: rowY(index) + 4,
                          left,
                          width: Math.max(
                            dayWidth * 0.6,
                            xFor(new Date(row.baselineDueDate)) + dayWidth - left,
                          ),
                          height: 10,
                          border: '1px dashed var(--line-strong)',
                          opacity: 0.8,
                        }}
                        title={`Baseline: ${new Date(row.baselineDueDate).toDateString()}`}
                      />
                    ) : null}

                    <div
                      className="absolute flex items-center rounded"
                      style={{
                        top: rowY(index),
                        left,
                        width,
                        height: 18,
                        background: colour,
                        opacity: done ? 0.55 : 1,
                        cursor: editable ? 'grab' : 'pointer',
                        outline: selectedId === row.id ? '2px solid var(--ink)' : undefined,
                        outlineOffset: 1,
                      }}
                      title={`${row.key} · ${startDate.toDateString()} → ${dueDate.toDateString()} · ${
                        row.durationDays ?? '?'
                      } day(s)${row.slipDays > 0 ? ` · ${row.slipDays} day slip` : ''}`}
                      onClick={() => onSelect?.(row)}
                      onPointerDown={(event) => {
                        if (!editable) return;
                        (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
                        setDrag({ id: row.id, mode: 'move', originX: event.clientX, offsetDays: 0 });
                      }}
                    >
                      {editable ? (
                        <>
                          <span
                            className="h-full w-1.5 shrink-0 rounded-l"
                            style={{ cursor: 'ew-resize', background: 'rgba(0,0,0,0.18)' }}
                            onPointerDown={(event) => {
                              event.stopPropagation();
                              (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
                              setDrag({ id: row.id, mode: 'start', originX: event.clientX, offsetDays: 0 });
                            }}
                          />
                          <span className="flex-1" />
                          <span
                            className="h-full w-1.5 shrink-0 rounded-r"
                            style={{ cursor: 'ew-resize', background: 'rgba(0,0,0,0.18)' }}
                            onPointerDown={(event) => {
                              event.stopPropagation();
                              (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
                              setDrag({ id: row.id, mode: 'end', originX: event.clientX, offsetDays: 0 });
                            }}
                          />
                        </>
                      ) : null}
                    </div>

                    {width > 52 ? (
                      <span
                        className="figure pointer-events-none absolute text-[10px] font-medium"
                        style={{ top: rowY(index) + 2, left: left + 8, color: 'white' }}
                      >
                        {row.durationDays ?? ''}d
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setUTCHours(0, 0, 0, 0);
  return copy;
}
