'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { COMM_STATUS_STYLE, formatDateTime, relative } from '@/lib/format';
import type { Channel, Communication, Page, Task } from '@/lib/types';
import { Composer } from './composer';
import { useToast } from './ui';
import styles from './task-workspace.module.css';

/**
 * The messages sent from this task.
 *
 * This panel is the reason the product exists: the follow-up a customer
 * received sits on the same page as the work that prompted it, with its
 * delivery state, rather than in a separate tool nobody opens.
 */
export function TaskCommunications({ task }: { task: Task }) {
  const { can } = useAuthStore();
  const { toast, success } = useToast();
  const [composing, setComposing] = useState<Channel | null>(null);

  const { data } = useQuery({
    queryKey: ['communications', 'task', task.id],
    queryFn: () => api<Page<Communication>>('/communications', { query: { taskId: task.id, limit: 50 } }),
  });

  const messages = data?.items ?? [];

  return (
    <section className="card p-4">
      {toast}

      <div className={styles.messageHeader}>
        {messages.length === 0 ? (
          <div className={styles.messageIntro}>
            <span className={styles.iconTile} aria-hidden="true">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 0 1 10.5 4h2a7.5 7.5 0 0 1 7.5 7.5Z" />
                <path d="M8 10h7m-7 4h4" />
              </svg>
            </span>
            <div className={styles.copy}>
              <h2>No messages yet</h2>
              <p>Email and WhatsApp messages linked to this task appear here.</p>
            </div>
          </div>
        ) : (
          <h2 className={styles.paneHeading}>Messages <span>{data?.total ?? messages.length}</span></h2>
        )}
        <div className={styles.messageActions}>
          {can('comms.send.email') ? (
            <button type="button" className="btn btn-primary" onClick={() => setComposing('EMAIL')}>
              Send email
            </button>
          ) : null}
          {can('comms.send.whatsapp') ? (
            <button type="button" className="btn" onClick={() => setComposing('WHATSAPP')}>
              Send WhatsApp
            </button>
          ) : null}
        </div>
      </div>

      {messages.length > 0 ? (
        <div className={styles.messages}>
          {messages.map((message) => {
            const tone = COMM_STATUS_STYLE[message.status];
            const stages = [
              ['Sent', message.sentAt],
              ['Delivered', message.deliveredAt],
              [message.channel === 'EMAIL' ? 'Opened' : 'Read', message.channel === 'EMAIL' ? message.openedAt : message.readAt],
              ['Clicked', message.clickedAt],
            ].filter(([, at]) => at) as [string, string][];

            return (
              <div key={message.id} className={styles.message}>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="badge"
                    style={{
                      background: message.channel === 'EMAIL' ? 'var(--accent-soft)' : 'var(--violet-soft)',
                      color: message.channel === 'EMAIL' ? 'var(--accent)' : 'var(--violet)',
                    }}
                  >
                    {message.channel}
                  </span>
                  <span className="badge" style={{ background: tone.bg, color: tone.color }}>
                    {message.status}
                  </span>
                  {message.direction === 'INBOUND' ? (
                    <span className="badge" style={{ background: 'var(--green-soft)', color: 'var(--green)' }}>
                      Reply
                    </span>
                  ) : null}
                  <span className="text-[12px] text-ink-2">{message.toAddress}</span>
                  <span className="ml-auto text-[11px] text-ink-3" title={formatDateTime(message.createdAt)}>
                    {relative(message.sentAt ?? message.createdAt)}
                  </span>
                </div>

                {message.subject ? (
                  <p className="mt-1.5 text-[13px] font-medium">{message.subject}</p>
                ) : null}
                {message.bodyPreview ? (
                  <p className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-ink-2">
                    {message.bodyPreview}
                  </p>
                ) : null}

                {stages.length > 0 ? (
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {stages.map(([label, at]) => (
                      <span key={label} className="flex items-center gap-1 text-[11px] text-ink-3">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--green)' }} />
                        {label} {formatDateTime(at)}
                      </span>
                    ))}
                  </div>
                ) : null}

                {message.errorMessage ? (
                  <p className="mt-1.5 text-[12px]" style={{ color: 'var(--red)' }}>
                    {message.errorCode}: {message.errorMessage}
                  </p>
                ) : null}

                <div className="mt-1.5 flex items-center gap-2 text-[11px] text-ink-3">
                  {message.sentBy ? <span>by {message.sentBy.name}</span> : null}
                  {message.campaign ? (
                    <Link className="link" href={`/campaigns/${message.campaign.id}`}>
                      {message.campaign.code}
                    </Link>
                  ) : null}
                  <Link className="link ml-auto" href={`/communications?focus=${message.id}`}>
                    Full timeline →
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {composing ? (
        <Composer
          channel={composing}
          task={task}
          onClose={() => setComposing(null)}
          onSent={(message) => success(message)}
        />
      ) : null}
    </section>
  );
}
