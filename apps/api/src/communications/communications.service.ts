import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  Channel,
  Communication,
  CommunicationStatus,
  Contact,
  Prisma,
  Task,
  Template,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import { PaginationQuery, skipTake, toPage } from '../common/lib/pagination';
import { AuthUser } from '../common/types/auth-user';
import { SfmcCredentialResolver } from '../integrations/sfmc/sfmc-credentials';
import { SfmcEmailService } from '../integrations/sfmc/sfmc-email.service';
import { WhatsAppProvider } from '../integrations/whatsapp/whatsapp.provider';
import { ActivityService } from '../platform/activity.service';
import { AuditService } from '../platform/audit.service';
import { NotificationsService } from '../platform/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectScopeService } from '../projects/project-scope.service';
import { preview, render, renderWhatsAppBody } from '../templates/template-render';
import { TemplatesService } from '../templates/templates.service';
import { CommunicationRepository } from './communication.repository';
import { ListCommunicationsQuery } from './dto/list-communications.dto';
import { SendEmailDto } from './dto/send-email.dto';
import { SendWhatsAppDto } from './dto/send-whatsapp.dto';

const LIST_INCLUDE = {
  contact: { select: { id: true, firstName: true, lastName: true, email: true, whatsappNumber: true } },
  task: { select: { id: true, key: true, title: true } },
  project: { select: { id: true, key: true } },
  campaign: { select: { id: true, code: true, name: true } },
  template: { select: { id: true, name: true } },
  sentBy: { select: { id: true, name: true, avatarHue: true } },
} satisfies Prisma.CommunicationInclude;

export interface SendOutcome {
  communication: Communication;
  accepted: boolean;
  mock: boolean;
  error?: string;
}

@Injectable()
export class CommunicationsService {
  private readonly logger = new Logger(CommunicationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: CommunicationRepository,
    private readonly templates: TemplatesService,
    private readonly email: SfmcEmailService,
    private readonly whatsapp: WhatsAppProvider,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly scope: ProjectScopeService,
    private readonly credentials: SfmcCredentialResolver,
  ) {}

  // -------------------------------------------------------------- reading

