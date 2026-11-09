import { Injectable, Logger } from '@nestjs/common';
import { createSign } from 'node:crypto';
import { IntegrationError } from '../../common/errors/integration.error';
import { SalesCloudCredentials } from './salescloud-credentials';

interface CachedSession {
  accessToken: string;
  instanceUrl: string;
  expiresAt: number;
}

export interface CompositeSubrequest {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  url: string;
  referenceId: string;
  body?: unknown;
}

export interface CompositeResult {
  referenceId: string;
  httpStatusCode: number;
  body: unknown;
}

/**
 * Sales Cloud, one client org at a time.
 *
 * Authentication is the JWT bearer flow, which is the right shape for
 * server-to-server against someone else's org: there is no refresh token to
 * expire quietly, the customer can revoke the certificate from their side, and
 * no human password is involved.
 *
 * The session is cached per connection id — sharing one across clients would
 * send FNP's data to Cobb Italy's org.
 *
 * Sales Cloud meters API calls per day per org, and that allowance is the
 * customer's, not ours. So writes go through the Composite API, which counts
 * 25 subrequests as one call. A naive per-record loop would burn a small org's
 * daily budget on a single import.
 */
@Injectable()
export class SalesCloudClient {
  private readonly logger = new Logger(SalesCloudClient.name);
  private readonly sessions = new Map<string, CachedSession>();
  private readonly inFlight = new Map<string, Promise<CachedSession>>();

  static readonly COMPOSITE_LIMIT = 25;

