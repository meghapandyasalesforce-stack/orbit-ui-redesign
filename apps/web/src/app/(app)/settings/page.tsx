'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import type { Label, WorkflowStatus } from '@/lib/types';
import { Avatar, ErrorNote, Field, Loading, Modal, Tabs, useToast } from '@/components/ui';

import styles from './settings.module.css';

type TabKey = 'setup' | 'profile' | 'organization' | 'workflow' | 'messaging';

interface SetupState {
  setupStep: number;
  organization: { name: string; timezone: string };
  completed: Record<string, boolean>;
}

interface CustomField {
  id: string;
  key: string;
  label: string;
  type: string;
  options: string[];
  isRequired: boolean;
}

export default function SettingsPage() {
  const { user, can } = useAuthStore();
  const [tab, setTab] = useState<TabKey>('setup');
  const tabs: { key: TabKey; label: string }[] = [
    { key: 'setup', label: 'Setup' },
    { key: 'profile', label: 'Profile' },
    ...(can('settings.manage') ? [{ key: 'organization' as TabKey, label: 'Organisation' }] : []),
    ...(can('workflow.manage') ? [{ key: 'workflow' as TabKey, label: 'Workflow' }] : []),
    ...(can('comms.read') ? [{ key: 'messaging' as TabKey, label: 'Client messaging' }] : []),
  ];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>Settings</h1>
        <p>
          <span>{user?.organization.name}</span>
          <span>{user?.email}</span>
        </p>
      </header>

      <Tabs<TabKey> className={styles.tabs} active={tab} onChange={setTab} tabs={tabs} />
      <nav className={styles.mobileTabs} aria-label="Settings sections">
        {tabs.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>
            {key === 'organization' ? 'Org' : key === 'messaging' ? 'Messaging' : label}
          </button>
        ))}
      </nav>

      {tab === 'setup' ? <SetupWizard /> : null}
      {tab === 'profile' ? <ProfilePanel /> : null}
      {tab === 'organization' ? <OrganizationPanel /> : null}
      {tab === 'workflow' ? <WorkflowPanel /> : null}
      {tab === 'messaging' ? <MessagingPanel /> : null}
    </div>
  );
}

/**
 * Where the messaging surface lives now.
 *
 * These are set-up-once tools and a history — a contact book, reusable copy, a
 * record of what went out. They earn a place in Settings, not four slots in a
 * sidebar for a tool whose job is delivering projects. Sending itself happens
 * on the task, which is the only place it has ever made sense.
 */
