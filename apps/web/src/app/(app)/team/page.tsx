'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDate, relative } from '@/lib/format';
import type { TeamMemberSummary, UserRole } from '@/lib/types';
import { Avatar, ErrorNote, Field, Loading, Modal, useToast } from '@/components/ui';

const ROLES: UserRole[] = [
  'ADMIN',
  'PROJECT_MANAGER',
  'TEAM_LEAD',
  'DEVELOPER',
  'MARKETING',
  'AGENT',
  'VIEWER',
];

interface Team {
  id: string;
  name: string;
  description: string | null;
  members: { user: TeamMemberSummary }[];
  _count?: { projects: number };
}

export default function TeamPage() {
  const queryClient = useQueryClient();
  const { can, user } = useAuthStore();
  const { toast, success, failure } = useToast();
  const [inviting, setInviting] = useState(false);
  const [invited, setInvited] = useState<{ email: string; password: string } | null>(null);

  const { data: members, isLoading } = useQuery({
    queryKey: ['team', 'full'],
    queryFn: () => api<TeamMemberSummary[]>('/team', { query: { includeInactive: true } }),
  });

  const { data: teams } = useQuery({
    queryKey: ['teams'],
    queryFn: () => api<Team[]>('/teams'),
  });

  const update = useMutation({
    mutationFn: (input: { id: string; body: Record<string, unknown> }) =>
      api(`/team/${input.id}`, { method: 'PATCH', body: input.body }),
    onSuccess: () => {
      success('Updated');
      void queryClient.invalidateQueries({ queryKey: ['team'] });
    },
    onError: (error) => failure(error instanceof ApiError ? error.message : 'Could not update'),
  });

  if (isLoading) return <Loading rows={6} />;

  return (
    <div className="flex flex-col gap-5">
      {toast}

      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold">Team</h1>
          <p className="mt-0.5 text-[13px] text-ink-3">
            Roles decide what someone can do — including who is allowed to message a customer.
          </p>
        </div>
        {can('users.manage') ? (
          <button className="btn btn-primary" onClick={() => setInviting(true)}>
            + Invite someone
          </button>
        ) : null}
      </header>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Person</th>
              <th>Role</th>
              <th>Title</th>
              <th>Open work</th>
              <th>Last seen</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {(members ?? []).map((member) => (
              <tr key={member.id} style={member.isActive ? undefined : { opacity: 0.55 }}>
                <td>
                  <span className="flex items-center gap-2">
                    <Avatar name={member.name} hue={member.avatarHue} size={26} />
                    <span>
                      <span className="block font-medium">
                        {member.name}
                        {member.id === user?.id ? ' (you)' : ''}
                      </span>
                      <span className="block text-[12px] text-ink-3">{member.email}</span>
                    </span>
                  </span>
                </td>
                <td>
                  {can('users.manage') ? (
                    <select
                      className="select w-auto"
                      value={member.role}
                      onChange={(event) =>
                        update.mutate({ id: member.id, body: { role: event.target.value } })
                      }
                    >
                      {ROLES.map((role) => (
                        <option key={role} value={role}>
                          {role.replace('_', ' ')}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="badge" style={{ background: 'var(--surface-3)', color: 'var(--ink-2)' }}>
                      {member.role.replace('_', ' ')}
                    </span>
                  )}
                </td>
                <td className="text-ink-2">{member.title ?? '—'}</td>
                <td className="figure">{member.openTasks ?? 0}</td>
                <td className="text-[12px] text-ink-3">
                  {member.lastLoginAt ? relative(member.lastLoginAt) : 'Never'}
                </td>
                <td>
                  {can('users.manage') ? (
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        update.mutate({ id: member.id, body: { isActive: !member.isActive } })
                      }
                    >
                      {member.isActive ? 'Deactivate' : 'Reactivate'}
                    </button>
                  ) : (
                    <span className="badge" style={{ background: 'var(--surface-3)', color: 'var(--ink-3)' }}>
                      {member.isActive ? 'Active' : 'Inactive'}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(teams?.length ?? 0) > 0 ? (
        <section>
          <h2 className="label mb-2">Teams</h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {(teams ?? []).map((team) => (
              <div key={team.id} className="card p-4">
                <h3 className="text-[14px] font-semibold">{team.name}</h3>
                {team.description ? (
                  <p className="mt-1 text-[12px] text-ink-2">{team.description}</p>
                ) : null}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {team.members.map(({ user: member }) => (
                    <Avatar key={member.id} name={member.name} hue={member.avatarHue} size={24} />
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-ink-3">
                  {team.members.length} people · {team._count?.projects ?? 0} projects
                </p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {inviting ? (
        <InviteModal
          onClose={() => setInviting(false)}
          onInvited={(result) => {
            setInvited(result);
            void queryClient.invalidateQueries({ queryKey: ['team'] });
          }}
        />
      ) : null}

      {invited ? (
        <Modal
          title="Account created"
          subtitle="Hand this password over in person or through your password manager."
          onClose={() => setInvited(null)}
          footer={
            <button className="btn btn-primary" onClick={() => setInvited(null)}>
              Done
            </button>
          }
        >
          <div className="flex flex-col gap-2 text-[13px]">
            <p>
              <span className="label">Email</span> {invited.email}
            </p>
            <p className="card px-3 py-2 font-mono text-[13px]">{invited.password}</p>
            <p className="text-[12px] text-ink-3">
              It is shown once and not stored anywhere you can read it again. They should change it
              on first sign-in.
            </p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function InviteModal({
  onClose,
  onInvited,
}: {
  onClose: () => void;
  onInvited: (result: { email: string; password: string }) => void;
}) {
  const [form, setForm] = useState({ name: '', email: '', role: 'DEVELOPER' as UserRole, title: '' });
  const [error, setError] = useState<string | null>(null);

  const invite = useMutation({
    mutationFn: () =>
      api<{ temporaryPassword: string; user: { email: string } }>('/team/invite', {
        method: 'POST',
        body: { ...form, title: form.title || undefined },
      }),
    onSuccess: (result) => {
      onInvited({ email: result.user.email, password: result.temporaryPassword });
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not create the account'),
  });

  return (
    <Modal
      title="Invite someone"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!form.name || !form.email || invite.isPending}
            onClick={() => invite.mutate()}
          >
            {invite.isPending ? 'Creating…' : 'Create account'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}
        <Field label="Name" required>
          <input
            className="input"
            value={form.name}
            onChange={(event) => setForm((f) => ({ ...f, name: event.target.value }))}
          />
        </Field>
        <Field label="Email" required>
          <input
            type="email"
            className="input"
            value={form.email}
            onChange={(event) => setForm((f) => ({ ...f, email: event.target.value }))}
          />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Role" required>
            <select
              className="select"
              value={form.role}
              onChange={(event) => setForm((f) => ({ ...f, role: event.target.value as UserRole }))}
            >
              {ROLES.map((role) => (
                <option key={role} value={role}>
                  {role.replace('_', ' ')}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Title">
            <input
              className="input"
              value={form.title}
              onChange={(event) => setForm((f) => ({ ...f, title: event.target.value }))}
            />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
