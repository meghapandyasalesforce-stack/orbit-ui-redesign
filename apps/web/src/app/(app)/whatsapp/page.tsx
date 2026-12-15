'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Composer } from '@/components/composer';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { COMM_STATUS_STYLE, formatDateTime, relative } from '@/lib/format';
import type { Communication, Contact } from '@/lib/types';
import { Avatar, EmptyState, ErrorNote, Loading, Toggle, useToast } from '@/components/ui';

import styles from './whatsapp.module.css';

interface ServiceWindow {
  open: boolean;
  expiresAt: string | null;
  minutesRemaining: number;
  lastInboundAt: string | null;
}

interface ConversationRow {
  contactId: string;
  contact: {
    id: string;
    firstName: string;
    lastName: string | null;
    whatsappNumber: string | null;
    company: string | null;
    whatsappConsent: boolean;
  };
  task: { id: string; key: string; title: string } | null;
  lastMessage: { id: string; direction: string; bodyPreview: string | null; status: string; at: string };
  window: ServiceWindow;
  messageCount: number;
  awaitingReply: boolean;
}

interface Thread {
  contact: Contact;
  messages: (Communication & { sentBy: { name: string; avatarHue: number } | null })[];
  window: ServiceWindow;
}

/**
 * The WhatsApp inbox.
 *
 * The service window is the organising idea, not a detail: inside 24 hours of
 * the customer's last message you may write freely, outside it WhatsApp only
 * accepts an approved template. The UI states which it is, counts down, and
 * swaps the composer accordingly — so nobody types a reply that cannot be sent.
 */