function MessagingPanel() {
  const { can } = useAuthStore();

  const areas = [
    {
      href: '/contacts',
      title: 'Contacts',
      group: 'Prepare messages',
      icon: 'M5 3h14v18H5z M2 7h4m-4 5h4m-4 5h4 M10 15h5 M12.5 7a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
      hint: 'Manage contacts and their consent for each channel.',
      permission: 'contacts.read',
    },
    {
      href: '/templates',
      title: 'Templates',
      group: 'Prepare messages',
      icon: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6m-6 4h6',
      hint: 'Manage reusable email and WhatsApp templates and their approvals.',
      permission: 'templates.read',
    },
    {
      href: '/communications',
      title: 'Message history',
      group: 'Message activity',
      icon: 'M3 5h18v12H3z M3 6l9 6 9-6 M7 21h10',
      hint: 'Review sent messages and their delivery status.',
      permission: 'comms.read',
    },
    {
      href: '/whatsapp',
      title: 'WhatsApp inbox',
      group: 'Message activity',
      icon: 'M4 4h16v12H9l-5 4z M8 9h8m-8 3h5',
      hint: 'Read and reply to customer WhatsApp messages.',
      permission: 'comms.read',
    },
    {
      href: '/campaigns',
      title: 'Campaigns',
      group: 'Message activity',
      icon: 'M3 9h5l11-5v16l-11-5H3z M7 15l2 5 M21 9l2-1m-2 7 2 1',
      hint: 'Manage bulk sends to contact lists.',
      permission: 'campaigns.read',
    },
  ].filter((area) => can(area.permission));

  return (
    <div className={styles.messaging}>
      {areas.length > 0 ? (
        <nav className={styles.messagingLinks} aria-label="Client messaging tools">
          {['Prepare messages', 'Message activity'].map((group) => {
            const items = areas.filter((area) => area.group === group);
            if (items.length === 0) return null;

            return (
              <section key={group} className={styles.messagingGroup}>
                <h2>{group}</h2>
                <ul>
                  {items.map((area) => (
                    <li key={area.href}>
                      <Link href={area.href}>
                        <span className={styles.messagingIcon} aria-hidden="true">
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                            <path d={area.icon} />
                          </svg>
                        </span>
                        <div>
                          <strong>{area.title}</strong>
                          <p>{area.hint}</p>
                        </div>
                        <span className={styles.messagingArrow} aria-hidden="true">→</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </nav>
      ) : null}

      <section className={styles.messagingIntro} aria-labelledby="messaging-guide">
        <div>
          <h2 id="messaging-guide">Sending happens on the task</h2>
          <p>
            Open a task and choose <strong>Send email</strong> or <strong>Send WhatsApp</strong>.
            Delivery and open events appear on that task&apos;s timeline.
          </p>
        </div>
        {can('tasks.read') ? <Link className="btn btn-primary" href="/tasks">Go to tasks</Link> : null}
      </section>
    </div>
  );
}

/**
 * The first-run checklist.
 *
 * Presented as a list of what is done rather than a wizard that blocks the app:
 * a team that already has a project should not be walked through creating one,
 * and an admin who wants to skip WhatsApp for now should be able to.
 */
function SetupWizard() {
  const { can } = useAuthStore();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin', 'setup'],
    queryFn: () => api<SetupState>('/admin/setup'),
  });

  if (isLoading) return <Loading rows={5} />;
  if (isError || !data) return <ErrorNote message="Could not load workspace setup." />;

  const steps = [
    {
      key: 'organization',
      title: 'Name the workspace',
      hint: `Currently "${data.organization.name}" in ${data.organization.timezone}.`,
      href: null,
    },
    { key: 'team', title: 'Invite the team', hint: 'Roles decide who can message a customer.', href: '/team' },
    {
      key: 'sfmc',
      title: 'Connect Salesforce Marketing Cloud',
      hint: 'Credentials live in the backend environment; test the connection from Admin.',
      href: '/admin',
    },
    {
      key: 'whatsapp',
      title: 'Connect WhatsApp',
      hint: 'Meta Cloud API: access token, phone number id and a webhook secret.',
      href: '/admin',
    },
    { key: 'project', title: 'Create the first project', hint: 'Its key becomes the issue prefix.', href: '/projects' },
    { key: 'contacts', title: 'Add contacts', hint: 'Import a CSV, or add a few by hand.', href: '/contacts' },
    { key: 'templates', title: 'Write a template', hint: 'Approved templates are the only ones that send.', href: '/templates' },
  ];

  const done = steps.filter((step) => data.completed[step.key]).length;

  return (
    <section className={styles.setup} aria-labelledby="setup-progress">
      <header className={styles.progress}>
        <h2 id="setup-progress">Workspace setup</h2>
        <div className={styles.progressSummary}>
          <p><strong>{done} of {steps.length}</strong> steps complete</p>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-label="Workspace setup progress"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={done}
          >
            <span style={{ width: `${(done / steps.length) * 100}%` }} />
          </div>
        </div>
      </header>

      <ol className={styles.checklist} aria-label="Setup checklist">
        {steps.map((step) => {
          const complete = data.completed[step.key];
          return (
            <li key={step.key} className={styles.step}>
              <span className={styles.indicator} data-complete={Boolean(complete)} role="img" aria-label={complete ? 'Complete' : 'Pending'}>
                {complete ? '✓' : '·'}
              </span>
              <div>
                <h3>{step.title}</h3>
                <p>{step.hint}</p>
              </div>
              {step.href && !complete && can('settings.manage') ? (
                <Link className={`btn btn-sm ${styles.stepAction}`} href={step.href} aria-label={`Set up: ${step.title}`}>
                  Set up →
                </Link>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function ProfilePanel() {
  const { user } = useAuthStore();
  const { toast, success } = useToast();
  const [changingPassword, setChangingPassword] = useState(false);
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: () =>
      api('/auth/change-password', {
        method: 'POST',
        body: { currentPassword: form.currentPassword, newPassword: form.newPassword },
      }),
    onSuccess: () => {
      setChangingPassword(false);
      success('Password changed — every other device has been signed out');
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not change the password'),
  });

  const closePassword = useCallback(() => {
    if (change.isPending) return;
    setChangingPassword(false);
    setForm({ currentPassword: '', newPassword: '', confirm: '' });
    setError(null);
  }, [change.isPending]);

  const permissions = user?.permissions ?? [];
  const permissionGroups = new Map<string, string[]>();
  for (const permission of permissions) {
    const area = permission.split('.')[0];
    const items = permissionGroups.get(area) ?? [];
    items.push(permission);
    permissionGroups.set(area, items);
  }

  const mismatch = form.newPassword.length > 0 && form.newPassword !== form.confirm;

  return (
    <div className={styles.profileLayout}>
      {toast}

      <section className={styles.profileCard} aria-labelledby="settings-account">
        <header className={styles.profileTop}>
          <div className={styles.profileIdentity}>
            {user ? <Avatar name={user.name} hue={user.avatarHue} size={40} /> : null}
            <div>
              <h2 id="settings-account">{user?.name ?? 'Your account'}</h2>
              <p>{user?.title || user?.organization.name}</p>
            </div>
          </div>
          <button className="btn btn-primary" onClick={() => setChangingPassword(true)}>Change password</button>
        </header>
        <dl className={styles.accountFacts}>
          <div className={styles.profileRow}><dt>Email</dt><dd>{user?.email}</dd></div>
          <div className={styles.profileRow}><dt>Role</dt><dd>{user?.role.replaceAll('_', ' ')}</dd></div>
        </dl>
        {permissions.length > 0 ? (
          <>
            <details className={styles.permissions} open>
              <summary>Permissions <span>{permissions.length}</span></summary>
              <div className={styles.permissionGroups}>
                {Array.from(permissionGroups, ([area, items]) => (
                  <div key={area} className={styles.permissionGroup}>
                    <h3>{area}</h3>
                    <ul>
                      {items.map((permission) => <li key={permission}>{permission}</li>)}
                    </ul>
                  </div>
                ))}
              </div>
            </details>
            <ul className={styles.permissionOverview} aria-label="Permission counts by area">
              {Array.from(permissionGroups, ([area, items]) => (
                <li key={area}><span>{area}</span><strong>{items.length}</strong></li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      {changingPassword ? (
        <Modal
          title="Change password"
          onClose={closePassword}
          footer={
            <>
              <button className="btn" onClick={closePassword} disabled={change.isPending}>Cancel</button>
              <button
                className="btn btn-primary"
                disabled={!form.currentPassword || form.newPassword.length < 8 || mismatch || change.isPending}
                onClick={() => {
                  setError(null);
                  change.mutate();
                }}
              >
                {change.isPending ? 'Changing…' : 'Change password'}
              </button>
            </>
          }
        >
          <div className={styles.passwordFields}>
            {error ? <ErrorNote message={error} /> : null}
            <Field label="Current password">
              <input
                type="password"
                autoComplete="current-password"
                className="input"
                value={form.currentPassword}
                onChange={(event) => setForm((f) => ({ ...f, currentPassword: event.target.value }))}
              />
            </Field>
            <Field label="New password" hint="At least 8 characters">
              <input
                type="password"
                autoComplete="new-password"
                className="input"
                value={form.newPassword}
                onChange={(event) => setForm((f) => ({ ...f, newPassword: event.target.value }))}
              />
            </Field>
            <Field label="Confirm new password">
              <input
                type="password"
                autoComplete="new-password"
                className="input"
                value={form.confirm}
                onChange={(event) => setForm((f) => ({ ...f, confirm: event.target.value }))}
              />
            </Field>
            {mismatch ? (
              <p className="text-[12px]" style={{ color: 'var(--red)' }}>
                The two new passwords do not match.
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function OrganizationPanel() {
  const queryClient = useQueryClient();
  const { toast, success } = useToast();
  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('');

  const { data } = useQuery({
    queryKey: ['admin', 'organization'],
    queryFn: async () => {
      const organization = await api<{
        name: string;
        timezone: string;
        slug: string;
        _count: Record<string, number>;
      }>('/admin/organization');
      setName(organization.name);
      setTimezone(organization.timezone);
      return organization;
    },
  });

  const save = useMutation({
    mutationFn: () => api('/admin/organization', { method: 'PATCH', body: { name, timezone } }),
    onSuccess: () => {
      success('Organisation updated');
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
  });

  if (!data) return <Loading rows={4} />;

  return (
    <div className={styles.organisation}>
      {toast}
      <section className={styles.organisationTotals} aria-labelledby="workspace-totals">
        <h2 id="workspace-totals">Workspace totals</h2>
        <dl>
          {Object.entries(data._count).map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <form className={styles.organisationForm} onSubmit={(event) => {
        event.preventDefault();
        if (!save.isPending) save.mutate();
      }}>
        <h2>Organisation</h2>
        <div className={styles.organisationFields}>
          <Field label="Name">
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="Timezone" hint="Used for due dates and scheduled sends">
            <input className="input" value={timezone} onChange={(event) => setTimezone(event.target.value)} />
          </Field>
        </div>
        <button className="btn btn-primary" type="submit" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      </form>
    </div>
  );
}

function WorkflowPanel() {
  const queryClient = useQueryClient();
  const { toast, success, failure } = useToast();
  const [newStatus, setNewStatus] = useState({ name: '', category: 'TODO' });
  const [newLabel, setNewLabel] = useState('');

  const { data: statuses } = useQuery({
    queryKey: ['statuses', 'org'],
    queryFn: () => api<WorkflowStatus[]>('/workflow/statuses'),
  });
  const { data: labels } = useQuery({
    queryKey: ['labels'],
    queryFn: () => api<Label[]>('/workflow/labels'),
  });
  const { data: fields } = useQuery({
    queryKey: ['custom-fields'],
    queryFn: () => api<CustomField[]>('/workflow/custom-fields'),
  });

  const addStatus = useMutation({
    mutationFn: () => api('/workflow/statuses', { method: 'POST', body: newStatus }),
    onSuccess: () => {
      success('Status added');
      setNewStatus({ name: '', category: 'TODO' });
      void queryClient.invalidateQueries({ queryKey: ['statuses'] });
    },
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Could not add the status'),
  });

  const deleteStatus = useMutation({
    mutationFn: (id: string) => api(`/workflow/statuses/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      success('Status removed');
      void queryClient.invalidateQueries({ queryKey: ['statuses'] });
    },
    onError: (error) =>
      failure(error instanceof ApiError ? error.message : 'Could not remove that status'),
  });

  const addLabel = useMutation({
    mutationFn: () => api('/workflow/labels', { method: 'POST', body: { name: newLabel } }),
    onSuccess: () => {
      setNewLabel('');
      void queryClient.invalidateQueries({ queryKey: ['labels'] });
    },
  });

  return (
    <div className={styles.workflow}>
      {toast}
      <dl className={styles.workflowSummary} aria-label="Workflow summary">
        <div><dt>Board columns</dt><dd>{statuses?.length ?? '—'}</dd></div>
        <div><dt>Labels</dt><dd>{labels?.length ?? '—'}</dd></div>
        <div><dt>Custom fields</dt><dd>{fields?.length ?? '—'}</dd></div>
      </dl>

      <section className={`${styles.workflowSection} ${styles.workflowBoard}`}>
        <h2>Board columns</h2>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
          Reports use the column category to identify completed issues. Move issues before removing a column.
        </p>
        <div className={`${styles.workflowList} ${styles.boardColumnList}`}>
          {(statuses ?? []).map((status) => (
            <div key={status.id} className="flex flex-wrap items-center gap-2">
              <span className="badge" style={{ background: `${status.color}1f`, color: status.color }}>
                {status.name}
              </span>
              <span className={styles.columnCategory}>{status.category.replaceAll('_', ' ')}</span>
              {status.isDefault ? <span className="label">default</span> : null}
              <button
                className="btn btn-ghost btn-sm ml-auto"
                aria-label={`Remove ${status.name} column`}
                onClick={() => deleteStatus.mutate(status.id)}
              >
                ✕
              </button>
            </div>
          ))}
        </div>

        <div className={styles.formRow}>
          <input
            className="input"
            placeholder="New column name"
            aria-label="New column name"
            value={newStatus.name}
            onChange={(event) => setNewStatus((s) => ({ ...s, name: event.target.value }))}
          />
          <select
            className="select"
            aria-label="New column category"
            value={newStatus.category}
            onChange={(event) => setNewStatus((s) => ({ ...s, category: event.target.value }))}
          >
            {['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED'].map((option) => (
              <option key={option} value={option}>
                {option.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
          <button className="btn btn-primary" aria-label="Add board column" disabled={!newStatus.name || addStatus.isPending} onClick={() => addStatus.mutate()}>
            Add
          </button>
        </div>
      </section>

      <section className={styles.workflowSection}>
        <h2>Labels</h2>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {(labels ?? []).map((label) => (
            <span
              key={label.id}
              className="badge"
              style={{ background: `${label.color}1a`, color: label.color }}
            >
              {label.name} · {label._count?.tasks ?? 0}
            </span>
          ))}
        </div>
        <div className={styles.formRow}>
          <input
            className="input"
            placeholder="New label"
            aria-label="New label"
            value={newLabel}
            onChange={(event) => setNewLabel(event.target.value)}
          />
          <button className="btn btn-primary" aria-label="Add label" disabled={!newLabel || addLabel.isPending} onClick={() => addLabel.mutate()}>
            Add
          </button>
        </div>
      </section>

      <section className={styles.workflowSection}>
        <h2>Custom fields on tasks</h2>
        <p className="mt-1 text-[12px] text-ink-2">
          Dropdown fields accept only their configured options.
        </p>
        <div className={styles.workflowList}>
          {(fields ?? []).map((field) => (
            <div key={field.id} className="flex flex-wrap items-center gap-2 text-[13px]">
              <code className="font-mono text-[12px] text-ink-3">{field.key}</code>
              <span className="font-medium">{field.label}</span>
              <span className="badge" style={{ background: 'var(--surface-3)', color: 'var(--ink-2)' }}>
                {field.type}
              </span>
              {field.options.length > 0 ? (
                <span className="text-[12px] text-ink-3">{field.options.join(', ')}</span>
              ) : null}
              {field.isRequired ? (
                <span className="badge" style={{ background: 'var(--red-soft)', color: 'var(--red)' }}>
                  required
                </span>
              ) : null}
            </div>
          ))}
          {(fields ?? []).length === 0 ? (
            <p className="text-[13px] text-ink-3">None defined.</p>
          ) : null}
        </div>
      </section>
    </div>
  );
}
