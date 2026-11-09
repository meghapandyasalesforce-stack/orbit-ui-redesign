import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CLIENT_DATA_EXTENSIONS,
  DATA_EXTENSIONS,
  definitionFor,
} from '../src/integrations/sfmc/data-extensions.catalog.ts';
import { restoreFieldCase } from '../src/integrations/sfmc/de-row.ts';

/**
 * Provisioning, the connection test and the generated SSJS page all work from
 * CLIENT_DATA_EXTENSIONS. What must never happen is one of Orbit's own tables
 * being created inside a customer's Salesforce org — so the boundary is pinned
 * here by name rather than left to whoever edits the catalogue next.
 */
describe('what reaches a client org', () => {
  const PLATFORM = ['Organizations', 'Users', 'Comments', 'Notifications', 'AuditLogs'];

  it('keeps Orbit’s own operational data out of the client list', () => {
    for (const key of PLATFORM) {
      assert.equal(definitionFor(key)?.scope, 'PLATFORM', `${key} must stay in Orbit`);
      assert.ok(
        !CLIENT_DATA_EXTENSIONS.some((definition) => definition.key === key),
        `${key} must not be provisioned into a client org`,
      );
    }
  });

  it('sends the customer-facing data to the client org', () => {
    for (const key of ['Contacts', 'Communications', 'CommunicationEvents', 'Campaigns']) {
      assert.ok(
        CLIENT_DATA_EXTENSIONS.some((definition) => definition.key === key),
        `${key} belongs in the client's org`,
      );
    }
  });

  it('leaves nothing unclassified', () => {
    for (const definition of DATA_EXTENSIONS) {
      assert.ok(
        definition.scope === 'CLIENT' || definition.scope === 'PLATFORM',
        `${definition.key} has no scope`,
      );
    }
  });
});

/**
 * These assertions come from a live Marketing Cloud tenant, not the docs. The
 * mock echoes back whatever casing it was given, so nothing here fails without
 * the fix — which is the point: this is the difference the mock could not show.
 */
describe('restoreFieldCase', () => {
  const contacts = definitionFor('Contacts');

  it('restores the declared casing on a row read from a live tenant', () => {
    // Verbatim from the live account, after writing one contact through the app.
    const row = restoreFieldCase(contacts, {
      organizationid: 'cmstdy4lf0003o8cr7hl7cgle',
      contactid: 'cmsu18c0t0009itt88nnj929s',
      firstname: 'Live',
      lastname: 'Check',
      emailaddress: 'live.check@paarsiv.com',
      emailconsent: 'True',
    });

    assert.equal(row.EmailAddress, 'live.check@paarsiv.com');
    assert.equal(row.ContactId, 'cmsu18c0t0009itt88nnj929s');
    assert.equal(row.FirstName, 'Live');
    assert.equal(row.OrganizationId, 'cmstdy4lf0003o8cr7hl7cgle');
  });

  it('leaves a row that already has the right casing alone', () => {
    const row = restoreFieldCase(contacts, { EmailAddress: 'a@b.com', FirstName: 'A' });
    assert.deepEqual(row, { EmailAddress: 'a@b.com', FirstName: 'A' });
  });

  it('passes through a column the catalogue does not know about', () => {
    // A client may add their own field to one of Orbit's extensions.
    const row = restoreFieldCase(contacts, { emailaddress: 'a@b.com', Client_Segment__c: 'VIP' });
    assert.equal(row.EmailAddress, 'a@b.com');
    assert.equal(row.Client_Segment__c, 'VIP');
  });

  it('returns the row untouched when the extension is not in the catalogue', () => {
    const row = restoreFieldCase(undefined, { anything: 1 });
    assert.deepEqual(row, { anything: 1 });
  });
});
