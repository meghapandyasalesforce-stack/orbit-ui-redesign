import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PaginationQuery, skipTake, toPage } from '../common/lib/pagination';
import { AuthUser } from '../common/types/auth-user';
import { AuditService } from '../platform/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ContactRepository } from './contact.repository';
import { CreateContactDto } from './dto/create-contact.dto';
import { ImportContactsDto } from './dto/import-contacts.dto';
import { ListContactsQuery } from './dto/list-contacts.dto';
import { UpdateContactDto } from './dto/update-contact.dto';

@Injectable()
export class ContactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: ContactRepository,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, query: ListContactsQuery) {
    const search = query.search?.trim();
    const where: Prisma.ContactWhereInput = {
      organizationId: user.organizationId,
      ...(query.includeInactive ? {} : { isActive: true }),
      ...(query.contactType ? { contactType: query.contactType } : {}),
      ...(query.company ? { company: { contains: query.company, mode: 'insensitive' } } : {}),
      ...(query.tag ? { tags: { has: query.tag } } : {}),
      ...(query.listId ? { listMemberships: { some: { listId: query.listId } } } : {}),
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.emailConsent !== undefined ? { emailConsent: query.emailConsent } : {}),
      ...(query.whatsappConsent !== undefined ? { whatsappConsent: query.whatsappConsent } : {}),
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { company: { contains: search, mode: 'insensitive' } },
              { mobile: { contains: search } },
              { whatsappNumber: { contains: search } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.contact.findMany({
        where,
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        ...skipTake(query),
        include: { _count: { select: { communications: true } } },
      }),
      this.prisma.contact.count({ where }),
    ]);
    return toPage(items, total, query);
  }

  async get(user: AuthUser, id: string) {
    const contact = await this.prisma.contact.findFirst({
      where: { id, organizationId: user.organizationId },
      include: {
        listMemberships: { include: { list: { select: { id: true, name: true } } } },
        communications: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: { task: { select: { id: true, key: true, title: true } } },
        },
      },
    });
    if (!contact) throw new NotFoundException('Contact not found');
    return contact;
  }

  async create(user: AuthUser, dto: CreateContactDto) {
    this.assertReachable(dto);
    const contact = await this.repository.create(user.organizationId, {
      ...dto,
      consentUpdatedAt: this.consentTouched(dto) ? new Date() : undefined,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'contact.create',
      entityType: 'CONTACT',
      entityId: contact.id,
      newValue: { email: contact.email, whatsappNumber: contact.whatsappNumber },
    });
    return contact;
  }

  async update(user: AuthUser, id: string, dto: UpdateContactDto) {
    const existing = await this.prisma.contact.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!existing) throw new NotFoundException('Contact not found');

    const contact = await this.repository.update(user.organizationId, id, {
      ...dto,
      consentUpdatedAt: this.consentTouched(dto) ? new Date() : undefined,
    });

    // Consent is the one field worth its own audit line: it is the answer to
    // "why did we message this person?" months after the fact.
    if (this.consentTouched(dto)) {
      await this.audit.record({
        organizationId: user.organizationId,
        actorId: user.userId,
        action: 'contact.consent',
        entityType: 'CONTACT',
        entityId: id,
        oldValue: {
          email: existing.emailConsent,
          whatsapp: existing.whatsappConsent,
          marketing: existing.marketingConsent,
        },
        newValue: {
          email: contact.emailConsent,
          whatsapp: contact.whatsappConsent,
          marketing: contact.marketingConsent,
        },
      });
    }
    return contact;
  }

  /** Contacts are deactivated, never deleted — their message history outlives them. */
  async deactivate(user: AuthUser, id: string) {
    const contact = await this.prisma.contact.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!contact) throw new NotFoundException('Contact not found');

    await this.prisma.contact.update({ where: { id }, data: { isActive: false } });
    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'contact.deactivate',
      entityType: 'CONTACT',
      entityId: id,
    });
    return { deactivated: true };
  }

  // ----------------------------------------------------------------- lists

  async listCollections(user: AuthUser) {
    return this.prisma.contactList.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: 'asc' },
      include: { _count: { select: { members: true } } },
    });
  }

  async createCollection(user: AuthUser, name: string, description?: string) {
    return this.prisma.contactList.create({
      data: { organizationId: user.organizationId, name, description },
      include: { _count: { select: { members: true } } },
    });
  }

  async setCollectionMembers(user: AuthUser, listId: string, contactIds: string[], mode: 'add' | 'replace') {
    const list = await this.prisma.contactList.findFirst({
      where: { id: listId, organizationId: user.organizationId },
    });
    if (!list) throw new NotFoundException('List not found');

    const contacts = await this.prisma.contact.findMany({
      where: { id: { in: contactIds }, organizationId: user.organizationId },
      select: { id: true },
    });

    if (mode === 'replace') {
      await this.prisma.contactListMember.deleteMany({ where: { listId } });
    }
    await this.prisma.contactListMember.createMany({
      data: contacts.map((contact) => ({ listId, contactId: contact.id })),
      skipDuplicates: true,
    });

    return { members: await this.prisma.contactListMember.count({ where: { listId } }) };
  }

  async deleteCollection(user: AuthUser, id: string) {
    const list = await this.prisma.contactList.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { _count: { select: { campaigns: true } } },
    });
    if (!list) throw new NotFoundException('List not found');
    if (list._count.campaigns > 0) {
      throw new BadRequestException('A campaign still points at this list');
    }
    await this.prisma.contactList.delete({ where: { id } });
    return { deleted: true };
  }

  // ------------------------------------------------------- import / export

  /**
   * Import in two passes: preview first, commit second.
   *
   * The preview is not a nicety. A CSV of five thousand contacts with a shifted
   * column is a mailing to the wrong people, and the only moment to catch it is
   * before the write.
   */
  async importPreview(user: AuthUser, dto: ImportContactsDto) {
    const rows = this.parseCsv(dto.csv);
    if (rows.length === 0) throw new BadRequestException('That file has no data rows');

    const emails = rows.map((row) => row.email?.toLowerCase()).filter(Boolean) as string[];
    const existing = await this.prisma.contact.findMany({
      where: { organizationId: user.organizationId, email: { in: emails } },
      select: { id: true, email: true, firstName: true, lastName: true },
    });
    const existingByEmail = new Map(existing.map((c) => [c.email?.toLowerCase(), c]));

    const seen = new Set<string>();
    const analysed = rows.map((row, index) => {
      const email = row.email?.toLowerCase();
      const problems: string[] = [];

      if (!row.firstName) problems.push('missing first name');
      if (!email && !row.whatsappNumber) problems.push('no email and no WhatsApp number');
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) problems.push('email is not valid');
      if (row.whatsappNumber && !/^\+?[0-9]{8,15}$/.test(row.whatsappNumber.replace(/[\s-]/g, ''))) {
        problems.push('WhatsApp number is not a plausible phone number');
      }

      const duplicateInFile = email ? seen.has(email) : false;
      if (email) seen.add(email);

      return {
        line: index + 2,
        data: row,
        problems,
        duplicateInFile,
        existingContactId: email ? (existingByEmail.get(email)?.id ?? null) : null,
      };
    });

    return {
      total: analysed.length,
      valid: analysed.filter((r) => r.problems.length === 0 && !r.duplicateInFile).length,
      invalid: analysed.filter((r) => r.problems.length > 0).length,
      duplicatesInFile: analysed.filter((r) => r.duplicateInFile).length,
      willUpdate: analysed.filter((r) => r.existingContactId && r.problems.length === 0).length,
      willCreate: analysed.filter((r) => !r.existingContactId && r.problems.length === 0 && !r.duplicateInFile).length,
      rows: analysed.slice(0, 50),
    };
  }

  async importCommit(user: AuthUser, dto: ImportContactsDto) {
    const preview = await this.importPreview(user, dto);
    const rows = this.parseCsv(dto.csv);

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const seen = new Set<string>();

    for (const row of rows) {
      const email = row.email?.toLowerCase();
      const invalid =
        !row.firstName ||
        (!email && !row.whatsappNumber) ||
        (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) ||
        (email && seen.has(email));
      if (invalid) {
        skipped += 1;
        continue;
      }
      if (email) seen.add(email);

      const existing = email
        ? await this.prisma.contact.findFirst({
            where: { organizationId: user.organizationId, email },
            select: { id: true },
          })
        : null;

      if (existing) {
        if (dto.updateExisting) {
          await this.repository.update(user.organizationId, existing.id, row);
          updated += 1;
        } else {
          skipped += 1;
        }
      } else {
        await this.repository.create(user.organizationId, {
          ...row,
          consentUpdatedAt: this.consentTouched(row) ? new Date() : undefined,
        });
        created += 1;
      }
    }

    if (dto.listId) {
      const contacts = await this.prisma.contact.findMany({
        where: {
          organizationId: user.organizationId,
          email: { in: [...seen] },
        },
        select: { id: true },
      });
      await this.prisma.contactListMember.createMany({
        data: contacts.map((contact) => ({ listId: dto.listId!, contactId: contact.id })),
        skipDuplicates: true,
      });
    }

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'contact.import',
      entityType: 'CONTACT',
      entityId: dto.listId ?? 'bulk',
      newValue: { created, updated, skipped, rows: preview.total },
    });

    return { created, updated, skipped, total: preview.total };
  }

  async exportCsv(user: AuthUser, query: ListContactsQuery): Promise<string> {
    const { items } = await this.list(user, { ...query, page: 1, limit: 5000 });
    const header = [
      'firstName',
      'lastName',
      'email',
      'mobile',
      'whatsappNumber',
      'company',
      'country',
      'state',
      'city',
      'contactType',
      'emailConsent',
      'whatsappConsent',
      'marketingConsent',
      'tags',
    ];

    const escape = (value: unknown): string => {
      const text = value === null || value === undefined ? '' : String(value);
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };

    const lines = items.map((contact) =>
      [
        contact.firstName,
        contact.lastName,
        contact.email,
        contact.mobile,
        contact.whatsappNumber,
        contact.company,
        contact.country,
        contact.state,
        contact.city,
        contact.contactType,
        contact.emailConsent,
        contact.whatsappConsent,
        contact.marketingConsent,
        contact.tags.join('|'),
      ]
        .map(escape)
        .join(','),
    );

    return [header.join(','), ...lines].join('\n');
  }

  // --------------------------------------------------------------- helpers

  /**
   * A minimal RFC 4180 reader: quoted fields, escaped quotes, embedded commas
   * and newlines. Splitting on commas would corrupt "Mumbai, Maharashtra".
   */
  private parseCsv(csv: string): Record<string, string>[] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let quoted = false;

    for (let i = 0; i < csv.length; i += 1) {
      const char = csv[i];
      if (quoted) {
        if (char === '"') {
          if (csv[i + 1] === '"') {
            field += '"';
            i += 1;
          } else quoted = false;
        } else field += char;
        continue;
      }
      if (char === '"') quoted = true;
      else if (char === ',') {
        row.push(field);
        field = '';
      } else if (char === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (char !== '\r') field += char;
    }
    if (field || row.length > 0) {
      row.push(field);
      rows.push(row);
    }

    const [header, ...body] = rows.filter((line) => line.some((cell) => cell.trim() !== ''));
    if (!header) return [];

    const keys = header.map((name) => this.normaliseHeader(name));
    return body.map((line) => {
      const record: Record<string, string> = {};
      keys.forEach((key, index) => {
        const value = (line[index] ?? '').trim();
        if (key && value) record[key] = value;
      });
      return record;
    });
  }

  /** Accepts "First Name", "first_name" and "firstname" as the same column. */
  private normaliseHeader(name: string): string {
    const cleaned = name.trim().toLowerCase().replace(/[\s_-]/g, '');
    const map: Record<string, string> = {
      firstname: 'firstName',
      lastname: 'lastName',
      name: 'firstName',
      email: 'email',
      emailaddress: 'email',
      mobile: 'mobile',
      phone: 'mobile',
      mobilenumber: 'mobile',
      whatsapp: 'whatsappNumber',
      whatsappnumber: 'whatsappNumber',
      company: 'company',
      organisation: 'company',
      organization: 'company',
      country: 'country',
      state: 'state',
      city: 'city',
      contacttype: 'contactType',
      type: 'contactType',
      emailconsent: 'emailConsent',
      whatsappconsent: 'whatsappConsent',
      marketingconsent: 'marketingConsent',
      tags: 'tags',
    };
    return map[cleaned] ?? '';
  }

  private consentTouched(dto: Partial<CreateContactDto> | Record<string, unknown>): boolean {
    return (
      dto.emailConsent !== undefined ||
      dto.whatsappConsent !== undefined ||
      dto.marketingConsent !== undefined
    );
  }

  private assertReachable(dto: CreateContactDto): void {
    if (!dto.email && !dto.whatsappNumber && !dto.mobile) {
      throw new BadRequestException('A contact needs an email address or a phone number');
    }
  }
}