  async request<T>(
    credentials: SalesCloudCredentials,
    input: { method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown; operation: string },
  ): Promise<T> {
    const session = await this.session(credentials);
    const url = `${session.instanceUrl}/services/data/${credentials.apiVersion}${input.path}`;
    const startedAt = Date.now();

    let response: Response;
    try {
      response = await fetch(url, {
        method: input.method,
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: input.body === undefined ? undefined : JSON.stringify(input.body),
        signal: AbortSignal.timeout(credentials.timeoutMs),
      });
    } catch (cause) {
      throw new IntegrationError('SALESFORCE', 'SFDC_UNREACHABLE', `Could not reach ${credentials.label}`, {
        cause,
        httpStatus: 504,
      });
    }

    // A rejected session token is worth exactly one retry: past that it is a
    // revoked certificate or a disabled user, which retrying cannot fix.
    if (response.status === 401) {
      this.sessions.delete(credentials.connectionId);
      const retry = await this.session(credentials);
      response = await fetch(url.replace(session.instanceUrl, retry.instanceUrl), {
        method: input.method,
        headers: { Authorization: `Bearer ${retry.accessToken}`, 'Content-Type': 'application/json' },
        body: input.body === undefined ? undefined : JSON.stringify(input.body),
        signal: AbortSignal.timeout(credentials.timeoutMs),
      });
    }

    this.log(credentials, input.operation, response.status, Date.now() - startedAt, response);

    if (!response.ok) throw await this.toError(credentials, input.operation, response);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  /** Batches subrequests 25 at a time, which is what the API accepts. */
  async composite(
    credentials: SalesCloudCredentials,
    subrequests: CompositeSubrequest[],
    options: { allOrNone?: boolean } = {},
  ): Promise<CompositeResult[]> {
    const results: CompositeResult[] = [];

    for (let i = 0; i < subrequests.length; i += SalesCloudClient.COMPOSITE_LIMIT) {
      const batch = subrequests.slice(i, i + SalesCloudClient.COMPOSITE_LIMIT);
      const response = await this.request<{ compositeResponse: CompositeResult[] }>(credentials, {
        method: 'POST',
        path: '/composite',
        operation: 'composite',
        body: {
          // Default false: one bad contact in an import of two hundred should
          // not roll back the other hundred and ninety-nine.
          allOrNone: options.allOrNone ?? false,
          compositeRequest: batch,
        },
      });
      results.push(...(response.compositeResponse ?? []));
    }
    return results;
  }

  /** Remaining API calls for the org, read from the header Salesforce sends. */
  async apiUsage(credentials: SalesCloudCredentials): Promise<{ used: number; limit: number } | null> {
    const session = await this.session(credentials);
    const response = await fetch(`${session.instanceUrl}/services/data/${credentials.apiVersion}/limits`, {
      headers: { Authorization: `Bearer ${session.accessToken}` },
      signal: AbortSignal.timeout(credentials.timeoutMs),
    });
    if (!response.ok) return null;

    const limits = (await response.json()) as { DailyApiRequests?: { Max: number; Remaining: number } };
    if (!limits.DailyApiRequests) return null;
    return {
      used: limits.DailyApiRequests.Max - limits.DailyApiRequests.Remaining,
      limit: limits.DailyApiRequests.Max,
    };
  }

  invalidate(connectionId?: string): void {
    if (connectionId) this.sessions.delete(connectionId);
    else this.sessions.clear();
  }

  private async session(credentials: SalesCloudCredentials): Promise<CachedSession> {
    const cached = this.sessions.get(credentials.connectionId);
    if (cached && Date.now() < cached.expiresAt) return cached;

    const existing = this.inFlight.get(credentials.connectionId);
    if (existing) return existing;

    const request = this.authenticate(credentials).finally(() => {
      this.inFlight.delete(credentials.connectionId);
    });
    this.inFlight.set(credentials.connectionId, request);
    return request;
  }

  private async authenticate(credentials: SalesCloudCredentials): Promise<CachedSession> {
    const assertion = this.signAssertion(credentials);

    let response: Response;
    try {
      response = await fetch(`${credentials.loginUrl}/services/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
        signal: AbortSignal.timeout(credentials.timeoutMs),
      });
    } catch (cause) {
      throw new IntegrationError(
        'SALESFORCE',
        'SFDC_AUTH_UNREACHABLE',
        `Could not reach ${credentials.label} to authenticate`,
        { cause, httpStatus: 504 },
      );
    }

    const payload = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      instance_url?: string;
      error?: string;
      error_description?: string;
    };

    if (!response.ok || !payload.access_token || !payload.instance_url) {
      throw new IntegrationError(
        'SALESFORCE',
        'SFDC_AUTH_ERROR',
        `Unable to authenticate with ${credentials.label}`,
        {
          httpStatus: 502,
          providerStatus: response.status,
          providerBody: payload,
          // These two account for most first-time failures, and neither is
          // obvious from the raw error.
          diagnostics:
            payload.error === 'invalid_grant'
              ? 'Usually the integration user has not pre-authorised the connected app, or the username does not match the certificate.'
              : undefined,
        },
      );
    }

    // Salesforce does not return an expiry here; the session follows the org's
    // timeout policy. Two hours with a 401 retry behind it is the safe read.
    const session: CachedSession = {
      accessToken: payload.access_token,
      instanceUrl: payload.instance_url,
      expiresAt: Date.now() + 2 * 60 * 60 * 1000,
    };
    this.sessions.set(credentials.connectionId, session);

    this.logger.log(
      JSON.stringify({
        provider: 'SALESFORCE',
        event: 'session.issued',
        connection: credentials.label,
        instance: new URL(session.instanceUrl).host,
      }),
    );
    return session;
  }

  /**
   * The signed JWT the bearer flow needs. Three minutes of life: it is
   * exchanged immediately, and a long-lived assertion is a long-lived
   * credential lying around.
   */
  private signAssertion(credentials: SalesCloudCredentials): string {
    const header = { alg: 'RS256', typ: 'JWT' };
    const claims = {
      iss: credentials.clientId,
      sub: credentials.username,
      aud: credentials.loginUrl,
      exp: Math.floor(Date.now() / 1000) + 180,
    };

    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const signingInput = `${encode(header)}.${encode(claims)}`;

    try {
      const signature = createSign('RSA-SHA256')
        .update(signingInput)
        .sign(credentials.privateKey, 'base64url');
      return `${signingInput}.${signature}`;
    } catch (cause) {
      throw new IntegrationError(
        'SALESFORCE',
        'SFDC_KEY_INVALID',
        `The private key on ${credentials.label} could not be used to sign`,
        { cause, httpStatus: 400, diagnostics: 'Expect a PEM-encoded RSA private key.' },
      );
    }
  }

  private async toError(
    credentials: SalesCloudCredentials,
    operation: string,
    response: Response,
  ): Promise<IntegrationError> {
    const body = (await response.json().catch(() => undefined)) as
      | { errorCode?: string; message?: string }[]
      | undefined;
    const first = Array.isArray(body) ? body[0] : undefined;

    const codes: Record<number, [string, string]> = {
      400: ['SFDC_BAD_REQUEST', 'Salesforce rejected the request'],
      403: ['SFDC_FORBIDDEN', 'The integration user is missing a permission for this object'],
      404: ['SFDC_NOT_FOUND', 'That object or record does not exist in the org'],
      // Worth its own message: it is a quota the customer has to raise, not
      // something a retry fixes.
      429: ['SFDC_LIMIT_EXCEEDED', 'This org has used its daily API allowance'],
    };
    const [code, message] = codes[response.status] ?? ['SFDC_SERVER_ERROR', 'Salesforce returned an error'];

    return new IntegrationError('SALESFORCE', code, `${message} (${credentials.label})`, {
      httpStatus: response.status === 403 || response.status === 404 ? response.status : 502,
      providerStatus: response.status,
      providerBody: body,
      diagnostics: {
        operation,
        connection: credentials.label,
        salesforceCode: first?.errorCode,
        salesforceMessage: first?.message,
      },
    });
  }

  private log(
    credentials: SalesCloudCredentials,
    operation: string,
    status: number,
    durationMs: number,
    response: Response,
  ): void {
    // Salesforce reports the org's remaining calls on every response. Logging
    // it is how you notice a client running out before they do.
    const limitInfo = response.headers.get('Sforce-Limit-Info');

    this.logger.log(
      JSON.stringify({
        provider: 'SALESFORCE',
        connection: credentials.label,
        operation,
        status,
        durationMs,
        ...(limitInfo ? { apiUsage: limitInfo } : {}),
      }),
    );
  }
}
