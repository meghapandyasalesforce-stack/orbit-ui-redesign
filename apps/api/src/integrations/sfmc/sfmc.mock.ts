import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { CLIENT_DATA_EXTENSIONS } from './data-extensions.catalog';
import { deKey } from './sfmc.config';
import type { DeRow } from './sfmc-data-extension.service';

/**
 * The offline stand-in for Marketing Cloud.
 *
 * It exists so the product can be developed and demonstrated without a tenant,
 * and it is honest about being fake: message ids are prefixed `mock-`, and the
 * health endpoint and every send response report mock mode. Nothing here ever
 * claims a real delivery.
 *
 * Behaviour is deterministic — the same input yields the same id and the same
 * outcome — so a test can assert on it. One address in twelve is failed on
 * purpose, because a demo where sending never fails teaches the wrong lesson
 * about the error states the UI has to handle.
 */
@Injectable()
export class SfmcMock {
  private readonly logger = new Logger('SfmcMock');
  private readonly extensions = new Map<string, DeRow[]>();

  constructor() {
    // Mirrors what provisioning actually creates, so the mock cannot hide a
    // table that would not exist against a real tenant.
    for (const definition of CLIENT_DATA_EXTENSIONS) this.extensions.set(deKey(definition.key), []);
  }

  hasExtension(key: string): boolean {
    return this.extensions.has(key);
  }

  createExtension(key: string): void {
    if (!this.extensions.has(key)) this.extensions.set(key, []);
  }

  recordUpsert(key: string, rows: DeRow[]): void {
    const table = this.extensions.get(key) ?? [];
    table.push(...rows);
    this.extensions.set(key, table);
    this.logger.debug(`mock upsert ${rows.length} row(s) into ${key}`);
  }

  recordDelete(key: string, keys: Record<string, string>[]): void {
    this.logger.debug(`mock delete ${keys.length} row(s) from ${key}`);
  }

  lookup(key: string, filter: Record<string, string>): DeRow[] {
    const table = this.extensions.get(key) ?? [];
    return table.filter((row) =>
      Object.entries(filter).every(([field, value]) => String(row[field]) === String(value)),
    );
  }

  rowCount(key: string): number {
    return this.extensions.get(key)?.length ?? 0;
  }

  /** A stable pseudo-id so repeated runs produce the same value. */
  messageId(seed: string): string {
    return `mock-${createHash('sha256').update(seed).digest('hex').slice(0, 20)}`;
  }

  /**
   * Deterministic outcome for a recipient. Addresses containing "bounce" or
   * "invalid" always fail, so a demo can show the failure path on purpose.
   */
  outcome(recipient: string): { accepted: boolean; errorCode?: string; errorMessage?: string } {
    const address = recipient.toLowerCase();
    if (address.includes('bounce') || address.includes('invalid')) {
      return {
        accepted: false,
        errorCode: 'HARD_BOUNCE',
        errorMessage: 'Recipient address does not exist',
      };
    }

    const bucket = createHash('sha256').update(address).digest()[0] % 12;
    if (bucket === 0) {
      return {
        accepted: false,
        errorCode: 'PROVIDER_REJECTED',
        errorMessage: 'The provider rejected this recipient',
      };
    }
    return { accepted: true };
  }
}
