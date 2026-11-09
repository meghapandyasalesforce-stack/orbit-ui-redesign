import { ApiError, buildUrl } from './api';
import { useConsoleStore } from './console-store';

/**
 * The console's own client. It never touches the tenant auth store, so an
 * expired operator session cannot be silently refreshed with a workspace token
 * or the other way round.
 */
let refreshInFlight: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    const { refreshToken, setSession, clear } = useConsoleStore.getState();
    if (!refreshToken) return false;
    try {
      const response = await fetch(buildUrl('/console/auth/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!response.ok) {
        clear();
        return false;
      }
      setSession(await response.json());
      return true;
    } catch {
      clear();
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export async function consoleApi<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const { method = 'GET', body, auth = true } = options;

  const doFetch = (): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const { accessToken } = useConsoleStore.getState();
    if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
    return fetch(buildUrl(`/console${path}`), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };

  let response = await doFetch();
  if (response.status === 401 && auth && (await refreshSession())) response = await doFetch();

  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: { message?: string | string[]; code?: string };
    };
    const raw = payload.error?.message;
    throw new ApiError(
      response.status,
      (Array.isArray(raw) ? raw.join('; ') : raw) ?? response.statusText,
      payload.error?.code,
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function consoleLogin(email: string, password: string) {
  return consoleApi<{ operator: { id: string; name: string; email: string }; accessToken: string; refreshToken: string }>(
    '/auth/login',
    { method: 'POST', body: { email, password }, auth: false },
  );
}
