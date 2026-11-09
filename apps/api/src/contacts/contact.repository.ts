import { Injectable, Logger } from '@nestjs/common';
import { Contact, Prisma } from '@prisma/client';
import { StorageRouter } from '../connections/storage-router.service';
import { SalesCloudCredentialResolver } from '../integrations/salescloud/salescloud-credentials';
import { SalesCloudRecordsService } from '../integrations/salescloud/salescloud-records.service';
import { SfmcCredentialResolver } from '../integrations/sfmc/sfmc-credentials';
import { SfmcDataExtensionService } from '../integrations/sfmc/sfmc-data-extension.service';
import { sfmcConfig } from '../integrations/sfmc/sfmc.config';
import { PrismaService } from '../prisma/prisma.service';

export interface ContactInput {
  projectId?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  mobile?: string;
  whatsappNumber?: string;
  company?: string;
  country?: string;
  state?: string;
  city?: string;
  contactType?: string;
  emailConsent?: boolean | string;
  whatsappConsent?: boolean | string;
  marketingConsent?: boolean | string;
  tags?: string[] | string;
  consentUpdatedAt?: Date;
}

/**
 * Where a contact lives.
 *
 * Postgres holds the record the product reads on every screen; Marketing Cloud
 * holds the copy a journey sends to. The write order is deliberate — Postgres
 * first, then the mirror — because the app must not show a contact it could not
 * store, and a mirror that lags by a second is harmless while a phantom contact
 * is not.
 *
 * Everything above this class talks to it in terms of contacts, never rows or
 * subscriber keys. Moving the mirror to another system, or dropping it, is a
 * change to this file alone.
 */
@Injectable()
export class ContactRepository {
  private readonly logger = new Logger(ContactRepository.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dataExtensions: SfmcDataExtensionService,
    private readonly credentials: SfmcCredentialResolver,
    private readonly router: StorageRouter,
    private readonly salesCloud: SalesCloudCredentialResolver,
    private readonly salesCloudRecords: SalesCloudRecordsService,
  ) {}

  async create(organizationId: string, input: ContactInput): Promise<Contact> {
    const contact = await this.prisma.contact.create({
      data: {
        organizationId,
        projectId: input.projectId ?? null,
        firstName: input.firstName ?? 'Unknown',
        ...this.scalars(input),
        consentUpdatedAt: input.consentUpdatedAt,
      },
    });
    await this.mirror(contact);
    return contact;
  }

  async update(organizationId: string, id: string, input: ContactInput): Promise<Contact> {
    const contact = await this.prisma.contact.update({
      where: { id },
      data: {
        ...(input.firstName ? { firstName: input.firstName } : {}),
        ...this.scalars(input),
        ...(input.consentUpdatedAt ? { consentUpdatedAt: input.consentUpdatedAt } : {}),
      },
    });
    await this.mirror(contact);
    return contact;
  }

  async findById(organizationId: string, id: string): Promise<Contact | null> {
    return this.prisma.contact.findFirst({ where: { id, organizationId } });
  }

  async findByEmail(organizationId: string, email: string): Promise<Contact | null> {
    return this.prisma.contact.findFirst({ where: { organizationId, email: email.toLowerCase() } });
  }

  /** Re-sends every contact to the mirror. Used by the admin resync action. */
  async resyncAll(organizationId: string): Promise<{ synced: number }> {
    const contacts = await this.prisma.contact.findMany({ where: { organizationId, isActive: true } });
    for (const contact of contacts) await this.mirror(contact);
    return { synced: contacts.length };
  }

  /**
   * The subscriber key. Prefixed with the tenant so two organisations with the
   * same customer cannot collide in a shared Marketing Cloud business unit.
   */
  static contactKey(contact: Pick<Contact, 'organizationId' | 'id'>): string {
    return `${contact.organizationId.slice(-8)}:${contact.id}`;
  }

