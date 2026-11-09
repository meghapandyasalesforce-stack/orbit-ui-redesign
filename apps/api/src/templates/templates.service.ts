import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Channel, Prisma, Template, TemplateScope } from '@prisma/client';
import { AuthUser } from '../common/types/auth-user';
import { SfmcContentService } from '../integrations/sfmc/sfmc-content.service';
import { SfmcCredentialResolver } from '../integrations/sfmc/sfmc-credentials';
import { WhatsAppProvider } from '../integrations/whatsapp/whatsapp.provider';
import { AuditService } from '../platform/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTemplateDto, UpdateTemplateDto } from './dto/template.dto';
import { extractVariables, render, renderWhatsAppBody } from './template-render';

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly content: SfmcContentService,
    private readonly credentials: SfmcCredentialResolver,
    private readonly whatsapp: WhatsAppProvider,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, filters: { channel?: Channel; projectId?: string; status?: string }) {
    const where: Prisma.TemplateWhereInput = {
      organizationId: user.organizationId,
      ...(filters.channel ? { channel: filters.channel } : {}),
      ...(filters.status ? { status: filters.status as never } : {}),
      // A personal template belongs to its author; everything else is shared.
      OR: [
        { scope: { in: [TemplateScope.SYSTEM, TemplateScope.ORGANIZATION] } },
        { scope: TemplateScope.PROJECT, ...(filters.projectId ? { projectId: filters.projectId } : {}) },
        { scope: TemplateScope.PERSONAL, ownerId: user.userId },
      ],
    };

    return this.prisma.template.findMany({
      where,
      orderBy: [{ channel: 'asc' }, { name: 'asc' }],
      include: { project: { select: { id: true, key: true } }, _count: { select: { communications: true } } },
    });
  }

  async get(user: AuthUser, id: string) {
    const template = await this.prisma.template.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { project: { select: { id: true, key: true } } },
    });
    if (!template) throw new NotFoundException('Template not found');
    return template;
  }

  async create(user: AuthUser, dto: CreateTemplateDto) {
    this.validateShape(dto);

    const variables =
      dto.channel === Channel.EMAIL
        ? extractVariables(dto.subject, dto.html, dto.text)
        : extractVariables(dto.headerText, dto.bodyText, dto.footerText);

    const template = await this.prisma.template.create({
      data: {
        organizationId: user.organizationId,
        channel: dto.channel,
        scope: dto.scope ?? TemplateScope.ORGANIZATION,
        projectId: dto.scope === TemplateScope.PROJECT ? dto.projectId : null,
        ownerId: dto.scope === TemplateScope.PERSONAL ? user.userId : null,
        name: dto.name,
        description: dto.description,
        subject: dto.subject,
        html: dto.html,
        text: dto.text,
        language: dto.language,
        category: dto.category,
        headerText: dto.headerText,
        bodyText: dto.bodyText,
        footerText: dto.footerText,
        buttons: dto.buttons as Prisma.InputJsonValue,
        variables,
        status: dto.status ?? 'DRAFT',
      },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'template.create',
      entityType: 'TEMPLATE',
      entityId: template.id,
      newValue: { name: template.name, channel: template.channel },
    });

    return template;
  }

  async update(user: AuthUser, id: string, dto: UpdateTemplateDto) {
    const existing = await this.get(user, id);

    const variables =
      existing.channel === Channel.EMAIL
        ? extractVariables(dto.subject ?? existing.subject, dto.html ?? existing.html, dto.text ?? existing.text)
        : extractVariables(
            dto.headerText ?? existing.headerText,
            dto.bodyText ?? existing.bodyText,
            dto.footerText ?? existing.footerText,
          );

    return this.prisma.template.update({
      where: { id },
      data: {
        name: dto.name,
        description: dto.description,
        subject: dto.subject,
        html: dto.html,
        text: dto.text,
        language: dto.language,
        category: dto.category,
        headerText: dto.headerText,
        bodyText: dto.bodyText,
        footerText: dto.footerText,
        buttons: dto.buttons as Prisma.InputJsonValue,
        status: dto.status,
        variables,
      },
    });
  }

  async remove(user: AuthUser, id: string) {
    const template = await this.prisma.template.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { _count: { select: { communications: true, campaigns: true } } },
    });
    if (!template) throw new NotFoundException('Template not found');

    // A template that has been sent is part of the record of what was said.
    if (template._count.communications > 0) {
      await this.prisma.template.update({ where: { id }, data: { status: 'ARCHIVED' } });
      return { archived: true, deleted: false };
    }
    if (template._count.campaigns > 0) {
      throw new BadRequestException('A campaign still uses this template');
    }

    await this.prisma.template.delete({ where: { id } });
    return { archived: false, deleted: true };
  }

  /**
   * Renders a template against sample values so the sender sees exactly what
   * will land, including which variables are still unfilled.
   */
  async preview(user: AuthUser, id: string, values: Record<string, unknown>) {
    const template = await this.get(user, id);

    if (template.channel === Channel.EMAIL) {
      const subject = render(template.subject ?? '', values, { strict: true });
      const html = render(template.html ?? '', values, { strict: true });
      const text = render(template.text ?? '', values, { strict: true });
      return {
        channel: template.channel,
        subject: subject.text,
        html: html.text,
        text: text.text,
        variables: template.variables,
        missing: [...new Set([...subject.missing, ...html.missing, ...text.missing])],
      };
    }

    // WhatsApp variables are positional, so the preview takes them in order.
    const ordered = template.variables.map((name) => String(values[name] ?? ''));
    const filled = ordered.filter(Boolean).length;
    const body = renderWhatsAppBody(template.bodyText ?? '', ordered);

    return {
      channel: template.channel,
      header: template.headerText,
      body: body.text,
      footer: template.footerText,
      buttons: template.buttons,
      variables: template.variables,
      missing:
        filled === ordered.length
          ? []
          : template.variables.filter((name) => !values[name]),
    };
  }

  /** Publishes an email template into Content Builder as an HTML asset. */
  async publishToSfmc(user: AuthUser, id: string) {
    const template = await this.get(user, id);
    if (template.channel !== Channel.EMAIL) {
      throw new BadRequestException('Only email templates go to Content Builder');
    }

    // A project template publishes into that client's Content Builder; an
    // org-wide one goes to the workspace tenant.
    const credentials = await this.credentials.forSending(
      user.organizationId,
      template.projectId,
    );

    const asset = await this.content.publish(credentials, {
      name: `Orbit — ${template.name}`,
      customerKey: `orbit-${template.id}`,
      html: template.html ?? '',
      assetId: template.externalId ?? undefined,
    });

    return this.prisma.template.update({
      where: { id },
      data: { externalId: asset.id, status: 'APPROVED' },
    });
  }

  /**
   * Pulls the approved template list from Meta and reconciles it with ours.
   *
   * Approval happens at Meta, not here, so their status is the truth: a
   * template we believe is approved but they have rejected would fail on every
   * send with an error the sender cannot act on.
   */
  async syncWhatsAppTemplates(user: AuthUser) {
    const remote = await this.whatsapp.listTemplates();
    const local = await this.prisma.template.findMany({
      where: { organizationId: user.organizationId, channel: Channel.WHATSAPP },
    });

    let updated = 0;
    let created = 0;

    for (const item of remote) {
      const match = local.find((template) => template.name === item.name);
      const status = item.status === 'APPROVED' ? 'APPROVED' : item.status === 'REJECTED' ? 'REJECTED' : 'PENDING_APPROVAL';

      if (match) {
        if (match.status !== status || match.externalId !== item.name) {
          await this.prisma.template.update({
            where: { id: match.id },
            data: { status, externalId: item.name, language: item.language, category: item.category },
          });
          updated += 1;
        }
      } else {
        await this.prisma.template.create({
          data: {
            organizationId: user.organizationId,
            channel: Channel.WHATSAPP,
            scope: TemplateScope.ORGANIZATION,
            name: item.name,
            language: item.language,
            category: item.category,
            status,
            externalId: item.name,
            description: 'Imported from the WhatsApp Business account',
          },
        });
        created += 1;
      }
    }

    return { remote: remote.length, created, updated };
  }

  /** Loads a template for sending, refusing anything not approved. */
  async requireSendable(organizationId: string, id: string, channel: Channel): Promise<Template> {
    const template = await this.prisma.template.findFirst({ where: { id, organizationId } });
    if (!template) throw new NotFoundException('Template not found');
    if (template.channel !== channel) {
      throw new BadRequestException(`That is a ${template.channel} template, not ${channel}`);
    }
    if (template.status !== 'APPROVED') {
      throw new BadRequestException(
        `"${template.name}" is ${template.status.toLowerCase().replace('_', ' ')} — only approved templates can be sent`,
      );
    }
    return template;
  }

  private validateShape(dto: CreateTemplateDto): void {
    if (dto.channel === Channel.EMAIL) {
      if (!dto.subject || !dto.html) {
        throw new BadRequestException('An email template needs a subject and an HTML body');
      }
    } else {
      if (!dto.bodyText) throw new BadRequestException('A WhatsApp template needs a body');
      if (!dto.language) throw new BadRequestException('A WhatsApp template needs a language code');
    }
    if (dto.scope === TemplateScope.PROJECT && !dto.projectId) {
      throw new BadRequestException('A project template needs a project');
    }
  }
}
