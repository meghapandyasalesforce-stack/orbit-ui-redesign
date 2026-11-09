import { BadRequestException, Injectable } from '@nestjs/common';
import { ConnectionProvider } from '@prisma/client';
import { ResolvedTarget, StorageRouter } from '../../connections/storage-router.service';
import { sfmcConfig } from './sfmc.config';

/**
 * One client org's Marketing Cloud credentials, resolved and ready to use.
 *
 * Everything in the SFMC folder takes this rather than reading the environment,
 * which is what lets FNP's data go to FNP's tenant and Cobb Italy's to theirs.
 * `connectionId` is the cache key for tokens — two tenants must never share
 * one — and `DEFAULT_CONNECTION_ID` marks the workspace-level credentials from
 * the environment, used when a send has no project behind it.
 */
export interface SfmcCredentials {
  connectionId: string;
  label: string;
  authUrl: string;
  restBaseUrl: string;
  soapBaseUrl: string;
  clientId: string;
  clientSecret: string;
  accountId?: string;
  emailDefinitionKey: string;
  dePrefix: string;
  /**
   * The Data Extension folder Orbit's tables are created in.
   *
   * Creating a Data Extension over REST requires this id, and Marketing Cloud
   * exposes no REST endpoint that lists Data Extension folders — only the SOAP
   * `DataFolder` object, which many installed packages are not permitted to
   * read. So it is configurable, and the operator reads it out of the folder's
   * URL in Email Studio.
   */
  folderId?: number;
  webhookSecret?: string;
  mock: boolean;
  timeoutMs: number;
  maxRetries: number;
}

export const DEFAULT_CONNECTION_ID = '__environment__';

/**
 * A connection may opt out of mock mode. Anything other than an explicit
 * "false" leaves the workspace default in place — an unset or mistyped value
 * must never accidentally turn a tenant live.
 */
/** A folder id, or undefined for anything that is not a positive whole number. */
function positiveInt(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function resolveMock(value: unknown, fallback: boolean): boolean {
  if (value === false || value === 'false') return false;
  if (value === true || value === 'true') return true;
  return fallback;
}

@Injectable()
export class SfmcCredentialResolver {
  constructor(private readonly router: StorageRouter) {}

  /** The workspace-level credentials from the environment. */
  fromEnvironment(): SfmcCredentials {
    const config = sfmcConfig();
    return {
      connectionId: DEFAULT_CONNECTION_ID,
      label: 'Workspace Marketing Cloud',
      authUrl: config.authUrl,
      restBaseUrl: config.restBaseUrl,
      soapBaseUrl: config.soapBaseUrl,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      accountId: config.accountId,
      emailDefinitionKey: config.emailDefinitionKey,
      dePrefix: config.dePrefix,
      folderId: positiveInt(process.env.SFMC_FOLDER_ID),
      webhookSecret: process.env.SFMC_WEBHOOK_SECRET,
      mock: config.mock,
      timeoutMs: config.timeoutMs,
      maxRetries: config.maxRetries,
    };
  }

  /** The credentials for whichever org this project writes to. */
  async forProject(organizationId: string, projectId?: string | null): Promise<SfmcCredentials> {
    const target = await this.router.forProject(organizationId, projectId);
    return this.fromTarget(target);
  }

  /**
   * The credentials a message actually goes out through.
   *
   * Storage and sending are not the same question, and conflating them was a
   * bug: Sales Cloud is a CRM, not a sending platform — it has no transactional
   * email API and no WhatsApp. So a project whose records live in a client's
   * Salesforce still sends through Marketing Cloud, and the record of the send
   * is written back to Salesforce afterwards.
   *
   * A project on Orbit's own storage sends the same way, through the
   * workspace's own tenant.
   */
  async forSending(organizationId: string, projectId?: string | null): Promise<SfmcCredentials> {
    const target = await this.router.forProject(organizationId, projectId);

    if (target.connection?.provider === ConnectionProvider.SFMC) {
      return this.fromTarget(target);
    }
    return this.fromEnvironment();
  }

  fromTarget(target: ResolvedTarget): SfmcCredentials {
    if (target.isNative || !target.connection) return this.fromEnvironment();

    if (target.connection.provider !== ConnectionProvider.SFMC) {
      throw new BadRequestException(
        `${target.projectKey} stores its data in ${target.connection.provider}, not Marketing Cloud`,
      );
    }

    const config = (target.connection.config ?? {}) as Record<string, string>;
    const secrets = target.connection.secrets;
    const defaults = sfmcConfig();

    // A connection missing its endpoints or client id cannot be used, and
    // falling back to the workspace credentials would silently write one
    // client's data into another tenant.
    const missing = (['authUrl', 'restBaseUrl'] as const).filter((field) => !config[field]);
    if (missing.length > 0 || !secrets.clientId || !secrets.clientSecret) {
      throw new BadRequestException(
        `The connection "${target.connection.name}" is incomplete: ${[
          ...missing,
          ...(secrets.clientId ? [] : ['clientId']),
          ...(secrets.clientSecret ? [] : ['clientSecret']),
        ].join(', ')} missing.`,
      );
    }

    return {
      connectionId: target.connection.id,
      label: target.connection.name,
      authUrl: config.authUrl,
      restBaseUrl: config.restBaseUrl,
      soapBaseUrl: config.soapBaseUrl ?? '',
      clientId: secrets.clientId,
      clientSecret: secrets.clientSecret,
      accountId: secrets.accountId,
      emailDefinitionKey: config.emailDefinitionKey || defaults.emailDefinitionKey,
      dePrefix: config.dePrefix || defaults.dePrefix,
      folderId: positiveInt(config.folderId),
      webhookSecret: secrets.webhookSecret,
      // Mock mode is per connection, falling back to the workspace switch.
      //
      // A global flag would mean the only way to exercise one real tenant is to
      // point every send at a real tenant — including the test suite and the
      // seeded demo data. `mockMode: false` on a single connection makes that
      // one live while everything else stays offline.
      mock: resolveMock(config.mockMode, defaults.mock),
      timeoutMs: defaults.timeoutMs,
      maxRetries: defaults.maxRetries,
    };
  }

  /** Full Data Extension key for a given connection's prefix. */
  static deKey(credentials: SfmcCredentials, key: string): string {
    return `${credentials.dePrefix}${key}`;
  }
}
