'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import type { Channel, Communication, Contact, Page, Task, Template } from '@/lib/types';
import { ErrorNote, Field, Modal, Tabs, Toggle } from './ui';

interface ComposerProps {
  channel: Channel;
  task?: Task;
  contactId?: string;
  campaignId?: string;
  onClose: () => void;
  onSent: (message: string) => void;
}

type Step = 'compose' | 'preview';

/**
 * The composer.
 *
 * Two things make it more than a form. First, the confirmation step is not
 * optional — the sender sees the rendered message, the exact recipient and the
 * consent position before the button that sends it becomes available. Second,
 * the draft is kept in local storage per task and channel, so a mis-click or a
 * refresh does not throw away a carefully worded reply.
 */
export function Composer({ channel, task, contactId, campaignId, onClose, onSent }: ComposerProps) {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const draftKey = `orbit-draft:${channel}:${task?.id ?? contactId ?? 'adhoc'}`;

  const [step, setStep] = useState<Step>('compose');
  const [selectedContactId, setSelectedContactId] = useState(contactId ?? '');
  const [templateId, setTemplateId] = useState('');
  const [subject, setSubject] = useState('');
  const [html, setHtml] = useState('');
  const [htmlMode, setHtmlMode] = useState(false);
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [scheduledAt, setScheduledAt] = useState('');
  const [overrideConsent, setOverrideConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { data: contacts } = useQuery({
    queryKey: ['contacts', 'composer'],
    queryFn: () => api<Page<Contact>>('/contacts', { query: { limit: 200 } }),
  });

  const { data: templates } = useQuery({
    queryKey: ['templates', channel],
    queryFn: () => api<Template[]>('/templates', { query: { channel, status: 'APPROVED' } }),
  });

  const contact = contacts?.items.find((item) => item.id === selectedContactId);
  const template = templates?.find((item) => item.id === templateId);

  // Restore any draft for this task and channel.
  useEffect(() => {
    const saved = typeof window === 'undefined' ? null : window.localStorage.getItem(draftKey);
    if (!saved) return;
    try {
      const draft = JSON.parse(saved) as Record<string, string>;
      setSubject(draft.subject ?? '');
      setHtml(draft.html ?? '');
      setTemplateId(draft.templateId ?? '');
      if (draft.contactId) setSelectedContactId(draft.contactId);
      setNotice('Restored your unsent draft.');
    } catch {
      window.localStorage.removeItem(draftKey);
    }
  }, [draftKey]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!subject && !html && !templateId) return;
    const timer = setTimeout(() => {
      window.localStorage.setItem(
        draftKey,
        JSON.stringify({ subject, html, templateId, contactId: selectedContactId }),
      );
    }, 600);
    return () => clearTimeout(timer);
  }, [draftKey, subject, html, templateId, selectedContactId]);

  /** Values Orbit fills in automatically, shown so the sender can see them. */
  const autoValues = useMemo(
    () => ({
      FirstName: contact?.firstName ?? '',
      LastName: contact?.lastName ?? '',
      FullName: [contact?.firstName, contact?.lastName].filter(Boolean).join(' '),
      Email: contact?.email ?? '',
      Company: contact?.company ?? '',
      City: contact?.city ?? '',
      TaskId: task?.key ?? '',
      TaskTitle: task?.title ?? '',
      Assignee: task?.assignee?.name ?? user?.name ?? '',
      Sender: user?.name ?? '',
      '1': contact?.firstName ?? '',
      '2': task?.key ?? '',
      '3': task?.title ?? '',
    }),
    [contact, task, user],
  );

  const requiredVariables = template?.variables ?? [];
  const unresolved = requiredVariables.filter(
    (name) => !variables[name] && !autoValues[name as keyof typeof autoValues],
  );

  const recipient =
    channel === 'EMAIL'
      ? (contact?.email ?? '')
      : (contact?.whatsappNumber ?? contact?.mobile ?? '');

  const consentOk =
    !contact || (channel === 'EMAIL' ? contact.emailConsent : contact.whatsappConsent);

  const canSend =
    Boolean(recipient) &&
    (channel === 'WHATSAPP' ? Boolean(templateId) : Boolean(templateId || (subject && html))) &&
    unresolved.length === 0 &&
    (consentOk || overrideConsent);

  const body = () =>
    channel === 'EMAIL'
      ? {
          contactId: selectedContactId || undefined,
          taskId: task?.id,
          campaignId,
          templateId: templateId || undefined,
          subject: templateId ? undefined : subject,
          html: templateId ? undefined : html,
          variables: { ...variables },
          scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : undefined,
          overrideConsent: overrideConsent || undefined,
        }
      : {
          contactId: selectedContactId || undefined,
          taskId: task?.id,
          campaignId,
          templateId,
          variables: requiredVariables.map(
            (name) => variables[name] || autoValues[name as keyof typeof autoValues] || '',
          ),
          overrideConsent: overrideConsent || undefined,
        };

  const send = useMutation({
    mutationFn: () =>
      api<{ accepted: boolean; mock: boolean; error?: string; communication: Communication }>(
        channel === 'EMAIL' ? '/email/send' : '/whatsapp/send',
        { method: 'POST', body: body() },
      ),
    onSuccess: (result) => {
      window.localStorage.removeItem(draftKey);
      void queryClient.invalidateQueries({ queryKey: ['communications'] });
      void queryClient.invalidateQueries({ queryKey: ['activity'] });
      void queryClient.invalidateQueries({ queryKey: ['task'] });

      if (!result.accepted) {
        setError(
          `The provider rejected this message: ${result.error ?? 'no reason given'}. It is recorded as failed on the timeline.`,
        );
        setStep('compose');
        return;
      }
      onSent(
        scheduledAt
          ? `Scheduled for ${new Date(scheduledAt).toLocaleString()}`
          : result.mock
            ? 'Sent in mock mode — nothing left this machine'
            : 'Message sent',
      );
      onClose();
    },
    onError: (err) => {
      setError(err instanceof ApiError ? err.message : 'Could not send this message');
      setStep('compose');
    },
  });

  const test = useMutation({
    mutationFn: () => api('/email/test', { method: 'POST', body: body() }),
    onSuccess: () => setNotice(`Test copy sent to ${user?.email}`),
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Test send failed'),
  });

  return (
    <Modal
      title={channel === 'EMAIL' ? 'Send email' : 'Send WhatsApp message'}
      subtitle={
        task ? `From ${task.key} — ${task.title}` : 'Not linked to a task'
      }
      width={720}
      onClose={onClose}
      footer={
        step === 'compose' ? (
          <>
            {channel === 'EMAIL' ? (
              <button
                className="btn mr-auto"
                disabled={!canSend || test.isPending}
                onClick={() => {
                  setError(null);
                  test.mutate();
                }}
              >
                {test.isPending ? 'Sending…' : 'Send test to me'}
              </button>
            ) : null}
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={!canSend} onClick={() => setStep('preview')}>
              Review and send →
            </button>
          </>
        ) : (
          <>
            <button className="btn mr-auto" onClick={() => setStep('compose')}>
              ← Back to editing
            </button>
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={send.isPending} onClick={() => send.mutate()}>
              {send.isPending
                ? 'Sending…'
                : scheduledAt
                  ? 'Schedule this message'
                  : `Send to ${recipient}`}
            </button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}
        {notice ? (
          <p className="text-[12px]" style={{ color: 'var(--green)' }}>
            {notice}
          </p>
        ) : null}

        {step === 'compose' ? (
          <>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Recipient" required>
                <select
                  className="select"
                  value={selectedContactId}
                  onChange={(event) => setSelectedContactId(event.target.value)}
                >
                  <option value="">Choose a contact…</option>
                  {(contacts?.items ?? [])
                    .filter((item) => (channel === 'EMAIL' ? item.email : item.whatsappNumber ?? item.mobile))
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.firstName} {item.lastName} —{' '}
                        {channel === 'EMAIL' ? item.email : (item.whatsappNumber ?? item.mobile)}
                      </option>
                    ))}
                </select>
              </Field>

              <Field label="Template" required={channel === 'WHATSAPP'}>
                <select
                  className="select"
                  value={templateId}
                  onChange={(event) => {
                    setTemplateId(event.target.value);
                    const chosen = templates?.find((item) => item.id === event.target.value);
                    if (chosen && channel === 'EMAIL') {
                      setSubject(chosen.subject ?? '');
                      setHtml(chosen.html ?? '');
                    }
                  }}
                >
                  <option value="">{channel === 'EMAIL' ? 'Write it myself' : 'Choose a template…'}</option>
                  {(templates ?? []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            {contact && !consentOk ? (
              <div
                className="card px-3 py-2.5 text-[12px]"
                style={{ background: 'var(--amber-soft)', borderColor: 'var(--amber)', color: 'var(--amber)' }}
              >
                <p className="font-medium">
                  {contact.firstName} has not consented to {channel === 'EMAIL' ? 'email' : 'WhatsApp'}.
                </p>
                <p className="mt-1 leading-relaxed">
                  {channel === 'EMAIL'
                    ? 'Send only if this is a reply they asked for. The override is recorded against your name.'
                    : 'Meta requires opt-in before a business can message someone. Sending without it risks the number.'}
                </p>
                <div className="mt-2">
                  <Toggle
                    checked={overrideConsent}
                    onChange={setOverrideConsent}
                    label="This is a transactional reply they asked for"
                  />
                </div>
              </div>
            ) : null}

            {channel === 'EMAIL' ? (
              <>
                <Field label="Subject" required>
                  <input
                    className="input"
                    value={subject}
                    onChange={(event) => setSubject(event.target.value)}
                    disabled={Boolean(templateId)}
                    placeholder="An update on your order, {{FirstName}}"
                  />
                </Field>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="label">Body</span>
                    <Toggle checked={htmlMode} onChange={setHtmlMode} label="HTML source" />
                  </div>
                  {htmlMode || templateId ? (
                    <textarea
                      className="textarea font-mono text-[12px]"
                      value={html}
                      onChange={(event) => setHtml(event.target.value)}
                      disabled={Boolean(templateId)}
                      style={{ minHeight: 180 }}
                    />
                  ) : (
                    <textarea
                      className="textarea"
                      value={html.replace(/<[^>]+>/g, '')}
                      onChange={(event) =>
                        setHtml(
                          event.target.value
                            .split('\n\n')
                            .map((paragraph) => `<p>${paragraph.replace(/\n/g, '<br />')}</p>`)
                            .join(''),
                        )
                      }
                      style={{ minHeight: 180 }}
                      placeholder="Write the message. Use {{FirstName}} and {{TaskId}} to personalise it."
                    />
                  )}
                </div>
              </>
            ) : template ? (
              <div className="card p-3">
                <p className="label mb-1.5">Approved template</p>
                {template.headerText ? (
                  <p className="text-[13px] font-semibold">{template.headerText}</p>
                ) : null}
                <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed">{template.bodyText}</p>
                {template.footerText ? (
                  <p className="mt-2 text-[11px] text-ink-3">{template.footerText}</p>
                ) : null}
              </div>
            ) : null}

            {requiredVariables.length > 0 ? (
              <div>
                <p className="label mb-1.5">Personalisation</p>
                <div className="grid gap-2 md:grid-cols-2">
                  {requiredVariables.map((name) => {
                    const auto = autoValues[name as keyof typeof autoValues];
                    return (
                      <label key={name} className="flex flex-col gap-1">
                        <span className="text-[12px] text-ink-2">
                          <code className="font-mono">{`{{${name}}}`}</code>
                        </span>
                        <input
                          className="input"
                          value={variables[name] ?? ''}
                          placeholder={auto ? `${auto} (filled automatically)` : 'Needs a value'}
                          onChange={(event) =>
                            setVariables((current) => ({ ...current, [name]: event.target.value }))
                          }
                          style={
                            !auto && !variables[name] ? { borderColor: 'var(--red)' } : undefined
                          }
                        />
                      </label>
                    );
                  })}
                </div>
                {unresolved.length > 0 ? (
                  <p className="mt-1.5 text-[12px]" style={{ color: 'var(--red)' }}>
                    {unresolved.join(', ')} {unresolved.length === 1 ? 'has' : 'have'} no value. A
                    message with an empty variable will not be sent.
                  </p>
                ) : null}
              </div>
            ) : null}

            {channel === 'EMAIL' ? (
              <Field label="Schedule" hint="Leave empty to send now.">
                <input
                  type="datetime-local"
                  className="input"
                  value={scheduledAt}
                  onChange={(event) => setScheduledAt(event.target.value)}
                />
              </Field>
            ) : null}
          </>
        ) : (
          <ConfirmStep
            channel={channel}
            recipient={recipient}
            contactName={[contact?.firstName, contact?.lastName].filter(Boolean).join(' ')}
            subject={subject}
            html={html}
            template={template}
            variables={{ ...autoValues, ...variables }}
            task={task}
            scheduledAt={scheduledAt}
            overrideConsent={overrideConsent && !consentOk}
          />
        )}
      </div>
    </Modal>
  );
}