  async list(user: AuthUser, query: ListCommunicationsQuery) {
    // Messages with no project — a one-off to a shared contact — stay visible;
    // messages belonging to another client's project do not.
    const scope = await this.scope.filterNullable(user);

    const where: Prisma.CommunicationWhereInput = {
      organizationId: user.organizationId,
      ...scope,
      ...(query.channel ? { channel: query.channel } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.taskId ? { taskId: query.taskId } : {}),
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.contactId ? { contactId: query.contactId } : {}),
      ...(query.campaignId ? { campaignId: query.campaignId } : {}),
      ...(query.sentById ? { sentById: query.sentById } : {}),
      ...(query.failedOnly
        ? { status: { in: [CommunicationStatus.FAILED, CommunicationStatus.BOUNCED] } }
        : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
      ...(query.search
        ? {
            OR: [
              { subject: { contains: query.search, mode: 'insensitive' } },
              { bodyPreview: { contains: query.search, mode: 'insensitive' } },
              { toAddress: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.communication.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(query),
        include: LIST_INCLUDE,
      }),
      this.prisma.communication.count({ where }),
    ]);
    return toPage(items, total, query);
  }

  async get(user: AuthUser, id: string) {
    const scope = await this.scope.filterNullable(user);

    const communication = await this.prisma.communication.findFirst({
      where: { id, organizationId: user.organizationId, ...scope },
      include: { ...LIST_INCLUDE, events: { orderBy: { occurredAt: 'asc' } } },
    });
    if (!communication) throw new NotFoundException('Message not found');
    return communication;
  }

  // -------------------------------------------------------------- sending

  async sendEmail(user: AuthUser, dto: SendEmailDto): Promise<SendOutcome> {
    const context = await this.resolveContext(user, dto.contactId, dto.taskId);
    const to = dto.to ?? context.contact?.email;
    if (!to) throw new BadRequestException('No recipient address');

    // Consent is checked before anything is written. A message that should not
    // have been sent is not fixed by recording that we sent it.
    if (context.contact && !context.contact.emailConsent && !dto.overrideConsent) {
      throw new BadRequestException(
        `${context.contact.firstName} has not consented to email. Update their consent, or send with an explicit override if this is a transactional message they asked for.`,
      );
    }

    let subject: string;
    let html: string;
    let template: Template | null = null;

    if (dto.templateId) {
      template = await this.templates.requireSendable(user.organizationId, dto.templateId, Channel.EMAIL);
      const values = { ...this.variableValues(context, user), ...(dto.variables ?? {}) };
      subject = this.renderStrict(template.subject ?? '', values, 'subject');
      html = this.renderStrict(template.html ?? '', values, 'body');
    } else {
      if (!dto.subject || !dto.html) {
        throw new BadRequestException('Send a template, or a subject and body of your own');
      }
      const values = { ...this.variableValues(context, user), ...(dto.variables ?? {}) };
      subject = this.renderStrict(dto.subject, values, 'subject');
      html = this.renderStrict(dto.html, values, 'body');
    }

    const dedupeKey = await this.resolveDedupeKey(
      this.dedupeKey(user.organizationId, Channel.EMAIL, to, subject),
      dto.allowDuplicate,
    );

    const communication = await this.repository.create({
      organizationId: user.organizationId,
      channel: Channel.EMAIL,
      status: dto.scheduledAt ? CommunicationStatus.SCHEDULED : CommunicationStatus.QUEUED,
      taskId: context.task?.id ?? null,
      projectId: context.task?.projectId ?? dto.projectId ?? null,
      campaignId: dto.campaignId ?? null,
      contactId: context.contact?.id ?? null,
      templateId: template?.id ?? null,
      sentById: user.userId,
      toAddress: to,
      ccAddresses: dto.cc ?? [],
      bccAddresses: dto.bcc ?? [],
      subject,
      body: html,
      bodyPreview: preview(html),
      variables: (dto.variables ?? {}) as Prisma.InputJsonValue,
      dedupeKey,
      scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
    });

    // A scheduled message is a promise, not a send: the scheduler picks it up.
    if (dto.scheduledAt) {
      if (context.task) {
        await this.activity.record({
          organizationId: user.organizationId,
          taskId: context.task.id,
          projectId: context.task.projectId,
          actorId: user.userId,
          type: 'comms.scheduled',
          summary: `scheduled an email to ${to} for ${new Date(dto.scheduledAt).toUTCString()}`,
          metadata: { communicationId: communication.id },
        });
      }
      return { communication, accepted: true, mock: false };
    }

    // Leaves from the client's own Marketing Cloud when they have one, so the
    // message appears in their tracking. A project stored in Sales Cloud sends
    // through the workspace tenant, because Sales Cloud cannot send.
    const credentials = await this.credentials.forSending(
      user.organizationId,
      communication.projectId,
    );

    const result = await this.email.send(credentials, {
      messageKey: communication.id,
      to,
      cc: dto.cc,
      bcc: dto.bcc,
      subject,
      html,
      subscriberKey: context.contact?.sfmcContactKey ?? undefined,
      attributes: this.flatten(dto.variables ?? {}),
    });

    const updated = await this.repository.applyStatus(
      communication.id,
      result.accepted ? CommunicationStatus.SENT : CommunicationStatus.FAILED,
      {
        providerMessageId: result.providerMessageId,
        errorCode: result.errorCode,
        errorMessage: result.errorMessage,
        payload: result.raw as Prisma.InputJsonValue,
      },
    );

    await this.afterSend(user, updated ?? communication, context.task, result.accepted, result.errorMessage);
    return {
      communication: updated ?? communication,
      accepted: result.accepted,
      mock: result.mock,
      error: result.errorMessage,
    };
  }

  async sendWhatsApp(user: AuthUser, dto: SendWhatsAppDto): Promise<SendOutcome> {
    const context = await this.resolveContext(user, dto.contactId, dto.taskId);
    const to = dto.to ?? context.contact?.whatsappNumber ?? context.contact?.mobile;
    if (!to) throw new BadRequestException('No WhatsApp number for this recipient');

    if (context.contact && !context.contact.whatsappConsent && !dto.overrideConsent) {
      throw new BadRequestException(
        `${context.contact.firstName} has not opted in to WhatsApp. Meta requires opt-in before a business messages someone.`,
      );
    }

    const template = await this.templates.requireSendable(
      user.organizationId,
      dto.templateId,
      Channel.WHATSAPP,
    );

    // Positional variables, in template order, with anything the caller did not
    // supply filled from the task and contact.
    const defaults = this.variableValues(context, user);
    const values = template.variables.map((name, index) => {
      const supplied = dto.variables?.[index] ?? dto.variables?.[name as never];
      return String(supplied ?? defaults[name] ?? '');
    });

    const rendered = renderWhatsAppBody(template.bodyText ?? '', values);
    const missing = values.filter((value) => value === '').length;
    if (missing > 0) {
      throw new BadRequestException(
        `${missing} template variable${missing === 1 ? ' has' : 's have'} no value — WhatsApp will reject the message`,
      );
    }

    const dedupeKey = await this.resolveDedupeKey(
      this.dedupeKey(user.organizationId, Channel.WHATSAPP, to, rendered.text),
      dto.allowDuplicate,
    );

    const communication = await this.repository.create({
      organizationId: user.organizationId,
      channel: Channel.WHATSAPP,
      status: CommunicationStatus.QUEUED,
      taskId: context.task?.id ?? null,
      projectId: context.task?.projectId ?? dto.projectId ?? null,
      campaignId: dto.campaignId ?? null,
      contactId: context.contact?.id ?? null,
      templateId: template.id,
      sentById: user.userId,
      toAddress: to,
      body: rendered.text,
      bodyPreview: preview(rendered.text),
      variables: values as unknown as Prisma.InputJsonValue,
      dedupeKey,
    });

    const result = await this.whatsapp.sendTemplate({
      messageKey: communication.id,
      to,
      templateName: template.externalId ?? template.name,
      language: template.language ?? 'en',
      bodyVariables: values,
    });

    const updated = await this.repository.applyStatus(
      communication.id,
      result.accepted ? CommunicationStatus.SENT : CommunicationStatus.FAILED,
      {
        providerMessageId: result.providerMessageId,
        errorCode: result.errorCode,
        errorMessage: result.errorMessage,
        payload: result.raw as Prisma.InputJsonValue,
      },
    );

    await this.afterSend(user, updated ?? communication, context.task, result.accepted, result.errorMessage);
    return {
      communication: updated ?? communication,
      accepted: result.accepted,
      mock: result.mock,
      error: result.errorMessage,
    };
  }

  /** A test send goes to the sender's own address and is never linked to a task. */
  async sendTest(user: AuthUser, dto: SendEmailDto): Promise<SendOutcome> {
    return this.sendEmail(user, {
      ...dto,
      to: user.email,
      contactId: undefined,
      campaignId: undefined,
      allowDuplicate: true,
      overrideConsent: true,
      subject: dto.subject ? `[Test] ${dto.subject}` : undefined,
    });
  }

  async cancelScheduled(user: AuthUser, id: string) {
    const communication = await this.prisma.communication.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!communication) throw new NotFoundException('Message not found');
    if (communication.status !== CommunicationStatus.SCHEDULED) {
      throw new BadRequestException('Only a scheduled message can be cancelled');
    }
    return this.repository.applyStatus(id, CommunicationStatus.CANCELLED);
  }