export default function WhatsAppInboxPage() {
  const queryClient = useQueryClient();
  const { can } = useAuthStore();
  const { toast, success } = useToast();

  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [unansweredOnly, setUnansweredOnly] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [templateComposer, setTemplateComposer] = useState(false);
  const messageViewport = useRef<HTMLDivElement>(null);

  const { data: conversations, isLoading } = useQuery({
    queryKey: ['whatsapp', 'conversations', unansweredOnly],
    queryFn: () =>
      api<ConversationRow[]>('/whatsapp/conversations', {
        query: { unansweredOnly: unansweredOnly || undefined },
      }),
    refetchInterval: 30_000,
  });

  const { data: thread } = useQuery({
    queryKey: ['whatsapp', 'thread', selected],
    queryFn: () => api<Thread>(`/whatsapp/conversations/${selected}`),
    enabled: Boolean(selected),
    refetchInterval: 20_000,
  });

  useEffect(() => {
    if (!selected && conversations && conversations.length > 0) {
      setSelected(conversations[0].contactId);
    }
  }, [conversations, selected]);

  useEffect(() => {
    const viewport = messageViewport.current;
    if (viewport) viewport.scrollTop = viewport.scrollHeight;
  }, [selected, thread?.messages.length, mobileThreadOpen]);

  const reply = useMutation({
    mutationFn: () =>
      api<{ accepted: boolean; error?: string }>(`/whatsapp/conversations/${selected}/reply`, {
        method: 'POST',
        body: { text: draft.trim() },
      }),
    onSuccess: (result) => {
      if (!result.accepted) {
        setError(result.error ?? 'The provider rejected that reply');
        return;
      }
      setDraft('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['whatsapp'] });
      void queryClient.invalidateQueries({ queryKey: ['communications'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not send that reply'),
  });

  if (isLoading) return <Loading rows={6} />;

  const rows = conversations ?? [];
  const current = rows.find((row) => row.contactId === selected);
  const waiting = rows.filter((row) => row.awaitingReply).length;

  return (
    <div className={styles.page} data-mobile-thread={mobileThreadOpen && Boolean(current)}>
      {toast}

      <header className={`flex flex-wrap items-center justify-between gap-3 ${styles.inboxHeader}`}>
        <div>
          <h1 className="text-[20px] font-semibold">WhatsApp inbox</h1>
          <p className="mt-0.5 text-[13px] text-ink-3">
            {rows.length} conversation{rows.length === 1 ? '' : 's'}
            {waiting > 0 ? ` · ${waiting} waiting on a reply` : ''}
          </p>
        </div>
        <Toggle checked={unansweredOnly} onChange={setUnansweredOnly} label="Needs a reply only" />
      </header>

      {rows.length === 0 ? (
        <EmptyState
          title="No conversations yet"
          hint="A conversation starts when you message a contact from a task, or when they message you."
        />
      ) : (
        <div className={styles.inbox}>
          <div className={styles.conversations} role="region" aria-label="Conversations">
            {rows.map((row) => (
              <button
                key={row.contactId}
                onClick={() => {
                  setSelected(row.contactId);
                  setMobileThreadOpen(true);
                  setError(null);
                }}
                className={clsx(
                  'flex w-full gap-2.5 border-b px-3 py-2.5 text-left last:border-0 hover:bg-surface-2',
                )}
                style={row.contactId === selected ? { background: 'var(--accent-soft)' } : undefined}
              >
                <Avatar name={row.contact.firstName} hue={140} size={30} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-medium">
                      {row.contact.firstName} {row.contact.lastName}
                    </span>
                    {row.awaitingReply ? (
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ background: 'var(--red)' }}
                        title="Waiting on a reply"
                      />
                    ) : null}
                    <span className="ml-auto shrink-0 text-[10px] text-ink-3">
                      {relative(row.lastMessage.at)}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-[12px] text-ink-2">
                    {row.lastMessage.direction === 'OUTBOUND' ? '↗ ' : '↙ '}
                    {row.lastMessage.bodyPreview}
                  </span>
                  <span className="mt-1 flex items-center gap-1.5">
                    <span
                      className="badge"
                      style={
                        row.window.open
                          ? { background: 'var(--green-soft)', color: 'var(--green)' }
                          : { background: 'var(--surface-3)', color: 'var(--ink-3)' }
                      }
                    >
                      {row.window.open ? `${formatWindow(row.window.minutesRemaining)} left` : 'Template only'}
                    </span>
                    {row.task ? <span className="issue-key">{row.task.key}</span> : null}
                  </span>
                </span>
              </button>
            ))}
          </div>

          <div className={styles.thread} role="region" aria-label="Conversation thread">
            <div className={styles.mobileThreadHeader}>
              <button type="button" className="btn btn-sm" onClick={() => setMobileThreadOpen(false)}>
                <span aria-hidden="true">←</span> Conversations
              </button>
            </div>
            {!thread || !current ? (
              <div className="p-6">
                <Loading rows={3} />
              </div>
            ) : (
              <>
                <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
                  <Avatar name={thread.contact.firstName} hue={140} size={30} />
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-semibold">
                      {thread.contact.firstName} {thread.contact.lastName}
                    </p>
                    <p className="truncate text-[11px] text-ink-3">
                      {thread.contact.whatsappNumber}
                      {thread.contact.company ? ` · ${thread.contact.company}` : ''}
                    </p>
                  </div>
                  {current.task ? (
                    <Link className="link ml-auto text-[12px]" href={`/tasks/${current.task.key}`}>
                      {current.task.key} →
                    </Link>
                  ) : null}
                </header>

                <div className={styles.messages} ref={messageViewport} tabIndex={0} role="region" aria-label="Messages">
                  <div className="flex flex-col gap-2.5">
                    {thread.messages.map((message) => {
                      const outbound = message.direction === 'OUTBOUND';
                      const tone = COMM_STATUS_STYLE[message.status];

                      return (
                        <div
                          key={message.id}
                          className={clsx('flex', outbound ? 'justify-end' : 'justify-start')}
                        >
                          <div
                            className="min-w-0 max-w-[92%] rounded-lg px-3 py-2 sm:max-w-[78%] [overflow-wrap:anywhere]"
                            style={{
                              background: outbound ? 'var(--accent-soft)' : 'var(--surface-3)',
                            }}
                          >
                            <p className="whitespace-pre-wrap text-[13px] leading-relaxed">
                              {message.body ?? message.bodyPreview}
                            </p>
                            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-ink-3">
                              <span title={formatDateTime(message.sentAt ?? message.createdAt)}>
                                {relative(message.sentAt ?? message.createdAt)}
                              </span>
                              {outbound ? (
                                <>
                                  <span className="badge" style={{ background: tone.bg, color: tone.color }}>
                                    {message.status}
                                  </span>
                                  {message.sentBy ? <span>· {message.sentBy.name}</span> : null}
                                  {message.template ? <span>· {message.template.name}</span> : null}
                                </>
                              ) : null}
                            </p>
                            {message.errorMessage ? (
                              <p className="mt-1 text-[11px]" style={{ color: 'var(--red)' }}>
                                {message.errorCode}: {message.errorMessage}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <footer className={styles.reply}>
                  {error ? (
                    <div className="mb-2">
                      <ErrorNote message={error} />
                    </div>
                  ) : null}

                  {!can('comms.send.whatsapp') ? (
                    <p className="text-[13px] text-ink-3">
                      Your role can read this conversation but not reply to it.
                    </p>
                  ) : thread.window.open ? (
                    <>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                        <span className="text-[11px]" style={{ color: 'var(--green)' }}>
                          Service window open — {formatWindow(thread.window.minutesRemaining)} left to
                          reply freely
                        </span>
                        <button className="btn btn-ghost btn-sm" onClick={() => setTemplateComposer(true)}>
                          Use a template
                        </button>
                      </div>
                      <div className={styles.composer}>
                        <textarea
                          className="textarea"
                          style={{ minHeight: 56 }}
                          placeholder="Write a reply…"
                          value={draft}
                          onChange={(event) => setDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && draft.trim()) {
                              reply.mutate();
                            }
                          }}
                        />
                        <button
                          className="btn btn-primary self-end"
                          disabled={!draft.trim() || reply.isPending}
                          onClick={() => reply.mutate()}
                        >
                          {reply.isPending ? 'Sending…' : 'Send'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div>
                      <p className="text-[12px] leading-relaxed text-ink-2">
                        {thread.window.lastInboundAt ? (
                          <>
                            The 24-hour service window closed{' '}
                            {relative(thread.window.expiresAt)}. WhatsApp only accepts an approved
                            template until {thread.contact.firstName} writes again.
                          </>
                        ) : (
                          <>
                            {thread.contact.firstName} has not messaged you, so there is no service
                            window. Only an approved template can be sent.
                          </>
                        )}
                      </p>
                      <button className="btn btn-primary mt-2" onClick={() => setTemplateComposer(true)}>
                        Send a template
                      </button>
                    </div>
                  )}
                </footer>
              </>
            )}
          </div>
        </div>
      )}

      {templateComposer && thread ? (
        <Composer
          channel="WHATSAPP"
          contactId={thread.contact.id}
          onClose={() => setTemplateComposer(false)}
          onSent={(message) => {
            success(message);
            void queryClient.invalidateQueries({ queryKey: ['whatsapp'] });
          }}
        />
      ) : null}
    </div>
  );
}

function formatWindow(minutes: number): string {
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${minutes}m`;
}
