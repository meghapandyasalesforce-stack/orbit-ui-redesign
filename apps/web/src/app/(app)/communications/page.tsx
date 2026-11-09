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
import { EmptyState, Loading, Modal, Tabs, useToast } from '@/components/ui';

type TabKey = 'ALL' | 'EMAIL' | 'WHATSAPP' | 'FAILED';

/**
 * The communication hub: every message on both channels, with the task,
 * campaign and contact it belongs to, and its delivery state.
 */
export default function CommunicationsPage() {
  const searchParams = useSearchParams();
  const { can } = useAuthStore();
  const { toast, success } = useToast();

  const [tab, setTab] = useState<TabKey>((searchParams.get('channel') as TabKey) ?? 'ALL');
  const [filters, setFilters] = useState({ search: '', projectId: '', from: '', to: '' });
  const [focus, setFocus] = useState<string | null>(searchParams.get('focus'));
  const [composing, setComposing] = useState<Channel | null>(null);
  const [page, setPage] = useState(1);

  const { data, isLoading } = useQuery({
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

  return (
    <div className="flex flex-col gap-4">
      {toast}

      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold">Communications</h1>
          <p className="mt-0.5 text-[13px] text-ink-3">
            {data ? `${data.total} messages` : '—'} · email through Marketing Cloud, WhatsApp
            through the Meta Cloud API
          </p>
        </div>
        <div className="flex gap-2">
          <Link className="btn" href="/whatsapp">
            ⌾ WhatsApp inbox
          </Link>
          {can('comms.send.email') ? (
            <button className="btn" onClick={() => setComposing('EMAIL')}>
              ✉ New email
            </button>
          ) : null}
          {can('comms.send.whatsapp') ? (
            <button className="btn" onClick={() => setComposing('WHATSAPP')}>
              ⌾ New WhatsApp
            </button>
          ) : null}
        </div>
      </header>

      <Tabs<TabKey>
        active={tab}
        onChange={(key) => {
          setTab(key);
          setPage(1);
        }}
        tabs={[
          { key: 'ALL', label: 'All' },
          { key: 'EMAIL', label: 'Email' },
          { key: 'WHATSAPP', label: 'WhatsApp' },
          { key: 'FAILED', label: 'Failed' },
        ]}
      />

      <div className="flex flex-wrap gap-2">
        <input
          className="input max-w-[240px]"
          placeholder="Subject, preview or recipient"
          value={filters.search}
          onChange={(event) => setFilters((f) => ({ ...f, search: event.target.value }))}
        />
        <select
          className="select w-auto"
          value={filters.projectId}
          onChange={(event) => setFilters((f) => ({ ...f, projectId: event.target.value }))}
        >
          <option value="">Any project</option>
          {(projects?.items ?? []).map((project) => (
            <option key={project.id} value={project.id}>
              {project.key}
            </option>
          ))}
        </select>
        <input
          type="date"
          className="input w-auto"
          value={filters.from}
          onChange={(event) => setFilters((f) => ({ ...f, from: event.target.value }))}
        />
        <input
          type="date"
          className="input w-auto"
          value={filters.to}
          onChange={(event) => setFilters((f) => ({ ...f, to: event.target.value }))}
        />
      </div>

      {isLoading ? (
        <Loading rows={8} />
      ) : (data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="No messages here"
          hint="Messages sent from a task, a contact or a campaign all land in this list."
        />
      ) : (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 88 }}>Channel</th>
                <th>Message</th>
                <th style={{ width: 180 }}>To</th>
                <th style={{ width: 96 }}>Task</th>
                <th style={{ width: 110 }}>Status</th>
                <th style={{ width: 110 }}>When</th>
              </tr>
            </thead>
            <tbody>
              {(data?.items ?? []).map((message) => {
                const tone = COMM_STATUS_STYLE[message.status];
                return (
                  <tr key={message.id} onClick={() => setFocus(message.id)} style={{ cursor: 'pointer' }}>
                    <td>
                      <span
                        className="badge"
                        style={{
                          background: message.channel === 'EMAIL' ? 'var(--accent-soft)' : 'var(--violet-soft)',
                          color: message.channel === 'EMAIL' ? 'var(--accent)' : 'var(--violet)',
                        }}
                      >
                        {message.channel === 'EMAIL' ? 'Email' : 'WhatsApp'}
                      </span>
                    </td>
                    <td>
                      <p className="font-medium">{message.subject ?? message.bodyPreview ?? '—'}</p>
                      {message.subject && message.bodyPreview ? (
                        <p className="mt-0.5 line-clamp-1 text-[12px] text-ink-3">{message.bodyPreview}</p>
                      ) : null}
                    </td>
                    <td className="text-ink-2">
                      {message.contact
                        ? `${message.contact.firstName} ${message.contact.lastName ?? ''}`
                        : message.toAddress}
                    </td>
                    <td>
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
                    <td>
                      <span className="badge" style={{ background: tone.bg, color: tone.color }}>
                        {message.status}
                      </span>
                    </td>
                    <td className="text-[12px] text-ink-3" title={formatDateTime(message.createdAt)}>
                      {relative(message.sentAt ?? message.createdAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {data && data.pages > 1 ? (
        <div className="flex items-center justify-center gap-2">
          <button className="btn btn-sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
            ← Previous
          </button>
          <span className="figure text-[12px] text-ink-3">
            Page {data.page} of {data.pages}
          </span>
          <button className="btn btn-sm" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>
            Next →
          </button>
        </div>
      ) : null}

      {focus ? <MessageDetail id={focus} onClose={() => setFocus(null)} /> : null}

      {composing ? (
        <Composer channel={composing} onClose={() => setComposing(null)} onSent={success} />
      ) : null}
    </div>
  );
}

function MessageDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: message } = useQuery({
    queryKey: ['communication', id],
    queryFn: () => api<Communication>(`/communications/${id}`),
  });

  if (!message) {
    return (
      <Modal title="Message" onClose={onClose}>
        <Loading rows={3} />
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
