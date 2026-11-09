import { Injectable, Logger } from '@nestjs/common';
import { IntegrationError } from '../../common/errors/integration.error';
import { SfmcCredentials } from './sfmc-credentials';

interface TokenResponse {
  access_token: string;
  expires_in: number;
  rest_instance_url?: string;
  soap_instance_url?: string;
  scope?: string;
}

interface CachedToken {
  token: string;
  expiresAt: number;
  restBaseUrl: string;
}

/**
 * OAuth against each client's Marketing Cloud tenant.
 *
 * The cache is keyed by connection id, which is the whole point: FNP's token
 * must never be used against Cobb Italy's tenant. A shared cache here would be
 * a cross-client data leak, not a performance bug.
 *
 * Within one connection the token lives ~20 minutes, so it is cached and
 * refreshed early:
 *
 *   - Refresh is single-flight per connection. Twenty concurrent sends to one
 *     client must not each ask for a token; SFMC rate-limits the auth endpoint
 *     hard, and a burst there takes down sending rather than slowing it.
 *   - The cache expires 60 seconds before SFMC says it will, so a token cannot
 *     go stale mid-request.
 *
 * No token is ever logged.
 */
@Injectable()
export class SfmcAuthService {
  private readonly logger = new Logger(SfmcAuthService.name);
  private readonly tokens = new Map<string, CachedToken>();
  private readonly inFlight = new Map<string, Promise<CachedToken>>();

  async getAccessToken(credentials: SfmcCredentials): Promise<string> {
    return (await this.resolve(credentials)).token;
  }

  /** The REST host SFMC returned at auth time, which can differ from config. */
  async getRestBaseUrl(credentials: SfmcCredentials): Promise<string> {
    return (await this.resolve(credentials)).restBaseUrl;
  }

  /** Drops one connection's token, or every token when none is named. */
  invalidate(connectionId?: string): void {
    if (connectionId) this.tokens.delete(connectionId);
    else this.tokens.clear();
  }

  private async resolve(credentials: SfmcCredentials): Promise<CachedToken> {
    const cached = this.tokens.get(credentials.connectionId);
    if (cached && Date.now() < cached.expiresAt) return cached;

    const existing = this.inFlight.get(credentials.connectionId);
    if (existing) return existing;

    const request = this.requestToken(credentials).finally(() => {
      this.inFlight.delete(credentials.connectionId);
    });
    this.inFlight.set(credentials.connectionId, request);
    return request;
  }

  private async requestToken(credentials: SfmcCredentials): Promise<CachedToken> {
    const url = new URL('/v2/token', credentials.authUrl).toString();

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'client_credentials',
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          ...(credentials.accountId ? { account_id: credentials.accountId } : {}),
        }),
        signal: AbortSignal.timeout(credentials.timeoutMs),
      });
    } catch (cause) {
      throw new IntegrationError(
        'SFMC',
        'SFMC_AUTH_UNREACHABLE',
        `Could not reach ${credentials.label} to authenticate`,
        { cause, httpStatus: 504 },
      );
    }

    if (!response.ok) {
      throw new IntegrationError(
        'SFMC',
        'SFMC_AUTH_ERROR',
        `Unable to authenticate with ${credentials.label}`,
        {
          httpStatus: 502,
          providerStatus: response.status,
          providerBody: await safeBody(response),
          diagnostics:
            response.status === 401
              ? 'Check the client id and secret on this connection.'
              : undefined,
        },
      );
    }

    const payload = (await response.json()) as TokenResponse;
    const cached: CachedToken = {
      token: payload.access_token,
      expiresAt: Date.now() + Math.max(0, payload.expires_in - 60) * 1000,
      restBaseUrl: payload.rest_instance_url ?? credentials.restBaseUrl,
    };
    this.tokens.set(credentials.connectionId, cached);

    this.logger.log(
      JSON.stringify({
        provider: 'SFMC',
        event: 'token.issued',
        connection: credentials.label,
        expiresInSeconds: payload.expires_in,
        scopes: payload.scope?.split(' ').length ?? 0,
      }),
    );

    return cached;
  }
}

async function safeBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}
