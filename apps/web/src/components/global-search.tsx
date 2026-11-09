'use client';

import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface SearchHit {
  type: string;
  id: string;
  title: string;
  subtitle?: string;
  href: string;
  badge?: string;
}

const TYPE_LABEL: Record<string, string> = {
  TASK: 'Task',
  PROJECT: 'Project',
  CONTACT: 'Contact',
  USER: 'Person',
  COMMUNICATION: 'Message',
  TEMPLATE: 'Template',
  COMMENT: 'Comment',
};

const EXAMPLES = ['project:FNP', 'status:IN_PROGRESS', 'assignee:priya', 'type:BUG', 'is:overdue'];

export function GlobalSearch({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [cursor, setCursor] = useState(0);

  // Debounced so a fast typist does not fire a query per keystroke.
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), 180);
    return () => clearTimeout(timer);
  }, [value]);

  const { data, isFetching } = useQuery({
    queryKey: ['search', debounced],
    queryFn: () => api<{ hits: SearchHit[] }>('/search', { query: { q: debounced } }),
    enabled: debounced.trim().length > 1,
  });

  const hits = data?.hits ?? [];

  useEffect(() => setCursor(0), [debounced]);

  const go = (hit?: SearchHit) => {
    if (!hit) return;
    onClose();
    router.push(hit.href);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[10vh]"
      style={{ background: 'rgba(12, 15, 22, 0.45)' }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="card w-full max-w-[620px] overflow-hidden" style={{ boxShadow: 'var(--shadow)' }}>
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <span className="text-ink-3">⌕</span>
          <input
            autoFocus
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onClose();
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setCursor((c) => Math.min(c + 1, hits.length - 1));
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setCursor((c) => Math.max(c - 1, 0));
              }
              if (event.key === 'Enter') go(hits[cursor]);
            }}
            placeholder="Search, or filter with project: status: assignee: type: is:"
            className="flex-1 bg-transparent text-[14px] outline-none"
          />
          {isFetching ? <span className="label">…</span> : null}
          <kbd className="figure text-[10px] text-ink-3">ESC</kbd>
        </div>

        <div className="max-h-[54vh] overflow-y-auto">
          {debounced.trim().length <= 1 ? (
            <div className="px-4 py-5">
              <p className="label mb-2">Try a filter</p>
              <div className="flex flex-wrap gap-1.5">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    className="badge"
                    style={{ background: 'var(--surface-3)', color: 'var(--ink-2)' }}
                    onClick={() => setValue((current) => `${current} ${example}`.trim())}
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : hits.length === 0 && !isFetching ? (
            <p className="px-4 py-8 text-center text-[13px] text-ink-3">
              Nothing matched “{debounced}”
            </p>
          ) : (
            hits.map((hit, index) => (
              <button
                key={`${hit.type}-${hit.id}`}
                onMouseEnter={() => setCursor(index)}
                onClick={() => go(hit)}
                className={clsx(
                  'flex w-full items-center gap-3 border-b px-4 py-2.5 text-left last:border-0',
                  index === cursor && 'bg-surface-2',
                )}
              >
                <span className="label w-[62px] shrink-0">{TYPE_LABEL[hit.type] ?? hit.type}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{hit.title}</span>
                  {hit.subtitle ? (
                    <span className="block truncate text-[12px] text-ink-3">{hit.subtitle}</span>
                  ) : null}
                </span>
                {hit.badge ? <span className="issue-key shrink-0">{hit.badge}</span> : null}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
