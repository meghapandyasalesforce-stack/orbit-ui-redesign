'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { buildUrl, login } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';

type Mode = 'login' | 'forgot' | 'sent' | 'reset';

/** POST helper for the public password endpoints; returns the parsed JSON body. */
async function postPublic(path: string, body: unknown): Promise<{ email?: string }> {
  const response = await fetch(buildUrl(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 429) {
      throw new Error('Too many attempts. Please wait a minute and try again.');
    }
    const message = data?.error?.message ?? data?.message;
    throw new Error(
      (Array.isArray(message) ? message.join(', ') : message) ??
        'Something went wrong. Please try again.',
    );
  }
  return data ?? {};
}

function LoginCard() {
  const router = useRouter();
  const params = useSearchParams();
  const { setSession, user, hydrated } = useAuthStore();

  const resetToken = params.get('reset') ?? '';
  const [mode, setMode] = useState<Mode>(
    resetToken ? 'reset' : params.get('forgot') ? 'forgot' : 'login',
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (hydrated && user) router.replace('/dashboard');
  }, [hydrated, user, router]);

  const go = (next: Mode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const submitLogin = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      setSession(await login(email, password));
      router.replace('/dashboard');
    });
  };

  const submitForgot = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await postPublic('/auth/forgot-password', { email });
      setMode('sent');
    });
  };

  const submitReset = (event: React.FormEvent) => {
    event.preventDefault();
    if (newPassword.length < 8) return setError('Password must be at least 8 characters.');
    if (newPassword !== confirm) return setError('The two passwords do not match.');
    void run(async () => {
      const result = await postPublic('/auth/reset-password', { token: resetToken, newPassword });
      if (result.email) setEmail(result.email);
      setPassword('');
      setNewPassword('');
      setConfirm('');
      router.replace('/login');
      setMode('login');
      setNotice('Your password has been changed. Sign in with the new password.');
    });
  };

  const heading: Record<Mode, [string, string]> = {
    login: ['Sign in', 'Use your workspace account.'],
    forgot: ['Forgot password', 'Enter your email and we will send you a link to reset it.'],
    sent: ['Check your email', ''],
    reset: ['Choose a new password', 'Pick something you have not used here before.'],
  };

  return (
    <div className="orbit-login grid min-h-screen lg:grid-cols-2">
      <section className="orbit-login-brand flex flex-col justify-between gap-10 p-6 sm:p-10 lg:p-12">
        <div className="flex items-center gap-2">
          <span
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-lg font-bold text-accent"
          >
            O
          </span>
          <span className="text-[15px] font-semibold">Orbit</span>
        </div>

        <div className="hidden max-w-xl lg:block">
          <h1 className="text-[clamp(2rem,3.3vw,2.75rem)] font-bold leading-tight">
            The task and the message that answered it, in one place.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-white/90">
            Plan work on a board that behaves like the one your team already knows. Then send the
            email or WhatsApp message from the task itself — through Salesforce Marketing Cloud and
            the Meta Cloud API — and watch delivery, opens and reads land back on the timeline.
          </p>
          <div className="mt-8 grid grid-cols-3 gap-3">
            {[
              ['Projects', 'Boards, backlog, sprints'],
              ['Contacts', 'Consent tracked per channel'],
              ['Messages', 'Linked to task and campaign'],
            ].map(([title, hint]) => (
              <div key={title} className="rounded-xl border border-white/25 bg-white/10 px-3 py-3">
                <p className="text-xs font-semibold">{title}</p>
                <p className="mt-1 text-[12px] text-white/90">{hint}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="hidden text-xs text-white/90 lg:block">Paarsiv Technologies</p>
      </section>

      <main className="flex items-center justify-center px-6 py-10 lg:p-12">
        <div className="w-full max-w-sm">
          <h2 className="text-2xl font-bold md:text-[28px]">{heading[mode][0]}</h2>
          {heading[mode][1] ? (
            <p className="mt-1 text-[13px] text-ink-3">{heading[mode][1]}</p>
          ) : null}

          {notice ? (
            <p
              className="mt-4 rounded-md border px-3 py-2 text-[13px]"
              style={{ color: 'var(--green, #15803d)' }}
            >
              {notice}
            </p>
          ) : null}

          {mode === 'login' ? (
            <form onSubmit={submitLogin} className="mt-6 flex flex-col gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="label">Email</span>
                <input
                  className="input"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="username"
                  required
                />
              </label>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="login-password" className="label">Password</label>
                <div className="relative">
                  <input
                    id="login-password"
                    className="input pr-16"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="current-password"
                    required
                  />
                  <button
                    type="button"
                    className="absolute inset-y-0 right-0 px-3 text-xs font-semibold text-accent hover:underline"
                    aria-controls="login-password"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((visible) => !visible)}
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
              <div className="-mt-1 text-right">
                <button
                  type="button"
                  className="text-[12px] text-ink-3 hover:underline"
                  onClick={() => go('forgot')}
                >
                  Forgot password?
                </button>
              </div>

              {error ? (
                <p className="text-[13px]" style={{ color: 'var(--red)' }}>
                  {error}
                </p>
              ) : null}

              <button className="btn btn-primary mt-1 h-9" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          ) : null}

          {mode === 'forgot' ? (
            <form onSubmit={submitForgot} className="mt-6 flex flex-col gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="label">Email</span>
                <input
                  className="input"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="username"
                  autoFocus
                  required
                />
              </label>
              {error ? (
                <p className="text-[13px]" style={{ color: 'var(--red)' }}>
                  {error}
                </p>
              ) : null}
              <button className="btn btn-primary mt-1 h-9" disabled={busy}>
                {busy ? 'Sending…' : 'Send reset link'}
              </button>
              <button
                type="button"
                className="text-[12px] text-ink-3 hover:underline"
                onClick={() => go('login')}
              >
                Back to sign in
              </button>
            </form>
          ) : null}

          {mode === 'sent' ? (
            <div className="mt-3">
              <p className="text-[13px] leading-relaxed text-ink-2">
                If an account exists for <span className="font-mono">{email}</span>, a reset link is
                on its way. It is valid for one hour. Please check your spam folder too.
              </p>
              <button className="btn btn-primary mt-6 h-9 w-full" onClick={() => go('login')}>
                Back to sign in
              </button>
              <button
                type="button"
                className="mt-3 text-[12px] text-ink-3 hover:underline"
                onClick={() => go('forgot')}
              >
                Use a different email
              </button>
            </div>
          ) : null}

          {mode === 'reset' ? (
            <form onSubmit={submitReset} className="mt-6 flex flex-col gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="label">New password</span>
                <input
                  className="input"
                  type="password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  autoFocus
                  required
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="label">Confirm new password</span>
                <input
                  className="input"
                  type="password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </label>
              {error ? (
                <p className="text-[13px]" style={{ color: 'var(--red)' }}>
                  {error}
                </p>
              ) : null}
              <button className="btn btn-primary mt-1 h-9" disabled={busy}>
                {busy ? 'Saving…' : 'Set new password'}
              </button>
              <button
                type="button"
                className="text-[12px] text-ink-3 hover:underline"
                onClick={() => {
                  router.replace('/login');
                  go('forgot');
                }}
              >
                Link expired? Request a new one
              </button>
            </form>
          ) : null}
        </div>
      </main>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginCard />
    </Suspense>
  );
}
