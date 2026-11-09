import { Injectable, Logger } from '@nestjs/common';
import { IntegrationError } from '../../common/errors/integration.error';
import { SfmcAuthService } from './sfmc-auth.service';
import { SfmcCredentials } from './sfmc-credentials';

export interface SfmcRequest {
  /** Which client's tenant this call goes to. */
  credentials: SfmcCredentials;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** Label used in logs; keep it stable, it is what you grep for. */
  operation: string;
}

/**
 * The one place an HTTP request reaches Marketing Cloud.
 *
 * Everything the API can do to us is handled here rather than in each caller:
 *
 *   401 — the token was rejected. Drop it, re-authenticate, try once. A second
 *         401 is a credentials problem, not a stale token, so it surfaces.
 *   429 — respect Retry-After when SFMC sends one; otherwise back off
 *         exponentially with jitter, because synchronised retries from several
 *         workers reproduce the burst that caused the throttle.
 *   5xx — retried, since these are usually transient on their side.
 *   4xx — not retried. Sending the same malformed body again cannot help.
 *
 * Timeouts are enforced locally: a hung socket is indistinguishable from a slow
 * one, and a send that never returns holds a request open until the user leaves.
 */
@Injectable()
export class SfmcClient {
  private readonly logger = new Logger(SfmcClient.name);

  constructor(private readonly auth: SfmcAuthService) {}

  async request<T>(input: SfmcRequest): Promise<T> {
    const { credentials } = input;
    let lastError: IntegrationError | undefined;

    for (let attempt = 1; attempt <= credentials.maxRetries; attempt += 1) {
      const startedAt = Date.now();
      try {
        const result = await this.attempt<T>(input, attempt === 1);
        this.log(input, 200, Date.now() - startedAt, attempt);
        return result;
      } catch (error) {
        if (!(error instanceof IntegrationError)) throw error;
        lastError = error;

        const status = error.providerStatus ?? 0;
        this.log(input, status, Date.now() - startedAt, attempt, error.code);

        const retryable = status === 429 || status >= 500 || status === 0;
        if (!retryable || attempt === credentials.maxRetries) throw error;

        await sleep(this.backoffMs(error, attempt));
      }
    }

    throw lastError ?? new IntegrationError('SFMC', 'SFMC_UNKNOWN', 'Request failed');
  }

  private async attempt<T>(input: SfmcRequest, allowReauth: boolean): Promise<T> {
    const { credentials } = input;
    const token = await this.auth.getAccessToken(credentials);
    const base = await this.auth.getRestBaseUrl(credentials);

    const url = new URL(input.path.replace(/^\//, ''), base);
    for (const [key, value] of Object.entries(input.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    let response: Response;
    try {
      response = await fetch(url.toString(), {
        method: input.method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: input.body === undefined ? undefined : JSON.stringify(input.body),
        signal: AbortSignal.timeout(credentials.timeoutMs),
      });
    } catch (cause) {
      const timedOut = cause instanceof Error && cause.name === 'TimeoutError';
      throw new IntegrationError(
        'SFMC',
        timedOut ? 'SFMC_TIMEOUT' : 'SFMC_UNREACHABLE',
        timedOut
          ? `${credentials.label} did not respond in time`
          : `Could not reach ${credentials.label}`,
        { cause, httpStatus: 504, providerStatus: 0 },
      );
    }

    if (response.status === 401 && allowReauth) {
      this.auth.invalidate(credentials.connectionId);
      return this.attempt<T>(input, false);
    }

    if (!response.ok) {
      throw this.toError(input, response, await safeBody(response));
    }

    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  private toError(input: SfmcRequest, response: Response, body: unknown): IntegrationError {
    const messages: Record<number, [string, string]> = {
      400: ['SFMC_BAD_REQUEST', 'Salesforce Marketing Cloud rejected the request'],
      401: ['SFMC_AUTH_ERROR', 'Unable to authenticate with Salesforce Marketing Cloud'],
      403: ['SFMC_FORBIDDEN', 'The installed package is missing a permission for this operation'],
      404: ['SFMC_NOT_FOUND', 'That Data Extension or asset does not exist in Marketing Cloud'],
      429: ['SFMC_RATE_LIMITED', 'Marketing Cloud is rate limiting us — retrying shortly'],
    };
    const [code, message] = messages[response.status] ?? [
      'SFMC_SERVER_ERROR',
      'Salesforce Marketing Cloud returned an error',
    ];

    return new IntegrationError('SFMC', code, `${message} (${input.credentials.label})`, {
      httpStatus: response.status === 403 || response.status === 404 ? response.status : 502,
      providerStatus: response.status,
      providerBody: body,
      diagnostics: {
        operation: input.operation,
        path: input.path,
        connection: input.credentials.label,
      },
    });
  }

  /** Retry-After when offered, otherwise exponential with jitter. */
  private backoffMs(error: IntegrationError, attempt: number): number {
    const body = error.providerBody as { retryAfter?: number } | undefined;
    if (body?.retryAfter) return body.retryAfter * 1000;
    const base = Math.min(8000, 2 ** attempt * 250);
    return base + Math.random() * 250;
  }

  private log(
    input: SfmcRequest,
    status: number,
    durationMs: number,
    attempt: number,
    errorCode?: string,
  ): void {
    const line = JSON.stringify({
      provider: 'SFMC',
      connection: input.credentials.label,
      operation: input.operation,
      method: input.method,
      path: input.path,
      status,
      durationMs,
      attempt,
      ...(errorCode ? { errorCode } : {}),
    });
    if (errorCode) this.logger.warn(line);
    else this.logger.log(line);
  }
}

async function safeBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
