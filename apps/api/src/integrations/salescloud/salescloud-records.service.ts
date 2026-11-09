import { Injectable, Logger } from '@nestjs/common';
import { Communication, Contact } from '@prisma/client';
import { createHash } from 'node:crypto';
import { CompositeSubrequest, SalesCloudClient } from './salescloud.client';
import { SalesCloudCredentials } from './salescloud-credentials';

export interface CheckResult {
  name: string;
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  detail: string;
}

/**
 * Writing Orbit's records into a client's Sales Cloud org.
 *
 * Contacts map to the standard Contact object and message history to Activities
 * — the objects a Salesforce user already knows, so the data arrives somewhere
 * their reports and page layouts can already see it. A custom object would be
 * tidier for us and useless to them.
 *
 * Everything upserts on an External ID field rather than a Salesforce record
 * id. That means Orbit never has to store their ids, a replayed sync produces
 * the same record instead of a duplicate, and a customer who deletes a contact
 * and re-syncs gets it back rather than a second copy.
 */
@Injectable()
export class SalesCloudRecordsService {
  private readonly logger = new Logger(SalesCloudRecordsService.name);

  constructor(private readonly client: SalesCloudClient) {}

  /** Stable external key: tenant-prefixed so two orgs cannot collide. */
  static externalId(record: { organizationId: string; id: string }): string {
    return `orbit-${record.organizationId.slice(-8)}-${record.id}`;
  }

  async upsertContacts(
    credentials: SalesCloudCredentials,
    contacts: Contact[],
  ): Promise<{ written: number; failed: { externalId: string; reason: string }[] }> {
    if (contacts.length === 0) return { written: 0, failed: [] };

    if (credentials.mock) {
      this.logger.debug(`mock upsert ${contacts.length} contact(s) into ${credentials.label}`);
      return { written: contacts.length, failed: [] };
    }

    const subrequests: CompositeSubrequest[] = contacts.map((contact, index) => {
      const externalId = SalesCloudRecordsService.externalId(contact);
      return {
        method: 'PATCH',
        referenceId: `contact${index}`,
        url: `/services/data/${credentials.apiVersion}/sobjects/${credentials.contactObject}/${credentials.externalIdField}/${encodeURIComponent(externalId)}`,
        body: {
          FirstName: contact.firstName,
          LastName: contact.lastName || contact.firstName,
          Email: contact.email,
          MobilePhone: contact.whatsappNumber ?? contact.mobile,
          Phone: contact.mobile,
          MailingCity: contact.city,
          MailingState: contact.state,
          MailingCountry: contact.country,
          // Consent maps onto the standard opt-out fields, inverted: a
          // Salesforce user reading this record sees it in the place they
          // already look, rather than in a custom field they have to be told
          // about.
          HasOptedOutOfEmail: !contact.emailConsent,
          DoNotCall: !contact.marketingConsent,
        },
      };
    });

    const results = await this.client.composite(credentials, subrequests);
    const failed = results
      .filter((result) => result.httpStatusCode >= 300)
      .map((result) => {
        const index = Number(result.referenceId.replace('contact', ''));
        const body = result.body as { message?: string }[] | undefined;
        return {
          externalId: SalesCloudRecordsService.externalId(contacts[index]),
          reason: (Array.isArray(body) ? body[0]?.message : undefined) ?? `HTTP ${result.httpStatusCode}`,
        };
      });

    return { written: results.length - failed.length, failed };
  }

