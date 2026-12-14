'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { relative } from '@/lib/format';
import type { TeamMemberSummary, UserRole } from '@/lib/types';
import { Avatar, ErrorNote, Field, Loading, Modal, useToast } from '@/components/ui';

import styles from './team.module.css';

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

  const { data: members, isLoading, isError } = useQuery({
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

  const canManage = can('users.manage');

  return (
    <div className={styles.page}>
      {toast}

      <header className={styles.hero}>
        <div>
          <h1>Team</h1>
          <p>Manage workspace members and their roles.</p>
        </div>
        {canManage ? (
          <button className="btn btn-primary" onClick={() => setInviting(true)}>
            + Invite someone
          </button>
        ) : null}
      </header>

      <section className={styles.directory} aria-labelledby="team-members">
        <h2 id="team-members">Members {members ? <span>{members.length}</span> : null}</h2>
        {isError ? <ErrorNote message="Could not load workspace members." /> : null}
        {members?.length === 0 ? <p className={styles.empty}>No workspace members to show.</p> : null}
        {members?.length ? (
          <>
            <div className={styles.columnHeadings} aria-hidden="true">
              <span>Member</span>
              <span>Role</span>
              <div className={styles.activity}><span>Open work</span><span>Last seen</span></div>
              <span>Account</span>
            </div>
            <ul>
              {members.map((member) => (
                <li key={member.id} className={styles.member}>
                  <div className={styles.identity}>
                    <Avatar name={member.name} hue={member.avatarHue} size={34} />
                    <div>
                      <h3>{member.name}{member.id === user?.id ? ' (you)' : ''}</h3>
                      <p>{member.email}</p>
                      {member.title ? <p>{member.title}</p> : null}
                    </div>
                  </div>
                  <div className={styles.role}>
                    <span>Role</span>
                    {canManage ? (
                      <select
                        aria-label={`Role for ${member.name}`}
                        className="select"
                        value={member.role}
                        onChange={(event) => update.mutate({ id: member.id, body: { role: event.target.value } })}
                      >
                        {ROLES.map((role) => (
                          <option key={role} value={role}>{role.replaceAll('_', ' ')}</option>
                        ))}
                      </select>
                    ) : <strong>{member.role.replaceAll('_', ' ')}</strong>}
                  </div>
                  <dl className={styles.activity}>
                    <div><dt>Open work</dt><dd>{member.openTasks ?? 0}</dd></div>
                    <div><dt>Last seen</dt><dd>{member.lastLoginAt ? relative(member.lastLoginAt) : 'Never'}</dd></div>
                  </dl>
                  <div className={styles.account}>
                    <span className={styles.status} data-active={member.isActive}>{member.isActive ? 'Active' : 'Inactive'}</span>
                    {canManage ? (
                      <button
                        className="btn btn-sm"
                        aria-label={`${member.isActive ? 'Deactivate' : 'Reactivate'} ${member.name}`}
                        onClick={() => update.mutate({ id: member.id, body: { isActive: !member.isActive } })}
                      >
                        {member.isActive ? 'Deactivate' : 'Reactivate'}
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      {(teams?.length ?? 0) > 0 ? (
        <section>
          <h2 className={styles.teamsHeading}>Teams</h2>
          <div className={styles.teams}>
            {(teams ?? []).map((team) => (
              <div key={team.id} className={styles.teamCard}>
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