function ConfirmStep({
  channel,
  recipient,
  contactName,
  subject,
  html,
  template,
  variables,
  task,
  scheduledAt,
  overrideConsent,
}: {
  channel: Channel;
  recipient: string;
  contactName: string;
  subject: string;
  html: string;
  template?: Template;
  variables: Record<string, string>;
  task?: Task;
  scheduledAt: string;
  overrideConsent: boolean;
}) {
  const [tab, setTab] = useState<'rendered' | 'source'>('rendered');

  const fill = (text: string) =>
    text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_match, name: string) => variables[name] ?? `{{${name}}}`);

  const renderedSubject = fill(template?.subject ?? subject);
  const renderedHtml = fill(template?.html ?? html);
  const renderedWhatsApp = fill(template?.bodyText ?? '');

  return (
    <div className="flex flex-col gap-3">
      <div className="card p-3">
        <dl className="grid gap-2 text-[13px] md:grid-cols-2">
          <Row label="Channel" value={channel === 'EMAIL' ? 'Email via Marketing Cloud' : 'WhatsApp via Meta Cloud API'} />
          <Row label="To" value={`${contactName || 'Recipient'} · ${recipient}`} />
          <Row label="Template" value={template?.name ?? 'Written for this send'} />
          <Row label="Linked to" value={task ? `${task.key} — ${task.title}` : 'No task'} />
          {scheduledAt ? <Row label="Scheduled" value={new Date(scheduledAt).toLocaleString()} /> : null}
          <Row label="Recipients" value="1" />
        </dl>
      </div>

      {overrideConsent ? (
        <div
          className="card px-3 py-2 text-[12px]"
          style={{ background: 'var(--red-soft)', borderColor: 'var(--red)', color: 'var(--red)' }}
        >
          You are sending without consent on record. This is written to the audit log against your name.
        </div>
      ) : null}

      {channel === 'EMAIL' ? (
        <div>
          <Tabs
            active={tab}
            onChange={setTab}
            tabs={[
              { key: 'rendered', label: 'Preview' },
              { key: 'source', label: 'HTML' },
            ]}
          />
          <div className="card mt-2 max-h-[280px] overflow-y-auto p-3">
            <p className="mb-2 border-b pb-2 text-[13px] font-semibold">{renderedSubject}</p>
            {tab === 'rendered' ? (
              <div
                className="text-[13px] leading-relaxed"
                // The body is composed inside this workspace, and the preview
                // shows exactly what the recipient will get — a sanitised
                // preview would mislead about the message being sent.
                dangerouslySetInnerHTML={{ __html: renderedHtml }}
              />
            ) : (
              <pre className="whitespace-pre-wrap font-mono text-[11px] text-ink-2">{renderedHtml}</pre>
            )}
          </div>
        </div>
      ) : (
        <div className="card p-3" style={{ background: 'var(--green-soft)' }}>
          {template?.headerText ? (
            <p className="text-[13px] font-semibold">{fill(template.headerText)}</p>
          ) : null}
          <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed">{renderedWhatsApp}</p>
          {template?.footerText ? (
            <p className="mt-2 text-[11px] text-ink-3">{template.footerText}</p>
          ) : null}
          {template?.buttons?.length ? (
            <div className="mt-2 flex gap-1.5">
              {template.buttons.map((button) => (
                <span key={button.text} className="badge" style={{ background: 'var(--surface)', color: 'var(--blue)' }}>
                  {button.text}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="label shrink-0">{label}</dt>
      <dd className="min-w-0 flex-1 truncate">{value}</dd>
    </div>
  );
}