  /**
   * Writes the contact to whichever org its project belongs to — FNP's tenant
   * for an FNP contact, Cobb Italy's for theirs, and the workspace's own
   * credentials for a contact that belongs to no client.
   */
  private async mirror(contact: Contact): Promise<void> {
    if (!sfmcConfig().mirrorAppRecords) return;

    const target = await this.router.forProject(contact.organizationId, contact.projectId);

    // A Sales Cloud project writes a Contact record; a Marketing Cloud one
    // writes a Data Extension row. Same call site, different client org.
    if (SalesCloudCredentialResolver.isSalesCloud(target)) {
      const credentials = this.salesCloud.fromTarget(target);
      const { failed } = await this.salesCloudRecords.upsertContacts(credentials, [contact]);

      if (failed.length > 0) {
        this.logger.warn(
          `Contact ${contact.id} was saved locally but not written to ${credentials.label}: ${failed[0].reason}`,
        );
        return;
      }

      const externalId = SalesCloudRecordsService.externalId(contact);
      if (contact.externalId !== externalId) {
        await this.prisma.contact.update({
          where: { id: contact.id },
          data: { externalId },
        });
      }
      return;
    }

    const credentials = this.credentials.fromTarget(target);

    const contactKey = ContactRepository.contactKey(contact);
    const { skipped } = await this.dataExtensions.upsert(
      credentials,
      'Contacts',
      [
        {
          ContactKey: contactKey,
          OrganizationId: contact.organizationId,
          ContactId: contact.id,
          FirstName: contact.firstName,
          LastName: contact.lastName,
          EmailAddress: contact.email,
          Mobile: contact.mobile,
          WhatsAppNumber: contact.whatsappNumber,
          Company: contact.company,
          Country: contact.country,
          State: contact.state,
          City: contact.city,
          ContactType: contact.contactType,
          EmailConsent: contact.emailConsent,
          WhatsAppConsent: contact.whatsappConsent,
          MarketingConsent: contact.marketingConsent,
          ConsentUpdatedDate: contact.consentUpdatedAt,
          Tags: contact.tags.join('|'),
          CreatedDate: contact.createdAt,
          ModifiedDate: contact.updatedAt,
        },
      ],
      { tolerant: true },
    );

    if (skipped) {
      this.logger.warn(
        `Contact ${contact.id} was saved locally but not written to ${credentials.label}`,
      );
      return;
    }

    if (contact.sfmcContactKey !== contactKey) {
      await this.prisma.contact.update({
        where: { id: contact.id },
        data: { sfmcContactKey: contactKey },
      });
    }
  }

  /**
   * Coerces the loose shapes a CSV produces. "TRUE", "yes" and "1" all mean
   * consent, because that is what people actually export from a CRM.
   */
  private scalars(input: ContactInput): Omit<Prisma.ContactUncheckedCreateInput, 'organizationId' | 'firstName'> {
    const bool = (value: boolean | string | undefined): boolean | undefined => {
      if (value === undefined) return undefined;
      if (typeof value === 'boolean') return value;
      return ['true', 'yes', 'y', '1'].includes(value.trim().toLowerCase());
    };

    const tags =
      input.tags === undefined
        ? undefined
        : Array.isArray(input.tags)
          ? input.tags
          : input.tags.split(/[|,]/).map((tag) => tag.trim()).filter(Boolean);

    return {
      ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
      ...(input.email !== undefined ? { email: input.email.toLowerCase() } : {}),
      ...(input.mobile !== undefined ? { mobile: input.mobile } : {}),
      ...(input.whatsappNumber !== undefined ? { whatsappNumber: input.whatsappNumber } : {}),
      ...(input.company !== undefined ? { company: input.company } : {}),
      ...(input.country !== undefined ? { country: input.country } : {}),
      ...(input.state !== undefined ? { state: input.state } : {}),
      ...(input.city !== undefined ? { city: input.city } : {}),
      ...(input.contactType !== undefined
        ? { contactType: input.contactType.toUpperCase() as never }
        : {}),
      ...(bool(input.emailConsent) !== undefined ? { emailConsent: bool(input.emailConsent) } : {}),
      ...(bool(input.whatsappConsent) !== undefined
        ? { whatsappConsent: bool(input.whatsappConsent) }
        : {}),
      ...(bool(input.marketingConsent) !== undefined
        ? { marketingConsent: bool(input.marketingConsent) }
        : {}),
      ...(tags !== undefined ? { tags } : {}),
    };
  }
}
