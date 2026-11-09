import { Injectable, Logger } from '@nestjs/common';
import { IntegrationError } from '../../common/errors/integration.error';
import { CLIENT_DATA_EXTENSIONS, DeDefinition, DeField, definitionFor } from './data-extensions.catalog';
import { DeRow, restoreFieldCase } from './de-row';
import { SfmcClient } from './sfmc.client';
import { SfmcCredentials, SfmcCredentialResolver } from './sfmc-credentials';
import { SfmcMock } from './sfmc.mock';
import { SfmcSoapClient } from './sfmc-soap.client';

export { DeRow, restoreFieldCase };

/**
 * Reads and writes Data Extension rows.
 *
 * Writes are upserts against the primary key, which is what makes the mirror
 * idempotent: replaying a sync produces the same rows rather than duplicates.
 * Rows are sent in batches because the Data API accepts an array and a
 * per-row request would spend the tenant's rate limit on protocol overhead.
 */
@Injectable()
export class SfmcDataExtensionService {
  private readonly logger = new Logger(SfmcDataExtensionService.name);
  private static readonly BATCH_SIZE = 50;

  constructor(
    private readonly client: SfmcClient,
    private readonly mock: SfmcMock,
    private readonly soap: SfmcSoapClient,
  ) {}

  /**
   * Upsert rows by primary key.
   *
   * A mirror write must never break the user's action, so `tolerant` mode logs
   * and returns instead of throwing. A write to a SOURCE extension — a send
   * record, a contact — is not tolerant: losing that silently would leave the
   * app claiming something happened in SFMC that did not.
   */
  async upsert(
    credentials: SfmcCredentials,
    key: string,
    rows: DeRow[],
    options: { tolerant?: boolean } = {},
  ): Promise<{ written: number; skipped: boolean }> {
    if (rows.length === 0) return { written: 0, skipped: false };

    const definition = definitionFor(key);
    if (!definition) throw new Error(`Unknown Data Extension "${key}"`);

    const name = SfmcCredentialResolver.deKey(credentials, key);

    if (credentials.mock) {
      this.mock.recordUpsert(name, rows);
      return { written: rows.length, skipped: false };
    }

    const prepared = rows.map((row) => this.coerce(definition, row));
    let written = 0;

    for (let i = 0; i < prepared.length; i += SfmcDataExtensionService.BATCH_SIZE) {
      const batch = prepared.slice(i, i + SfmcDataExtensionService.BATCH_SIZE);
      try {
        await this.client.request({
          credentials,
          method: 'POST',
          operation: `de.upsert.${key}`,
          path: `/data/v1/async/dataextensions/key:${name}/rows`,
          body: { items: batch },
        });
        written += batch.length;
      } catch (error) {
        if (!options.tolerant) throw error;
        this.logger.warn(
          `Mirror write to ${name} (${credentials.label}) failed and was dropped: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return { written, skipped: true };
      }
    }

    return { written, skipped: false };
  }

  async lookup(
    credentials: SfmcCredentials,
    key: string,
    filter: Record<string, string>,
    pageSize = 50,
  ): Promise<DeRow[]> {
    const name = SfmcCredentialResolver.deKey(credentials, key);
    if (credentials.mock) return this.mock.lookup(name, filter);

    const query = Object.entries(filter)
      .map(([field, value]) => `${field} eq '${String(value).replace(/'/g, "''")}'`)
      .join(' and ');

    const response = await this.client.request<{ items?: { values: DeRow }[] }>({
      credentials,
      method: 'GET',
      operation: `de.lookup.${key}`,
      path: `/data/v1/customobjectdata/key/${name}/rowset`,
      query: { $filter: query, $pageSize: pageSize },
    });

    return (response.items ?? []).map((item) => restoreFieldCase(definitionFor(key), item.values));
  }

  async deleteRows(
    credentials: SfmcCredentials,
    key: string,
    primaryKeys: Record<string, string>[],
  ): Promise<void> {
    const name = SfmcCredentialResolver.deKey(credentials, key);
    if (credentials.mock) {
      this.mock.recordDelete(name, primaryKeys);
      return;
    }
    await this.client.request({
      credentials,
      method: 'POST',
      operation: `de.delete.${key}`,
      path: `/data/v1/customobjectdata/key/${name}/rows/delete`,
      body: { keys: primaryKeys },
    });
  }

  /** Does this extension exist? Used by the connection test and by provisioning. */
  async exists(credentials: SfmcCredentials, key: string): Promise<boolean> {
    const name = SfmcCredentialResolver.deKey(credentials, key);
    if (credentials.mock) return this.mock.hasExtension(name);
    try {
      await this.client.request({
        credentials,
        method: 'GET',
        operation: `de.describe.${key}`,
        path: `/data/v1/customobjectdata/key/${name}/rowset`,
        query: { $pageSize: 1 },
      });
      return true;
    } catch (error) {
      if (error instanceof IntegrationError && error.providerStatus === 404) return false;
      throw error;
    }
  }

  /**
   * Creates any missing extension from the catalogue. Existing ones are left
   * alone — altering a live DE's schema from an app deploy is how a marketer
   * loses a column they were filtering a journey on.
   */
  async provision(
    credentials: SfmcCredentials,
    options: { folderName?: string } = {},
  ): Promise<{ created: string[]; existing: string[]; folder?: string }> {
    const created: string[] = [];
    const existing: string[] = [];
    const folderName = options.folderName ?? 'Orbit';

    // Resolved once for the whole run — every extension lands in one folder.
    const categoryId = credentials.mock ? 0 : await this.resolveFolder(credentials, folderName);

    // Client-scoped only. Orbit's own tables — the workspace list, the user
    // list, the audit trail — have no business inside a customer's org.
    for (const definition of CLIENT_DATA_EXTENSIONS) {
      const name = SfmcCredentialResolver.deKey(credentials, definition.key);

      if (await this.exists(credentials, definition.key)) {
        existing.push(name);
        continue;
      }

      if (credentials.mock) {
        this.mock.createExtension(name);
        created.push(name);
        continue;
      }

      await this.client.request({
        credentials,
        method: 'POST',
        operation: `de.create.${definition.key}`,
        path: '/data/v1/customobjects',
        body: {
          name,
          key: name,
          categoryId,
          description: definition.description,
          isSendable: definition.isSendable ?? false,
          ...(definition.isSendable
            ? {
                sendableCustomObjectField: definition.sendableField,
                sendableSubscriberField: definition.sendableSubscriberField,
              }
            : {}),
          fields: definition.fields.map((field, ordinal) => this.fieldPayload(field, ordinal)),
        },
      });
      created.push(name);
    }

    return { created, existing, folder: credentials.mock ? undefined : folderName };
  }

  /**
   * One field, in the shape the live create endpoint insists on.
   *
   * The documented payload and the accepted payload are not the same thing.
   * Against a real tenant this endpoint refuses a field, one error at a time,
   * until every flag below is present — `isNullable`, `ordinal`,
   * `isTemplateField` and `mustOverride` are each "required for Field" even
   * though the docs show them as optional and every value here is the obvious
   * default. The mock accepted the short form, which is exactly the kind of
   * difference only a live call finds.
   *
   * Two lengths are load-bearing:
   *
   * - `Decimal` is rejected without a length and scale.
   * - `EmailAddress` is rejected without a length, and the error says the
   *   opposite — "Length is invalid for field F because it does not have a
   *   data type of Text" — so it reads as though the length is the problem.
   */
  private fieldPayload(field: DeField, ordinal: number): Record<string, unknown> {
    const isPrimaryKey = field.isPrimaryKey ?? false;
    const isRequired = field.isRequired ?? isPrimaryKey;

    const length =
      field.length ??
      (field.type === 'Decimal' ? 18 : field.type === 'EmailAddress' ? 254 : undefined);

    return {
      name: field.name,
      type: field.type,
      ordinal,
      ...(length !== undefined ? { length } : {}),
      ...(field.type === 'Decimal' ? { scale: field.scale ?? 2 } : {}),
      isPrimaryKey,
      isRequired,
      isNullable: !isRequired && !isPrimaryKey,
      isTemplateField: false,
      isHidden: false,
      isReadOnly: false,
      isInheritable: false,
      isOverridable: false,
      mustMatch: false,
      mustOverride: false,
      ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
    };
  }

  /**
   * Which folder Orbit's Data Extensions are created in.
   *
   * The REST create endpoint requires a `categoryId` and answers "A valid
   * categoryId must be provided" without one, but Marketing Cloud has no REST
   * endpoint that lists Data Extension folders — `/asset/v1/content/categories`
   * returns Content Builder's asset tree, which is a different tree. Folders
   * are reachable only through the SOAP `DataFolder` object, and a
   * server-to-server installed package is often not permitted to read it: the
   * tenant this was verified against answers `OverallStatus: Error` with an
   * empty status message for every SOAP retrieve, including object types its
   * scopes plainly cover.
   *
   * So a configured id wins, SOAP is only an attempt, and the failure names the
   * one thing the operator has to paste rather than reporting that folders are
   * missing.
   */
  private async resolveFolder(credentials: SfmcCredentials, folderName: string): Promise<number> {
    if (credentials.folderId) return credentials.folderId;

    try {
      return await this.soap.ensureFolder(credentials, folderName);
    } catch (error) {
      this.logger.warn(
        `Could not resolve a Data Extension folder in ${credentials.label} over SOAP: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw new IntegrationError(
        'SFMC',
        'SFMC_FOLDER_ID_REQUIRED',
        `${credentials.label} needs a Data Extension folder id before Orbit can create its tables. ` +
          'In Email Studio open Data Extensions, select the folder to use, and copy the number ' +
          'from the end of the address bar into the connection\'s "Data Extension folder id".',
        { cause: error },
      );
    }
  }

  /**
   * Fits values to the declared schema before they leave.
   *
   * SFMC truncates over-length text without complaint, so a value that is too
   * long is caught here and logged — silently storing a clipped email address
   * is worse than a warning nobody reads, because it fails at send time.
   */
  private coerce(definition: DeDefinition, row: DeRow): DeRow {
    const result: DeRow = {};

    for (const field of definition.fields) {
      const value = row[field.name];
      if (value === undefined || value === null) {
        if (field.isRequired && field.name.endsWith('Date')) result[field.name] = new Date().toISOString();
        continue;
      }

      if (field.type === 'Boolean') {
        result[field.name] = Boolean(value);
      } else if (field.type === 'Number' || field.type === 'Decimal') {
        result[field.name] = Number(value);
      } else if (field.type === 'Date') {
        result[field.name] = value instanceof Date ? value.toISOString() : String(value);
      } else {
        const text = String(value);
        if (field.length && text.length > field.length) {
          this.logger.warn(
            `${definition.key}.${field.name} is ${text.length} characters, ` +
              `over the ${field.length} the Data Extension allows — storing it truncated`,
          );
          result[field.name] = text.slice(0, field.length);
        } else {
          result[field.name] = text;
        }
      }
    }

    return result;
  }
}

