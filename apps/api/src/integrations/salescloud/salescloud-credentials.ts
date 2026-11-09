import { BadRequestException, Injectable } from '@nestjs/common';
import { ConnectionProvider, DataResidency } from '@prisma/client';
import { ResolvedTarget, StorageRouter } from '../../connections/storage-router.service';

export interface SalesCloudCredentials {
  connectionId: string;
  label: string;
  loginUrl: string;
  apiVersion: string;
  clientId: string;
  username: string;
  privateKey: string;
  /** sObject the contacts are written to; a customer may prefer their own. */
  contactObject: string;
  /** sObject the message history is written to. */
  activityObject: string;
  /**
   * External id field used to upsert without storing Salesforce ids first.
   * Must exist on the object as a unique External ID — the connection test
   * checks for it, because its absence turns every upsert into a duplicate.
   */
  externalIdField: string;
  mock: boolean;
  timeoutMs: number;
}

@Injectable()
export class SalesCloudCredentialResolver {
  constructor(private readonly router: StorageRouter) {}

  async forProject(organizationId: string, projectId?: string | null): Promise<SalesCloudCredentials> {
    return this.fromTarget(await this.router.forProject(organizationId, projectId));
  }

  fromTarget(target: ResolvedTarget): SalesCloudCredentials {
    if (target.isNative || !target.connection) {
      throw new BadRequestException('That project does not write to a Sales Cloud org');
    }
    if (target.connection.provider !== ConnectionProvider.SALES_CLOUD) {
      throw new BadRequestException(
        `${target.projectKey} stores its data in ${target.connection.provider}, not Sales Cloud`,
      );
    }

    const config = (target.connection.config ?? {}) as Record<string, string>;
    const secrets = target.connection.secrets;

    const missing = [
      ...(config.loginUrl ? [] : ['loginUrl']),
      ...(secrets.clientId ? [] : ['clientId']),
      ...(secrets.username ? [] : ['username']),
      ...(secrets.privateKey ? [] : ['privateKey']),
    ];
    if (missing.length > 0) {
      throw new BadRequestException(
        `The connection "${target.connection.name}" is incomplete: ${missing.join(', ')} missing.`,
      );
    }

    return {
      connectionId: target.connection.id,
      label: target.connection.name,
      loginUrl: config.loginUrl.replace(/\/$/, ''),
      apiVersion: config.apiVersion || 'v62.0',
      clientId: secrets.clientId,
      username: secrets.username,
      privateKey: secrets.privateKey,
      contactObject: config.contactObject || 'Contact',
      activityObject: config.activityObject || 'Task',
      externalIdField: config.externalIdField || 'Orbit_Contact_Id__c',
      mock: (process.env.MOCK_SALESFORCE ?? process.env.MOCK_SFMC) === 'true',
      timeoutMs: Number(process.env.SFDC_TIMEOUT_MS ?? 20_000),
    };
  }

  /** True when this project writes to Sales Cloud at all. */
  static isSalesCloud(target: ResolvedTarget): boolean {
    return target.residency === DataResidency.SALES_CLOUD && !!target.connection;
  }
}
