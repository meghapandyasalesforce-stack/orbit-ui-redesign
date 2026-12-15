'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import type { Channel, Template } from '@/lib/types';
import { EmptyState, ErrorNote, Field, Loading, Modal, Tabs, useToast } from '@/components/ui';

const STATUS_TONE: Record<string, { bg: string; color: string }> = {
  DRAFT: { bg: 'var(--surface-3)', color: 'var(--ink-2)' },
  PENDING_APPROVAL: { bg: 'var(--amber-soft)', color: 'var(--amber)' },
  APPROVED: { bg: 'var(--green-soft)', color: 'var(--green)' },
  REJECTED: { bg: 'var(--red-soft)', color: 'var(--red)' },
  ARCHIVED: { bg: 'var(--surface-3)', color: 'var(--ink-3)' },
};

export default function TemplatesPage() {
  const queryClient = useQueryClient();
  const { can } = useAuthStore();
  const { toast, success, failure } = useToast();

  const [channel, setChannel] = useState<Channel>('EMAIL');
  const [editing, setEditing] = useState<Template | null>(null);
  const [creating, setCreating] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['templates', channel],
    queryFn: () => api<Template[]>('/templates', { query: { channel } }),
  });

  const sync = useMutation({
    mutationFn: () => api<{ created: number; updated: number; remote: number }>('/templates/whatsapp/sync', { method: 'POST' }),
    onSuccess: (result) => {
      success(`${result.remote} templates at Meta · ${result.created} added, ${result.updated} updated`);
      void queryClient.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Sync failed'),
  });

  const publish = useMutation({
    mutationFn: (id: string) => api(`/templates/${id}/publish`, { method: 'POST' }),
    onSuccess: () => {
      success('Published to Content Builder');
      void queryClient.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Publish failed'),
  });

  return (
    <div className="flex flex-col gap-3">
      {toast}

      <header className="orbit-page-header flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[20px] font-semibold">Templates</h1>
          <p className="mt-0.5 text-[13px] text-ink-3">
            Only approved templates can be sent. WhatsApp approvals live at Meta and are pulled in.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {channel === 'WHATSAPP' && can('templates.manage') ? (
            <button className="btn" disabled={sync.isPending} onClick={() => sync.mutate()}>
              {sync.isPending ? 'Syncing…' : 'Sync from Meta'}
            </button>
          ) : null}
          {can('templates.manage') ? (
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              + New template
            </button>
          ) : null}
        </div>
      </header>

      <Tabs<Channel>
        active={channel}
        onChange={setChannel}
        tabs={[
          { key: 'EMAIL', label: 'Email' },
          { key: 'WHATSAPP', label: 'WhatsApp' },
        ]}
      />

      {isLoading ? (
        <Loading rows={5} />
      ) : (data?.length ?? 0) === 0 ? (
        <EmptyState
          title={`No ${channel === 'EMAIL' ? 'email' : 'WhatsApp'} templates yet`}
          hint={channel === 'EMAIL' ? 'Create an email template to reuse it when sending from a task.' : 'Approved templates appear after syncing from Meta.'}
        />
      ) : (
        <ul className="card divide-y overflow-hidden" aria-label="Templates">
          {(data ?? []).map((template) => {
            const tone = STATUS_TONE[template.status];
            return (
              <li key={template.id} className="grid min-w-0 gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-[14px] font-semibold">{template.name}</h2>
                    <span className="badge" style={{ background: tone.bg, color: tone.color }}>
                      {template.status.replace('_', ' ')}
                    </span>
                  </div>

                  {template.subject ? (
                    <p className="mt-1.5 text-[12px] text-ink-2">
                      <span className="label">Subject</span> {template.subject}
                    </p>
                  ) : null}

                  <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-ink-2 empty:hidden">
                    {channel === 'EMAIL'
                      ? (template.html ?? '').replace(/<[^>]+>/g, ' ').slice(0, 200)
                      : template.bodyText}
                  </p>

                  {template.variables.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {template.variables.map((variable) => (
                        <span
                          key={variable}
                          className="badge"
                          style={{ background: 'var(--surface-3)', color: 'var(--ink-2)' }}
                        >
                          {`{{${variable}}}`}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2 empty:hidden">
                  {template.scope ? <span className="label">{template.scope}</span> : null}
                  {template.language ? <span className="label">{template.language}</span> : null}
                  {can('templates.manage') ? (
                    <span className="ml-auto flex gap-1">
                      {channel === 'EMAIL' ? (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => publish.mutate(template.id)}
                          title="Publish to Content Builder"
                        >
                          Publish
                        </button>
                      ) : null}
                      <button className="btn btn-sm" onClick={() => setEditing(template)}>
                        Edit
                      </button>
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {creating || editing ? (
        <TemplateModal
          template={editing ?? undefined}
          channel={channel}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={() => {
            success('Template saved');
            void queryClient.invalidateQueries({ queryKey: ['templates'] });
          }}
        />
      ) : null}
    </div>
  );
}

function TemplateModal({
  template,
  channel,
  onClose,
  onSaved,
}: {
  template?: Template;
  channel: Channel;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    name: template?.name ?? '',
    description: template?.description ?? '',
    subject: template?.subject ?? '',
    html: template?.html ?? '',
    language: template?.language ?? 'en',
    category: template?.category ?? 'UTILITY',
    headerText: template?.headerText ?? '',
    bodyText: template?.bodyText ?? '',
    footerText: template?.footerText ?? '',
    status: template?.status ?? 'DRAFT',
  });
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      api(template ? `/templates/${template.id}` : '/templates', {
        method: template ? 'PATCH' : 'POST',
        body: template ? form : { ...form, channel },
      }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not save the template'),
  });

  const isEmail = (template?.channel ?? channel) === 'EMAIL';

  return (
    <Modal
      title={template ? `Edit ${template.name}` : `New ${isEmail ? 'email' : 'WhatsApp'} template`}
      subtitle={
        isEmail
          ? 'Use {{FirstName}}, {{TaskId}}, {{TaskTitle}} and {{Assignee}} to personalise.'
          : 'WhatsApp uses positional variables: {{1}}, {{2}}. Meta must approve the wording.'
      }
      width={680}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!form.name || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : 'Save template'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Name" required>
            <input
              className="input"
              value={form.name}
              onChange={(event) => setForm((f) => ({ ...f, name: event.target.value }))}
              placeholder={isEmail ? 'Customer Follow-up' : 'order_dispatch_update'}
            />
          </Field>
          <Field label="Status">
            <select
              className="select"
              value={form.status}
              onChange={(event) => setForm((f) => ({ ...f, status: event.target.value as Template['status'] }))}
            >
              {['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ARCHIVED'].map((option) => (
                <option key={option} value={option}>
                  {option.replace('_', ' ')}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {isEmail ? (
          <>
            <Field label="Subject" required>
              <input
                className="input"
                value={form.subject}
                onChange={(event) => setForm((f) => ({ ...f, subject: event.target.value }))}
                placeholder="An update on your order, {{FirstName}}"
              />
            </Field>
            <Field label="HTML body" required>
              <textarea
                className="textarea font-mono text-[12px]"
                value={form.html}
                onChange={(event) => setForm((f) => ({ ...f, html: event.target.value }))}
                style={{ minHeight: 200 }}
                placeholder="<p>Hi {{FirstName}},</p>"
              />
            </Field>
          </>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Language">
                <input
                  className="input"
                  value={form.language}
                  onChange={(event) => setForm((f) => ({ ...f, language: event.target.value }))}
                />
              </Field>
              <Field label="Category">
                <select
                  className="select"
                  value={form.category}
                  onChange={(event) => setForm((f) => ({ ...f, category: event.target.value }))}
                >
                  {['UTILITY', 'MARKETING', 'AUTHENTICATION'].map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Header">
              <input
                className="input"
                value={form.headerText}
                onChange={(event) => setForm((f) => ({ ...f, headerText: event.target.value }))}
              />
            </Field>
            <Field label="Body" required>
              <textarea
                className="textarea"
                value={form.bodyText}
                onChange={(event) => setForm((f) => ({ ...f, bodyText: event.target.value }))}
                placeholder="Hello {{1}}, your order {{2}} has been dispatched and arrives by {{3}}."
              />
            </Field>
            <Field label="Footer">
              <input
                className="input"
                value={form.footerText}
                onChange={(event) => setForm((f) => ({ ...f, footerText: event.target.value }))}
                placeholder="Reply STOP to opt out"
              />
            </Field>
          </>
        )}

        <Field label="Description">
          <input
            className="input"
            value={form.description}
            onChange={(event) => setForm((f) => ({ ...f, description: event.target.value }))}
            placeholder="When to use this"
          />
        </Field>
      </div>
    </Modal>
  );
}
