'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from '@/lib/api';
import { consoleApi } from '@/lib/console-api';
import { initials, relative } from '@/lib/format';
import { ConfirmDialog, ErrorNote, Field, Loading, Modal, useToast } from '../ui';

import { ConsoleIcon } from './console-icon';
import styles from './tenant-admin-panel.module.css';

type PlanTier = 'TRIAL' | 'STANDARD' | 'ENTERPRISE';
type UserRole = 'ADMIN' | 'PROJECT_MANAGER' | 'TEAM_LEAD' | 'DEVELOPER' | 'MARKETING' | 'AGENT' | 'VIEWER';

interface TenantUsers {
  users: {
    id: string;
    name: string;
    email: string;
    role: UserRole;
    isActive: boolean;
    lastLoginAt: string | null;
  }[];
  seats: { admins: number; maxAdmins: number; users: number; maxUsers: number | null };
}

/**
 * Everything an operator does to a customer's account: seats, people,
 * suspension, and support access.
 *
 * One-time passwords are surfaced in a dialog that says plainly it will not be
 * shown again, because the alternative — operators keeping a copy somewhere —
 * is how shared credentials start.
 */
export function TenantAdminPanel({
  organizationId,
  tenant,
  onChanged,
}: {
  organizationId: string;
  tenant: {
    name: string;
    slug: string;
    isActive: boolean;
    plan: PlanTier;
    maxAdmins: number;
    maxUsers: number | null;
    maxProjects: number | null;
    suspendedReason: string | null;
    operatorNotes: string | null;
  };
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast, success, failure } = useToast();
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<{ title: string; email: string; password: string } | null>(null);
  const [suspending, setSuspending] = useState(false);
  const [reason, setReason] = useState('');
  const [support, setSupport] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['console', 'users', organizationId],
    queryFn: () => consoleApi<TenantUsers>(`/tenants/${organizationId}/users`),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['console'] });
    onChanged();
  };

  const setPlan = useMutation({
    mutationFn: (plan: PlanTier) =>
      consoleApi(`/tenants/${organizationId}`, { method: 'PATCH', body: { plan } }),
    onSuccess: () => {
      success('Plan updated');
      invalidate();
    },
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Could not change the plan'),
  });

  const setActive = useMutation({
    mutationFn: (input: { isActive: boolean; reason?: string }) =>
      consoleApi(`/tenants/${organizationId}/active`, { method: 'POST', body: input }),
    onSuccess: (_result, input) => {
      success(input.isActive ? 'Workspace reactivated' : 'Workspace suspended — every session ended');
      setSuspending(false);
      invalidate();
    },
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Could not change that'),
  });

  const resetPassword = useMutation({
    mutationFn: (userId: string) =>
      consoleApi<{ user: { email: string }; temporaryPassword: string }>(
        `/tenants/${organizationId}/users/${userId}/reset-password`,
        { method: 'POST' },
      ),
    onSuccess: (result) =>
      setSecret({
        title: 'Password reset',
        email: result.user.email,
        password: result.temporaryPassword,
      }),
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Reset failed'),
  });

  const setUserActive = useMutation({
    mutationFn: (input: { userId: string; isActive: boolean }) =>
      consoleApi(`/tenants/${organizationId}/users/${input.userId}/active`, {
        method: 'POST',
        body: { isActive: input.isActive },
      }),
    onSuccess: invalidate,
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Could not change that'),
  });

  const grantSupport = useMutation({
    mutationFn: (why: string) =>
      consoleApi<{ accessToken: string; expiresInMinutes: number }>(
        `/tenants/${organizationId}/support-access`,
        { method: 'POST', body: { reason: why } },
      ),
    onSuccess: (result) => {
      // Handed to the app in a new tab, read-only and short-lived.
      window.localStorage.setItem(
        'orbit-support-token',
        JSON.stringify({ accessToken: result.accessToken }),
      );
      success(`Support session opened for ${result.expiresInMinutes} minutes`);
      setSupport(false);
      setReason('');
    },
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Could not open support access'),
  });

  if (isLoading || !data) return <Loading rows={4} />;

  const adminSeatsFull = data.seats.admins >= data.seats.maxAdmins;

  return (
    <div className="flex flex-col gap-4">
      {toast}

      <div className={styles.summary}>
        <div className={styles.summaryCard}>
          <h2 className={styles.cardTitle}><ConsoleIcon name="layers" />Plan</h2>
          <select
            className={`select ${styles.planSelect}`}
            aria-label="Workspace plan"
            value={tenant.plan}
            onChange={(event) => setPlan.mutate(event.target.value as PlanTier)}
          >
            <option value="TRIAL">Trial</option>
            <option value="STANDARD">Standard</option>
            <option value="ENTERPRISE">Enterprise</option>
          </select>
          <p className="mt-2 text-[11px] text-ink-3">
            Projects {tenant.maxProjects ?? 'unlimited'}
          </p>
        </div>

        <div className={styles.summaryCard}>
          <h2 className={styles.cardTitle}><ConsoleIcon name="orgs" />Admin seats</h2>
          <p
            className="figure mt-1.5 text-[20px] font-semibold"
            style={{ color: adminSeatsFull ? 'var(--amber)' : 'var(--ink)' }}
          >
            {data.seats.admins}/{data.seats.maxAdmins}
          </p>
          <p className="mt-1 text-[11px] text-ink-3">
            {data.seats.users} of {data.seats.maxUsers ?? 'unlimited'} users
          </p>
        </div>

        <div className={styles.summaryCard}>
          <h2 className={styles.cardTitle}><ConsoleIcon name="pulse" />Status</h2>
          <p
            className={styles.status}
            data-active={tenant.isActive}
          >
            {tenant.isActive ? 'Active' : 'Suspended'}
          </p>
          {tenant.suspendedReason ? (
            <p className="mt-1 text-[11px]" style={{ color: 'var(--red)' }}>
              {tenant.suspendedReason}
            </p>
          ) : null}
          <button
            className="btn btn-sm mt-2"
            onClick={() =>
              tenant.isActive ? setSuspending(true) : setActive.mutate({ isActive: true })
            }
          >
            {tenant.isActive ? 'Suspend' : 'Reactivate'}
          </button>
        </div>
      </div>

      <section className={styles.people} aria-labelledby="console-people-title">
        <div className={styles.peopleHeader}>
          <h2 id="console-people-title" className={styles.cardTitle}><ConsoleIcon name="orgs" />People</h2>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-sm btn-primary" onClick={() => setCreating(true)}>
              <ConsoleIcon name="plus" />Add user
            </button>
            <button className="btn btn-sm" onClick={() => setSupport(true)}>
              Open support session
            </button>
          </div>
        </div>
        <div className={styles.peopleTableWrap}>
          <table className={`table ${styles.peopleTable}`}>
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Last seen</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((user) => (
                <tr key={user.id} style={user.isActive ? undefined : { opacity: 0.55 }}>
                  <td className={styles.person}>
                    <div className={styles.identity}>
                      <span className={styles.avatar} aria-hidden="true">{initials(user.name)}</span>
                      <div>
                        <span className="block font-medium">{user.name}</span>
                        <span className="block text-[11px] text-ink-3">{user.email}</span>
                      </div>
                    </div>
                  </td>
                  <td data-label="Role">
                    <span
                      className="badge"
                      style={
                        user.role === 'ADMIN'
                          ? { background: 'var(--amber-soft)', color: 'var(--amber)' }
                          : { background: 'var(--surface-3)', color: 'var(--ink-2)' }
                      }
                    >
                      {user.role.replace('_', ' ')}
                    </span>
                  </td>
                  <td data-label="Last seen" className="text-[12px] text-ink-3">
                    {user.lastLoginAt ? relative(user.lastLoginAt) : 'never'}
                  </td>
                  <td data-label="Status"><span className={styles.status} data-active={user.isActive}>{user.isActive ? 'Active' : 'Off'}</span></td>
                  <td className={styles.personActions}>
                    <span className="flex flex-wrap gap-1">
                      <button
                        className="btn btn-sm"
                        onClick={() => resetPassword.mutate(user.id)}
                        disabled={resetPassword.isPending}
                      >
                        Reset password
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => setUserActive.mutate({ userId: user.id, isActive: !user.isActive })}
                      >
                        {user.isActive ? 'Disable' : 'Enable'}
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {creating ? (
        <CreateUserModal
          organizationId={organizationId}
          adminSeatsFull={adminSeatsFull}
          onClose={() => setCreating(false)}
          onCreated={(result) => {
            setSecret({ title: 'User created', email: result.email, password: result.password });
            invalidate();
          }}
        />
      ) : null}

      {secret ? (
        <Modal
          title={secret.title}
          subtitle="Shown once. Nobody — including you — can read it back."
          onClose={() => setSecret(null)}
          footer={
            <button className="btn btn-primary" onClick={() => setSecret(null)}>
              Done
            </button>
          }
        >
          <div className="flex flex-col gap-2 text-[13px]">
            <p>
              <span className="label">Account</span> {secret.email}
            </p>
            <p className="card px-3 py-2 font-mono text-[14px]">{secret.password}</p>
            <p className="text-[12px] text-ink-3">
              Send it through a password manager, not email or chat. They should change it on first
              sign in.
            </p>
          </div>
        </Modal>
      ) : null}

      {suspending ? (
        <ConfirmDialog
          title={`Suspend ${tenant.name}?`}
          danger
          confirmLabel="Suspend"
          busy={setActive.isPending}
          onCancel={() => setSuspending(false)}
          onConfirm={() => setActive.mutate({ isActive: false, reason })}
          message={
            <div className="flex flex-col gap-2">
              <p>
                Everyone in this workspace is signed out immediately and cannot sign back in. Their
                data is untouched.
              </p>
              <input
                className="input"
                placeholder="Reason — shown to them at the login screen"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          }
        />
      ) : null}

      {support ? (
        <ConfirmDialog
          title="Open a support session"
          confirmLabel="Open session"
          busy={grantSupport.isPending}
          onCancel={() => setSupport(false)}
          onConfirm={() => grantSupport.mutate(reason)}
          message={
            <div className="flex flex-col gap-2">
              <p>
                Fifteen minutes, read-only, into {tenant.name}. The reason is written to
                <em> their </em> audit log, where the customer can see it.
              </p>
              <input
                className="input"
                placeholder="Why you need to look — at least 8 characters"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          }
        />
      ) : null}
    </div>
  );
}

