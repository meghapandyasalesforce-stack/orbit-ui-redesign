import { Injectable } from '@nestjs/common';
import { IntegrationError } from '../../common/errors/integration.error';
import { CLIENT_DATA_EXTENSIONS } from './data-extensions.catalog';
import { SfmcAuthService } from './sfmc-auth.service';
import { SfmcClient } from './sfmc.client';
import { SfmcCredentials, SfmcCredentialResolver } from './sfmc-credentials';
import { SfmcDataExtensionService } from './sfmc-data-extension.service';

export interface CheckResult {
  name: string;
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  detail: string;
  durationMs: number;
}

/**
 * "Test SFMC connection" — four checks that fail in the order a real setup
 * fails, so the first red line is the thing to fix.
 *
 * A single boolean would be useless here. Authentication succeeding while the
 * package lacks `data_extensions_write` is the most common misconfiguration,
 * and it looks identical to "everything is fine" until the first send.
 */
@Injectable()
export class SfmcConnectionService {
  constructor(
    private readonly auth: SfmcAuthService,
    private readonly client: SfmcClient,
    private readonly dataExtensions: SfmcDataExtensionService,
  ) {}

  async test(
    credentials: SfmcCredentials,
  ): Promise<{ ok: boolean; mock: boolean; connection: string; checks: CheckResult[] }> {
    const checks: CheckResult[] = [];

    if (credentials.mock) {
      return {
        ok: true,
        mock: true,
        connection: credentials.label,
        checks: [
          {
            name: 'Mock mode',
            status: 'SKIPPED',
            detail: 'MOCK_SFMC=true — no request leaves this process. Nothing was verified.',
            durationMs: 0,
          },
        ],
      };
    }

    checks.push(
      await this.check('Authentication', async () => {
        await this.auth.getAccessToken(credentials);
        return `Token issued from ${new URL(credentials.authUrl).host}`;
      }),
    );

    if (checks[0].status === 'FAIL') {
      // Everything downstream needs the token; running the rest would produce
      // four identical auth errors and hide the one that matters.
      return { ok: false, mock: false, connection: credentials.label, checks };
    }

    checks.push(
      await this.check('REST API', async () => {
        await this.client.request({
          credentials,
          method: 'GET',
          operation: 'connection.test',
          path: '/platform/v1/endpoints',
        });
        return 'Reached the REST endpoint directory';
      }),
    );

    checks.push(
      await this.check('Data Extension access', async () => {
        const missing: string[] = [];
        for (const definition of CLIENT_DATA_EXTENSIONS) {
          if (!(await this.dataExtensions.exists(credentials, definition.key))) {
            missing.push(SfmcCredentialResolver.deKey(credentials, definition.key));
          }
        }
        if (missing.length === CLIENT_DATA_EXTENSIONS.length) {
          throw new Error('No Orbit Data Extensions found — run provisioning');
        }
        return missing.length === 0
          ? `All ${CLIENT_DATA_EXTENSIONS.length} Data Extensions present`
          : `${CLIENT_DATA_EXTENSIONS.length - missing.length}/${CLIENT_DATA_EXTENSIONS.length} present. Missing: ${missing.join(', ')}`;
      }),
    );

    checks.push(
      await this.check('Email capability', async () => {
        await this.client.request({
          credentials,
          method: 'GET',
          operation: 'connection.email',
          path: `/messaging/v1/email/definitions/${credentials.emailDefinitionKey}`,
        });
        return `Send definition "${credentials.emailDefinitionKey}" is reachable`;
      }),
    );

    return {
      ok: checks.every((check) => check.status !== 'FAIL'),
      mock: false,
      connection: credentials.label,
      checks,
    };
  }

  private async check(name: string, run: () => Promise<string>): Promise<CheckResult> {
    const startedAt = Date.now();
    try {
      const detail = await run();
      return { name, status: 'PASS', detail, durationMs: Date.now() - startedAt };
    } catch (error) {
      const detail =
        error instanceof IntegrationError
          ? `${error.code}: ${error.userMessage}${
              error.diagnostics ? ` — ${JSON.stringify(error.diagnostics)}` : ''
            }`
          : error instanceof Error
            ? error.message
            : String(error);
      return { name, status: 'FAIL', detail, durationMs: Date.now() - startedAt };
    }
  }
}
