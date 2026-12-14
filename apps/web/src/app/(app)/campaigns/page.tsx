'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDateTime } from '@/lib/format';
import type { Campaign, Channel, ContactList, Page, Project, Template } from '@/lib/types';
import { ConfirmDialog, EmptyState, ErrorNote, Field, Loading, Modal, useToast } from '@/components/ui';

import styles from './campaigns.module.css';

interface Audience {
  total: number;
  sendable: number;
  noConsent: number;
  noAddress: number;
  inactive: number;
  alreadySent: number;
  samples: { id: string; name: string; address: string | null; reason: string }[];
}

const STATUS_TONE: Record<string, { bg: string; color: string }> = {
  DRAFT: { bg: 'var(--surface-3)', color: 'var(--ink-2)' },
  SCHEDULED: { bg: 'var(--blue-soft)', color: 'var(--blue)' },
  RUNNING: { bg: 'var(--amber-soft)', color: 'var(--amber)' },
  COMPLETED: { bg: 'var(--green-soft)', color: 'var(--green)' },
  PAUSED: { bg: 'var(--surface-3)', color: 'var(--ink-3)' },
  FAILED: { bg: 'var(--red-soft)', color: 'var(--red)' },
};

export default function CampaignsPage() {
  const queryClient = useQueryClient();
  const { can } = useAuthStore();
  const { toast, success, failure } = useToast();

  const [creating, setCreating] = useState(false);
  const [sending, setSending] = useState<Campaign | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['campaigns'],
    queryFn: () => api<Campaign[]>('/campaigns'),
  });

  const campaigns = data ?? [];
  const campaignTotals = [
    ['All campaigns', campaigns.length],
    ['Scheduled', campaigns.filter(({ status }) => status === 'SCHEDULED').length],
    ['Drafts', campaigns.filter(({ status }) => status === 'DRAFT').length],
    ['Completed', campaigns.filter(({ status }) => status === 'COMPLETED').length],
  ] as const;

  return (
    <div className={styles.page}>
      {toast}

      <header className={styles.header}>
        <div>
          <h1>Campaigns</h1>
          <p className="mt-0.5 text-[13px] text-ink-3">
            Bulk sends to a contact list. Every message still lands in the communication history.
          </p>
        </div>
        {can('campaigns.manage') ? (
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            + New campaign
          </button>
        ) : null}
      </header>

      {campaigns.length > 0 ? (
        <dl className={styles.overview} aria-label="Campaign status overview">
          {campaignTotals.map(([label, total]) => (
            <div key={label}><dt>{label}</dt><dd>{total}</dd></div>
          ))}
        </dl>
      ) : null}

      {isLoading ? (
        <Loading rows={4} />
      ) : isError ? (
        <ErrorNote message="Could not load campaigns." />
      ) : campaigns.length === 0 ? (
        <EmptyState
          title="No campaigns yet"
          hint="A campaign pairs an approved template with a contact list, and shows you exactly who it would reach before anything goes out."
        />
      ) : (
        <section className={styles.register} aria-labelledby="campaign-register">
          <div className={styles.registerHeading}>
            <h2 id="campaign-register">Campaign register</h2>
          </div>
          <ul className={styles.campaigns} aria-label="Campaigns">
            {campaigns.map((campaign) => {
              const tone = STATUS_TONE[campaign.status];
              const stats = campaign.stats ?? {};
              const sent = Object.entries(stats)
                .filter(([key]) => key !== 'FAILED' && key !== 'BOUNCED')
                .reduce((sum, [, value]) => sum + value, 0);
              const failed = (stats.FAILED ?? 0) + (stats.BOUNCED ?? 0);

              return (
                <li key={campaign.id} className={styles.campaign}>
                  <div className={styles.identity}>
                    <div className="min-w-0">
                      <span className="issue-key">{campaign.code}</span>
                      <h2>{campaign.name}</h2>
                    </div>
                    <span className="badge" style={{ background: tone.bg, color: tone.color }}>
                      {campaign.status}
                    </span>
                  </div>

                  <dl className={styles.metrics}>
                    <Stat label="Channel" value={campaign.channel === 'EMAIL' ? 'Email' : 'WhatsApp'} />
                    <Stat label="List" value={campaign.contactList?.name ?? '—'} />
                    <Stat label="Sent" value={String(sent)} />
                    <Stat label="Failed" value={String(failed)} tone={failed > 0 ? 'bad' : undefined} />
                  </dl>

                  <div className={styles.campaignFooter}>
                    <div className={styles.schedule}>
                      {campaign.template ? <span>Template: {campaign.template.name}</span> : <span>No template</span>}
                      {campaign.scheduledAt ? <span>· {formatDateTime(campaign.scheduledAt)}</span> : null}
                    </div>
                    {can('comms.send.bulk') && ['DRAFT', 'SCHEDULED', 'PAUSED'].includes(campaign.status) ? (
                      <button className="btn btn-primary btn-sm" onClick={() => setSending(campaign)}>
                        Review audience and send
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {creating ? (
        <CampaignModal
          onClose={() => setCreating(false)}
          onSaved={() => {
            success('Campaign created');
            void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
          }}
        />
      ) : null}

      {sending ? (
        <SendCampaign
          campaign={sending}
          onClose={() => setSending(null)}
          onSent={(message) => {
            success(message);
            void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
            void queryClient.invalidateQueries({ queryKey: ['communications'] });
          }}
          onError={failure}
        />
      ) : null}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'bad' }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd
        style={{ color: tone === 'bad' ? 'var(--red)' : undefined }}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * The bulk-send gate.
 *
 * The audience breakdown is shown before the send button exists, and the count
 * the user saw is sent back with the request — if the list changed in between,
 * the API refuses rather than reaching people nobody approved.
 */
function SendCampaign({
  campaign,
  onClose,
  onSent,
  onError,
}: {
  campaign: Campaign;
  onClose: () => void;
  onSent: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);

  const { data: audience, isLoading } = useQuery({
    queryKey: ['campaign-audience', campaign.id],
    queryFn: () => api<Audience>(`/campaigns/${campaign.id}/audience`),
  });

  const send = useMutation({
    mutationFn: () =>
      api<{ sent: number; failed: number; skipped: number }>(`/campaigns/${campaign.id}/send`, {
        method: 'POST',
        body: { confirmCount: audience?.sendable ?? 0 },
      }),
    onSuccess: (result) => {
      onSent(`${result.sent} sent, ${result.failed} failed, ${result.skipped} skipped`);
      onClose();
    },
    onError: (error) => {
      onError(error instanceof ApiError ? error.message : 'The campaign could not be sent');
      setConfirming(false);
    },
  });

  if (confirming && audience) {
    return (
      <ConfirmDialog
        title="Send this campaign?"
        confirmLabel={`Send to ${audience.sendable} contacts`}
        busy={send.isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => send.mutate()}
        message={
          <>
            <p>
              You are about to send <strong>{campaign.name}</strong> to{' '}
              <strong>{audience.sendable} contacts</strong> on {campaign.channel === 'EMAIL' ? 'email' : 'WhatsApp'}.
            </p>
            <p className="mt-2">This cannot be recalled once it starts.</p>
          </>
        }
      />
    );
  }

  return (
    <Modal
      title={`Audience for ${campaign.name}`}
      subtitle="Everyone this would reach, and everyone it would skip."
      width={620}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!audience || audience.sendable === 0}
            onClick={() => setConfirming(true)}
          >
            Continue
          </button>
        </>
      }
    >
      {isLoading || !audience ? (
        <Loading rows={3} />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-3 gap-2">
            <Tile label="On the list" value={audience.total} />
            <Tile label="Will receive" value={audience.sendable} tone="good" />
            <Tile
              label="Skipped"
              value={audience.total - audience.sendable}
              tone={audience.total - audience.sendable > 0 ? 'warn' : undefined}
            />
          </div>

          <div className="card p-3">
            <p className="label mb-2">Why contacts are skipped</p>
            <dl className="flex flex-col gap-1.5 text-[13px]">
              <Line label="No consent for this channel" value={audience.noConsent} />
              <Line label="No address on this channel" value={audience.noAddress} />
              <Line label="Already sent this campaign" value={audience.alreadySent} />
              <Line label="Deactivated" value={audience.inactive} />
            </dl>
          </div>

          {audience.samples.length > 0 ? (
            <div className="card max-h-[200px] overflow-y-auto p-3">
              <p className="label mb-2">Examples</p>
              {audience.samples.map((sample) => (
                <p key={sample.id} className="text-[12px] text-ink-2">
                  <span className="font-medium">{sample.name}</span>{' '}
                  <span className="text-ink-3">{sample.address ?? 'no address'}</span> —{' '}
                  <span style={{ color: 'var(--amber)' }}>{sample.reason}</span>
                </p>
              ))}
            </div>
          ) : null}

          {audience.sendable === 0 ? (
            <ErrorNote
              message={
                // Naming the actual reason matters: "check consent" sends
                // someone hunting through contact records when the truth is
                // that this campaign has already gone out.
                audience.alreadySent === audience.total
                  ? 'Everyone on this list has already received this campaign. Create a new campaign to send again.'
                  : audience.noConsent > 0
                    ? 'Nobody on this list has consented on this channel. Update consent before sending.'
                    : 'Nobody on this list can be reached on this channel. Check their addresses first.'
              }
            />
          ) : null}
        </div>
      )}
    </Modal>
  );
}

function Tile({ label, value, tone }: { label: string; value: number; tone?: 'good' | 'warn' }) {
  const color = tone === 'good' ? 'var(--green)' : tone === 'warn' ? 'var(--amber)' : 'var(--ink)';
  return (
    <div className="card px-3 py-2.5">
      <p className="label">{label}</p>
      <p className="figure mt-1 text-[20px] font-semibold" style={{ color }}>
        {value}
      </p>
    </div>
  );
}

function Line({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between">
      <dt className="text-ink-2">{label}</dt>
      <dd className="figure" style={{ color: value > 0 ? 'var(--amber)' : 'var(--ink-3)' }}>
        {value}
      </dd>
    </div>
  );
}

function CampaignModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    code: '',
    name: '',
    channel: 'EMAIL' as Channel,
    projectId: '',
    templateId: '',
    contactListId: '',
    scheduledAt: '',
  });
  const [error, setError] = useState<string | null>(null);

  const { data: projects } = useQuery({
    queryKey: ['projects', 'options'],
    queryFn: () => api<Page<Project>>('/projects', { query: { limit: 100 } }),
  });
  const { data: templates } = useQuery({
    queryKey: ['templates', form.channel, 'approved'],
    queryFn: () => api<Template[]>('/templates', { query: { channel: form.channel, status: 'APPROVED' } }),
  });
  const { data: lists } = useQuery({
    queryKey: ['contact-lists'],
    queryFn: () => api<ContactList[]>('/contact-lists'),
  });

  const create = useMutation({
    mutationFn: () =>
      api('/campaigns', {
        method: 'POST',
        body: {
          ...form,
          projectId: form.projectId || undefined,
          templateId: form.templateId || undefined,
          contactListId: form.contactListId || undefined,
          scheduledAt: form.scheduledAt ? new Date(form.scheduledAt).toISOString() : undefined,
        },
      }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not create the campaign'),
  });

  return (
    <Modal
      title="New campaign"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!form.code || !form.name || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? 'Creating…' : 'Create campaign'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Code" required hint="Appears on every message this campaign sends">
            <input
              className="input font-mono uppercase"
              value={form.code}
              onChange={(event) => setForm((f) => ({ ...f, code: event.target.value.toUpperCase() }))}
              placeholder="FNP-FESTIVE-26"
            />
          </Field>
          <Field label="Channel" required>
            <select
              className="select"
              value={form.channel}
              onChange={(event) =>
                setForm((f) => ({ ...f, channel: event.target.value as Channel, templateId: '' }))
              }
            >
              <option value="EMAIL">Email</option>
              <option value="WHATSAPP">WhatsApp</option>
            </select>
          </Field>
        </div>

        <Field label="Name" required>
          <input
            className="input"
            value={form.name}
            onChange={(event) => setForm((f) => ({ ...f, name: event.target.value }))}
            placeholder="FNP Festive 2026 — Wave 1"
          />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Template" hint="Only approved templates appear here">
            <select
              className="select"
              value={form.templateId}
              onChange={(event) => setForm((f) => ({ ...f, templateId: event.target.value }))}
            >
              <option value="">Choose later</option>
              {(templates ?? []).map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Contact list">
            <select
              className="select"
              value={form.contactListId}
              onChange={(event) => setForm((f) => ({ ...f, contactListId: event.target.value }))}
            >
              <option value="">Choose later</option>
              {(lists ?? []).map((list) => (
                <option key={list.id} value={list.id}>
                  {list.name} ({list._count?.members ?? 0})
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Project">
            <select
              className="select"
              value={form.projectId}
              onChange={(event) => setForm((f) => ({ ...f, projectId: event.target.value }))}
            >
              <option value="">Not linked</option>
              {(projects?.items ?? []).map((project) => (
                <option key={project.id} value={project.id}>
                  {project.key} — {project.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Schedule">
            <input
              type="datetime-local"
              className="input"
              value={form.scheduledAt}
              onChange={(event) => setForm((f) => ({ ...f, scheduledAt: event.target.value }))}
            />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
