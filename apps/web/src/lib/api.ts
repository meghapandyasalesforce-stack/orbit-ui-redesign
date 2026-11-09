import { useAuthStore } from './auth-store';
import type { AuthResponse } from './types';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3201';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  auth?: boolean;
}

export function buildUrl(path: string, query?: RequestOptions['query']): string {
  const url = new URL(`${API_URL}/v1${path}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
  }
  return url.toString();
}

// Single-flight refresh so parallel 401s don't burn the rotating token.
let refreshInFlight: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    const { refreshToken, setSession, clear } = useAuthStore.getState();
    if (!refreshToken) return false;
    try {
      const response = await fetch(buildUrl('/auth/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!response.ok) {
        clear();
        return false;
      }
      setSession((await response.json()) as AuthResponse);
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

async function extractError(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as {
      error?: { code?: string; message?: string | string[] };
      message?: string | string[];
    };
    const raw = body.error?.message ?? body.message;
    const message = Array.isArray(raw) ? raw.join('; ') : raw;
    return new ApiError(response.status, message ?? response.statusText, body.error?.code);
  } catch {
    return new ApiError(response.status, response.statusText);
  }
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query, auth = true } = options;

  const doFetch = (): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const { accessToken } = useAuthStore.getState();
    if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
    return fetch(buildUrl(path, query), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };

  let response = await doFetch();

  // One retry after a silent refresh — a 15-minute token should never be
  // something the user notices.
  if (response.status === 401 && auth && (await refreshSession())) {
    response = await doFetch();
  }

  if (!response.ok) throw await extractError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function login(email: string, password: string): Promise<AuthResponse> {
  return api<AuthResponse>('/auth/login', {
    method: 'POST',
    body: { email, password },
    auth: false,
  });
}

export async function logout(): Promise<void> {
  const { refreshToken, clear } = useAuthStore.getState();
  if (refreshToken) {
    await api('/auth/logout', { method: 'POST', body: { refreshToken }, auth: false }).catch(
      () => undefined,
    );
  }
  clear();
}