  /**
   * Writes a sent message as a completed Activity against the contact.
   *
   * Looked up by external id rather than by email, because two contacts can
   * share an address and the wrong timeline entry is worse than none.
   */
  async recordActivity(
    credentials: SalesCloudCredentials,
    communication: Communication,
    contact: Contact | null,
    taskKey?: string,
  ): Promise<{ recorded: boolean; reason?: string }> {
    if (credentials.mock) {
      this.logger.debug(`mock activity for ${communication.id} into ${credentials.label}`);
      return { recorded: true };
    }
    if (!contact) return { recorded: false, reason: 'No contact to attach the activity to' };

    const subject = `${communication.channel === 'EMAIL' ? 'Email' : 'WhatsApp'}: ${
      communication.subject ?? communication.bodyPreview ?? 'Message'
    }`.slice(0, 255);

    const subrequests: CompositeSubrequest[] = [
      {
        method: 'GET',
        referenceId: 'who',
        url: `/services/data/${credentials.apiVersion}/sobjects/${credentials.contactObject}/${credentials.externalIdField}/${encodeURIComponent(SalesCloudRecordsService.externalId(contact))}?fields=Id`,
      },
      {
        method: 'PATCH',
        referenceId: 'activity',
        url: `/services/data/${credentials.apiVersion}/sobjects/${credentials.activityObject}/Orbit_Message_Id__c/${encodeURIComponent(communication.id)}`,
        body: {
          Subject: subject,
          Description: communication.bodyPreview,
          // Reference the contact resolved by the first subrequest, so both
          // happen in one API call rather than two.
          WhoId: '@{who.Id}',
          Status: 'Completed',
          ActivityDate: (communication.sentAt ?? communication.createdAt).toISOString().slice(0, 10),
          Type: communication.channel === 'EMAIL' ? 'Email' : 'Other',
          ...(taskKey ? { Orbit_Task_Key__c: taskKey } : {}),
        },
      },
    ];

    const results = await this.client.composite(credentials, subrequests, { allOrNone: true });
    const activity = results.find((result) => result.referenceId === 'activity');

    if (!activity || activity.httpStatusCode >= 300) {
      const body = activity?.body as { message?: string }[] | undefined;
      return {
        recorded: false,
        reason: (Array.isArray(body) ? body[0]?.message : undefined) ?? 'Activity write failed',
      };
    }
    return { recorded: true };
  }

  /**
   * Connection test.
   *
   * The external-id check is the one that matters: without that field every
   * upsert silently becomes an insert, and the client ends up with a duplicate
   * contact for every sync. It fails identically to a working setup until
   * someone looks at the data.
   */
  async test(credentials: SalesCloudCredentials): Promise<{ ok: boolean; mock: boolean; connection: string; checks: CheckResult[] }> {
    if (credentials.mock) {
      return {
        ok: true,
        mock: true,
        connection: credentials.label,
        checks: [
          {
            name: 'Mock mode',
            status: 'SKIPPED',
            detail: 'MOCK_SALESFORCE is on — no request reaches Salesforce. Nothing was verified.',
          },
        ],
      };
    }

    const checks: CheckResult[] = [];

    const auth = await this.check('Authentication', async () => {
      const usage = await this.client.apiUsage(credentials);
      return usage
        ? `Signed in. ${usage.used} of ${usage.limit} daily API calls used.`
        : 'Signed in as the integration user';
    });
    checks.push(auth);

    if (auth.status === 'FAIL') {
      return { ok: false, mock: false, connection: credentials.label, checks };
    }

    checks.push(
      await this.check(`${credentials.contactObject} access`, async () => {
        const describe = await this.client.request<{ fields: { name: string; externalId?: boolean }[] }>(
          credentials,
          {
            method: 'GET',
            path: `/sobjects/${credentials.contactObject}/describe`,
            operation: 'describe.contact',
          },
        );

        const field = describe.fields.find((f) => f.name === credentials.externalIdField);
        if (!field) {
          throw new Error(
            `${credentials.externalIdField} does not exist on ${credentials.contactObject}. Create it as a unique External ID text field, or every sync will duplicate contacts.`,
          );
        }
        if (!field.externalId) {
          throw new Error(`${credentials.externalIdField} exists but is not marked External ID`);
        }
        return `${describe.fields.length} fields readable, ${credentials.externalIdField} is a valid External ID`;
      }),
    );

    checks.push(
      await this.check(`${credentials.activityObject} access`, async () => {
        await this.client.request(credentials, {
          method: 'GET',
          path: `/sobjects/${credentials.activityObject}/describe`,
          operation: 'describe.activity',
        });
        return `Message history can be written to ${credentials.activityObject}`;
      }),
    );

    checks.push(
      await this.check('API allowance', async () => {
        const usage = await this.client.apiUsage(credentials);
        if (!usage) return 'Could not read the org limits';
        const remaining = usage.limit - usage.used;
        if (remaining < usage.limit * 0.1) {
          throw new Error(`Only ${remaining} of ${usage.limit} daily calls left — syncs will start failing`);
        }
        return `${remaining} of ${usage.limit} daily calls remaining`;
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
    try {
      return { name, status: 'PASS', detail: await run() };
    } catch (error) {
      return {
        name,
        status: 'FAIL',
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
