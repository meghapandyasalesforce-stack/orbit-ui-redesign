'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Composer } from '@/components/composer';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { COMM_STATUS_STYLE, formatDateTime, relative } from '@/lib/format';
import type { Channel, Communication, Page, Project } from '@/lib/types';
import { EmptyState, ErrorNote, Loading, Modal, useToast } from '@/components/ui';
import styles from './communications.module.css';

const tabs = [
  { key: 'ALL', label: 'All' },
  { key: 'EMAIL', label: 'Email' },
  { key: 'WHATSAPP', label: 'WhatsApp' },
  { key: 'FAILED', label: 'Failed' },
] as const;

const emptyFilters = { search: '', projectId: '', from: '', to: '' };

/**
 * The communication hub: every message on both channels, with the task,
 * campaign and contact it belongs to, and its delivery state.
 */
export default function CommunicationsPage() {
  const searchParams = useSearchParams();
  const { can } = useAuthStore();
  const { toast, success } = useToast();

  const [tab, setTab] = useState(
    () => tabs.find(({ key }) => key === searchParams.get('channel'))?.key ?? 'ALL',
  );
  const [filters, setFilters] = useState(emptyFilters);
  const [focus, setFocus] = useState<string | null>(searchParams.get('focus'));
  const [composing, setComposing] = useState<Channel | null>(null);
  const [page, setPage] = useState(1);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['communications', tab, filters, page],
    queryFn: () =>
      api<Page<Communication>>('/communications', {
        query: {
          ...(tab === 'EMAIL' || tab === 'WHATSAPP' ? { channel: tab } : {}),
          ...(tab === 'FAILED' ? { failedOnly: true } : {}),
          ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)),
          page,
          limit: 50,
        },
      }),
  });

  const { data: projects } = useQuery({
    queryKey: ['projects', 'options'],
    queryFn: () => api<Page<Project>>('/projects', { query: { limit: 100 } }),
  });

  function updateFilter(key: keyof typeof emptyFilters, value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <div className={styles.page}>
      {toast}

      <header className={styles.header}>
        <div>
          <h1>Communications</h1>
          <p className="mt-2 text-sm text-ink-2">
            {data
              ? `${data.total} ${data.total === 1 ? 'message' : 'messages'}`
              : 'Email and WhatsApp history'}
          </p>
        </div>
        <div className={styles.actions}>
          {can('comms.send.email') ? (
            <button type="button" className="btn btn-primary" onClick={() => setComposing('EMAIL')}>
              New email
            </button>
          ) : null}
          {can('comms.send.whatsapp') ? (
            <button type="button" className="btn" onClick={() => setComposing('WHATSAPP')}>
              New WhatsApp
            </button>
          ) : null}
          <Link className={`btn ${styles.inbox}`} href="/whatsapp">WhatsApp inbox</Link>
        </div>
      </header>

      <section aria-label="Message filters" className={styles.filterPanel}>
        <div role="group" aria-label="Message type" className={styles.segments}>
          {tabs.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => {
                setTab(key);
                setPage(1);
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className={styles.filters}>
          <label>
            <span>Search messages</span>
            <input
              type="search"
              className="input"
              placeholder="Subject, preview or recipient"
              value={filters.search}
              onChange={(event) => updateFilter('search', event.target.value)}
            />
          </label>
          <label>
            <span>Project</span>
            <select
              className="select"
              value={filters.projectId}
              onChange={(event) => updateFilter('projectId', event.target.value)}
            >
              <option value="">Any project</option>
              {(projects?.items ?? []).map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>From</span>
            <input type="date" className="input" value={filters.from} onChange={(event) => updateFilter('from', event.target.value)} />
          </label>
          <label>
            <span>To</span>
            <input type="date" className="input" value={filters.to} onChange={(event) => updateFilter('to', event.target.value)} />
          </label>
        </div>
        {hasFilters ? (
          <button
            type="button"
            className="btn btn-ghost self-end"
            onClick={() => {
              setFilters(emptyFilters);
              setPage(1);
            }}
          >
            Clear filters
          </button>
        ) : null}
      </section>

      {isLoading ? (
        <Loading rows={8} />
      ) : isError ? (
        <ErrorNote message="Could not load messages." />
      ) : !data?.items.length ? (
        <EmptyState
          title="No messages here"
          hint={hasFilters ? 'Try clearing a filter or searching for a different message.' : 'Messages sent from a task, a contact or a campaign appear here.'}
        />
      ) : (
        <div className={styles.results}>
          <table className={styles.table} role="table" aria-label="Messages">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Channel</th>
                <th scope="col" role="columnheader">Message</th>
                <th scope="col" role="columnheader">Recipient</th>
                <th scope="col" role="columnheader">Task</th>
                <th scope="col" role="columnheader">Status</th>
                <th scope="col" role="columnheader">When</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {data.items.map((message) => (
                <MessageRow key={message.id} message={message} onOpen={setFocus} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.pages > 1 ? (
        <nav aria-label="Message pages" className={styles.pagination}>
          <button className="btn btn-sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
            ← Previous
          </button>
          <span className="figure text-[12px] text-ink-3">
            Page {data.page} of {data.pages}
          </span>
          <button className="btn btn-sm" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>
            Next →
          </button>
        </nav>
      ) : null}

      {focus ? <MessageDetail id={focus} onClose={() => setFocus(null)} /> : null}

      {composing ? (
        <Composer channel={composing} onClose={() => setComposing(null)} onSent={success} />
      ) : null}
    </div>
  );
}

function MessageRow({ message, onOpen }: { message: Communication; onOpen: (id: string) => void }) {
  const tone = COMM_STATUS_STYLE[message.status];
  const date = message.sentAt ?? message.createdAt;
  const title = message.subject || message.bodyPreview || 'Untitled message';

  return (
    <tr role="row" onClick={() => onOpen(message.id)}>
      <td role="cell" className={styles.channel}>
        <span className={`badge ${message.channel === 'EMAIL' ? styles.email : styles.whatsapp}`}>
          {message.channel === 'EMAIL' ? 'Email' : 'WhatsApp'}
        </span>
      </td>
      <td role="cell" className={styles.message}>
        <button
          type="button"
          className={styles.messageTitle}
          onClick={(event) => {
            event.stopPropagation();
            onOpen(message.id);
          }}
        >
          {title}
        </button>
        {message.subject && message.bodyPreview ? (
          <p className="mt-1 line-clamp-2 text-xs text-ink-3">{message.bodyPreview}</p>
        ) : null}
      </td>
      <td role="cell" className={styles.recipient}>
        <span className={styles.mobileLabel}>Recipient</span>
        {message.contact
          ? [message.contact.firstName, message.contact.lastName].filter(Boolean).join(' ')
          : message.toAddress}
      </td>
      <td role="cell" className={styles.task}>
        <span className={styles.mobileLabel}>Task</span>
        {message.task ? (
          <Link
            href={`/tasks/${message.task.key}`}
            className="issue-key hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            {message.task.key}
          </Link>
        ) : (
          <span className="text-ink-3">—</span>
        )}
      </td>
      <td role="cell" className={styles.status}>
        <span className="badge" style={{ background: tone.bg, color: tone.color }}>{message.status}</span>
      </td>
      <td role="cell" className={styles.when}>
        <time dateTime={date} title={formatDateTime(date)}>{relative(date)}</time>
      </td>
    </tr>
  );
}

function MessageDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: message, isError } = useQuery({
    queryKey: ['communication', id],
    queryFn: () => api<Communication>(`/communications/${id}`),
  });

  if (!message) {
    return (
      <Modal title="Message" onClose={onClose}>
        {isError ? <ErrorNote message="Could not load this message." /> : <Loading rows={3} />}
      </Modal>
    );
  }

  const tone = COMM_STATUS_STYLE[message.status];

  return (
    <Modal
      title={message.subject ?? 'Message'}
      subtitle={`${message.channel} · ${message.toAddress}`}
      width={640}
      onClose={onClose}
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="badge" style={{ background: tone.bg, color: tone.color }}>
            {message.status}
          </span>
          {message.task ? (
            <Link className="link text-[12px]" href={`/tasks/${message.task.key}`}>
              {message.task.key} — {message.task.title}
            </Link>
          ) : null}
          {message.campaign ? (
            <span className="badge" style={{ background: 'var(--surface-3)', color: 'var(--ink-2)' }}>
              {message.campaign.code}
            </span>
          ) : null}
        </div>

        {message.errorMessage ? (
          <div
            className="card px-3 py-2 text-[12px]"
            style={{ background: 'var(--red-soft)', borderColor: 'var(--red)', color: 'var(--red)' }}
          >
            {message.errorCode}: {message.errorMessage}
          </div>
        ) : null}

        <div className="card max-h-[240px] overflow-y-auto p-3 text-[13px] leading-relaxed">
          {message.bodyPreview ?? 'No preview stored'}
        </div>

        <div>
          <p className="label mb-2">Tracking</p>
          <ol className="flex flex-col gap-0">
            {(message.events ?? []).map((event, index, all) => (
              <li key={event.id} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span
                    className="mt-1.5 h-2 w-2 rounded-full"
                    style={{ background: COMM_STATUS_STYLE[event.type].color }}
                  />
                  {index < all.length - 1 ? (
                    <span className="w-px flex-1" style={{ background: 'var(--line)' }} />
                  ) : null}
                </div>
                <div className="flex-1 pb-3">
                  <p className="text-[13px] font-medium">{event.type}</p>
                  <p className="text-[11px] text-ink-3">{formatDateTime(event.occurredAt)}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="text-[11px] text-ink-3">
          {message.sentBy ? <p>Sent by {message.sentBy.name}</p> : null}
          {message.template ? <p>Template: {message.template.name}</p> : null}
        </div>
      </div>
    </Modal>
  );
}