function CreateUserModal({
  organizationId,
  adminSeatsFull,
  onClose,
  onCreated,
}: {
  organizationId: string;
  adminSeatsFull: boolean;
  onClose: () => void;
  onCreated: (result: { email: string; password: string }) => void;
}) {
  const [form, setForm] = useState({ name: '', email: '', role: 'ADMIN' as UserRole, title: '' });
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      consoleApi<{ user: { email: string }; temporaryPassword: string }>(
        `/tenants/${organizationId}/users`,
        { method: 'POST', body: { ...form, title: form.title || undefined } },
      ),
    onSuccess: (result) => {
      onCreated({ email: result.user.email, password: result.temporaryPassword });
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not create the user'),
  });

  return (
    <Modal
      title="Add a user"
      subtitle="They get a one-time password to change on first sign in."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!form.name || !form.email || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? 'Creating…' : 'Create'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}
        {adminSeatsFull && form.role === 'ADMIN' ? (
          <ErrorNote message="Admin seats are full on this plan. Raise the cap or disable an existing admin." />
        ) : null}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Name" required>
            <input className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </Field>
          <Field label="Email" required>
            <input
              type="email"
              className="input"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Role" required>
            <select
              className="select"
              value={form.role}
              onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as UserRole }))}
            >
              {['ADMIN', 'PROJECT_MANAGER', 'TEAM_LEAD', 'DEVELOPER', 'MARKETING', 'AGENT', 'VIEWER'].map(
                (role) => (
                  <option key={role} value={role}>
                    {role.replace('_', ' ')}
                  </option>
                ),
              )}
            </select>
          </Field>
          <Field label="Title">
            <input className="input" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