  /** Sends the scheduled messages that are now due. Driven by the scheduler. */
  async dispatchDue(now = new Date()): Promise<{ sent: number; failed: number }> {
    // Claimed, not just selected: with more than one API instance, reading the
    // due rows and then sending them races, and the customer gets the message
    // twice. See CommunicationRepository.claimDue.
    const due = await this.repository.claimDue(now);

    let sent = 0;
    let failed = 0;

    for (const communication of due) {
      try {
        const credentials = await this.credentials.forSending(
          communication.organizationId,
          communication.projectId,
        );

        const result =
          communication.channel === Channel.EMAIL
            ? await this.email.send(credentials, {
                messageKey: communication.id,
                to: communication.toAddress,
                subject: communication.subject ?? '',
                html: communication.body ?? '',
              })
            : await this.whatsapp.sendText({
                messageKey: communication.id,
                to: communication.toAddress,
                text: communication.body ?? '',
              });

        await this.repository.applyStatus(
          communication.id,
          result.accepted ? CommunicationStatus.SENT : CommunicationStatus.FAILED,
          {
            providerMessageId: result.providerMessageId,
            errorCode: result.errorCode,
            errorMessage: result.errorMessage,
          },
        );
        result.accepted ? (sent += 1) : (failed += 1);
      } catch (error) {
        failed += 1;
        await this.repository.applyStatus(communication.id, CommunicationStatus.FAILED, {
          errorCode: 'DISPATCH_ERROR',
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      }
    }

    if (due.length > 0) this.logger.log(`Dispatched ${sent} scheduled message(s), ${failed} failed`);
    return { sent, failed };
  }

  // -------------------------------------------------------------- helpers

  /**
   * The values a template can use.
   *
   * These names are the product's contract with whoever writes a template, so
   * they are stable and documented in the composer rather than inferred.
   */
  private variableValues(
    context: { contact: Contact | null; task: (Task & { assignee?: { name: string } | null }) | null },
    user: AuthUser,
  ): Record<string, string> {
    const { contact, task } = context;
    return {
      FirstName: contact?.firstName ?? '',
      LastName: contact?.lastName ?? '',
      FullName: [contact?.firstName, contact?.lastName].filter(Boolean).join(' '),
      Email: contact?.email ?? '',
      Company: contact?.company ?? '',
      City: contact?.city ?? '',
      TaskId: task?.key ?? '',
      TaskTitle: task?.title ?? '',
      Assignee: task?.assignee?.name ?? user.name,
      Sender: user.name,
      SenderEmail: user.email,
      // Positional aliases so a WhatsApp template's {{1}} can be filled from
      // the same context without the sender mapping it by hand.
      '1': contact?.firstName ?? '',
      '2': task?.key ?? '',
      '3': task?.title ?? '',
    };
  }

  private async resolveContext(user: AuthUser, contactId?: string, taskId?: string) {
    const contact = contactId
      ? await this.prisma.contact.findFirst({
          where: { id: contactId, organizationId: user.organizationId },
        })
      : null;
    if (contactId && !contact) throw new NotFoundException('Contact not found');

    const task = taskId
      ? await this.prisma.task.findFirst({
          where: { id: taskId, organizationId: user.organizationId },
          include: { assignee: { select: { name: true } } },
        })
      : null;
    if (taskId && !task) throw new NotFoundException('Task not found');

    return { contact, task };
  }

  private renderStrict(template: string, values: Record<string, unknown>, part: string): string {
    const { text, missing } = render(template, values);
    if (missing.length > 0) {
      throw new BadRequestException(
        `The ${part} still has unfilled variables: ${missing.join(', ')}`,
      );
    }
    return text;
  }

  /**
   * One send per recipient, per subject, per day.
   *
   * The realistic failure is a double-click or a retried request, not a
   * deliberate repeat — and the cost of the false positive (an explicit
   * override) is far lower than mailing a customer the same apology twice.
   */
  private dedupeKey(organizationId: string, channel: Channel, to: string, body: string): string {
    const day = new Date().toISOString().slice(0, 10);
    return createHash('sha256')
      .update([organizationId, channel, to.toLowerCase(), body, day].join('|'))
      .digest('hex');
  }

  /**
   * Refuses an accidental repeat, and returns the key to store.
   *
   * A deliberate resend stores **no** key. The column is unique, so writing the
   * same key again is a constraint violation — `allowDuplicate` used to skip
   * the check and then fail with a 409 from Prisma, which meant the flag never
   * worked at all and the error blamed the database rather than the request.
   *
   * Dropping the key on the deliberate copy rather than the original is what
   * keeps the guard intact: the first message still holds the key, so a *third*
   * accidental send is still refused.
   */
  private async resolveDedupeKey(dedupeKey: string, allow?: boolean): Promise<string | null> {
    const existing = await this.prisma.communication.findUnique({
      where: { dedupeKey },
      select: { id: true },
    });
    if (!existing) return dedupeKey;
    if (allow) return null;

    throw new BadRequestException(
      'This exact message already went to this recipient today. Send it again only if you mean to.',
    );
  }

  private async afterSend(
    user: AuthUser,
    communication: Communication,
    task: Task | null,
    accepted: boolean,
    error?: string,
  ): Promise<void> {
    const channel = communication.channel === Channel.EMAIL ? 'an email' : 'a WhatsApp message';

    if (task) {
      await this.activity.record({
        organizationId: user.organizationId,
        taskId: task.id,
        projectId: task.projectId,
        actorId: user.userId,
        type: accepted ? 'comms.sent' : 'comms.failed',
        summary: accepted
          ? `sent ${channel} to ${communication.toAddress}`
          : `tried to send ${channel} to ${communication.toAddress} and it failed`,
        metadata: { communicationId: communication.id, error },
      });
    }

    if (!accepted) {
      await this.notifications.notify(
        [
          {
            organizationId: user.organizationId,
            userId: user.userId,
            type: 'comms.failed',
            title: `${communication.channel === Channel.EMAIL ? 'Email' : 'WhatsApp'} to ${communication.toAddress} failed`,
            body: error ?? 'The provider rejected this message',
            entityType: 'COMMUNICATION',
            entityId: communication.id,
          },
        ],
        // Deliberately not filtered by actor: the person who pressed send is
        // exactly who needs to know it did not go.
        undefined,
      );
    }

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: accepted ? 'comms.send' : 'comms.send_failed',
      entityType: 'COMMUNICATION',
      entityId: communication.id,
      newValue: {
        channel: communication.channel,
        to: communication.toAddress,
        taskId: communication.taskId,
        campaignId: communication.campaignId,
      },
    });
  }

  private flatten(values: Record<string, unknown>): Record<string, string | number | boolean | null> {
    const result: Record<string, string | number | boolean | null> = {};
    for (const [key, value] of Object.entries(values)) {
      result[key] =
        value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
          ? (value as string | number | boolean | null)
          : JSON.stringify(value);
    }
    return result;
  }
}
