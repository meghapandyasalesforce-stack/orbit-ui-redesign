import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Channel, CommunicationStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../common/types/auth-user';
import { WhatsAppProvider } from '../integrations/whatsapp/whatsapp.provider';
import { ActivityService } from '../platform/activity.service';
import { AuditService } from '../platform/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CommunicationRepository } from './communication.repository';

const WINDOW_MS = 24 * 60 * 60 * 1000;

export interface ServiceWindow {
  open: boolean;
  /** When the window shuts, or shut. Null when the customer has never written. */
  expiresAt: Date | null;
  minutesRemaining: number;
  lastInboundAt: Date | null;
}

/**
 * The WhatsApp inbox.
 *
 * WhatsApp is not email: a business may only send free text within 24 hours of
 * the customer's last message. Outside that window every message must be an
 * approved template. That rule is the whole shape of this service — the window
 * is computed for each conversation, shown in the UI, and enforced on reply.
 * Discovering it at Meta's API instead would mean a rejected send and an error
 * the agent cannot act on.
 */
@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: CommunicationRepository,
    private readonly whatsapp: WhatsAppProvider,
    private readonly activity: ActivityService,
    private readonly audit: AuditService,
  ) {}

  /** One row per contact, newest activity first, with unread and window state. */
  async list(user: AuthUser, options: { unansweredOnly?: boolean } = {}) {
    const messages = await this.prisma.communication.findMany({
      where: {
        organizationId: user.organizationId,
        channel: Channel.WHATSAPP,
        contactId: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      include: {
        contact: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            whatsappNumber: true,
            company: true,
            whatsappConsent: true,
          },
        },
        task: { select: { id: true, key: true, title: true } },
      },
    });

    const byContact = new Map<string, typeof messages>();
    for (const message of messages) {
      const list = byContact.get(message.contactId!) ?? [];
      list.push(message);
      byContact.set(message.contactId!, list);
    }

    const conversations = [...byContact.entries()].map(([contactId, thread]) => {
      const latest = thread[0];
      const lastInbound = thread.find((message) => message.direction === 'INBOUND');
      const lastOutbound = thread.find((message) => message.direction === 'OUTBOUND');

      return {
        contactId,
        contact: latest.contact,
        task: latest.task,
        lastMessage: {
          id: latest.id,
          direction: latest.direction,
          bodyPreview: latest.bodyPreview,
          status: latest.status,
          at: latest.sentAt ?? latest.createdAt,
        },
        window: this.windowFor(lastInbound?.sentAt ?? lastInbound?.createdAt ?? null),
        messageCount: thread.length,
        // "Needs a reply" is the only unread state worth having here: the
        // customer wrote last and nobody has answered.
        awaitingReply:
          Boolean(lastInbound) &&
          (!lastOutbound ||
            (lastInbound!.sentAt ?? lastInbound!.createdAt) >
              (lastOutbound.sentAt ?? lastOutbound.createdAt)),
      };
    });

    const sorted = conversations.sort(
      (a, b) => new Date(b.lastMessage.at).getTime() - new Date(a.lastMessage.at).getTime(),
    );

    return options.unansweredOnly ? sorted.filter((row) => row.awaitingReply) : sorted;
  }

  async thread(user: AuthUser, contactId: string) {
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId: user.organizationId },
    });
    if (!contact) throw new NotFoundException('Contact not found');

    const messages = await this.prisma.communication.findMany({
      where: {
        organizationId: user.organizationId,
        channel: Channel.WHATSAPP,
        contactId,
      },
      orderBy: { createdAt: 'asc' },
      include: {
        sentBy: { select: { id: true, name: true, avatarHue: true } },
        template: { select: { id: true, name: true } },
        task: { select: { id: true, key: true, title: true } },
        events: { orderBy: { occurredAt: 'asc' } },
      },
    });

    const lastInbound = [...messages]
      .reverse()
      .find((message) => message.direction === 'INBOUND');

    return {
      contact,
      messages,
      window: this.windowFor(lastInbound?.sentAt ?? lastInbound?.createdAt ?? null),
    };
  }

  /**
   * A free-text reply. Only valid while the service window is open, which is
   * checked here rather than left to Meta.
   */
  async reply(user: AuthUser, contactId: string, text: string, taskId?: string) {
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId: user.organizationId },
    });
    if (!contact) throw new NotFoundException('Contact not found');

    const to = contact.whatsappNumber ?? contact.mobile;
    if (!to) throw new BadRequestException('This contact has no WhatsApp number');

    const lastInbound = await this.prisma.communication.findFirst({
      where: {
        organizationId: user.organizationId,
        channel: Channel.WHATSAPP,
        contactId,
        direction: 'INBOUND',
      },
      orderBy: { createdAt: 'desc' },
    });

    const window = this.windowFor(lastInbound?.sentAt ?? lastInbound?.createdAt ?? null);
    if (!window.open) {
      throw new BadRequestException(
        window.lastInboundAt
          ? `The 24-hour service window closed at ${window.expiresAt?.toUTCString()}. Send an approved template instead.`
          : `${contact.firstName} has not messaged you, so there is no service window. Send an approved template instead.`,
      );
    }

    // The thread this reply belongs to, so the answer lands on the same task as
    // the question.
    const previous = await this.prisma.communication.findFirst({
      where: { organizationId: user.organizationId, channel: Channel.WHATSAPP, contactId },
      orderBy: { createdAt: 'desc' },
      select: { taskId: true, projectId: true },
    });

    const communication = await this.repository.create({
      organizationId: user.organizationId,
      channel: Channel.WHATSAPP,
      direction: 'OUTBOUND',
      status: CommunicationStatus.QUEUED,
      contactId,
      taskId: taskId ?? previous?.taskId ?? null,
      projectId: previous?.projectId ?? null,
      sentById: user.userId,
      toAddress: to,
      body: text,
      bodyPreview: text.slice(0, 160),
      // No dedupe key: two identical replies in a conversation ("yes", "yes")
      // are a normal thing for a person to send, unlike two identical campaign
      // emails.
    });

    const result = await this.whatsapp.sendText({
      messageKey: communication.id,
      to,
      text,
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

    if (communication.taskId) {
      await this.activity.record({
        organizationId: user.organizationId,
        taskId: communication.taskId,
        projectId: communication.projectId,
        actorId: user.userId,
        type: result.accepted ? 'comms.sent' : 'comms.failed',
        summary: result.accepted
          ? `replied to ${contact.firstName} on WhatsApp`
          : `tried to reply to ${contact.firstName} on WhatsApp and it failed`,
        metadata: { communicationId: communication.id },
      });
    }

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: result.accepted ? 'comms.reply' : 'comms.reply_failed',
      entityType: 'COMMUNICATION',
      entityId: communication.id,
      newValue: { channel: 'WHATSAPP', contactId },
    });

    return {
      communication: updated ?? communication,
      accepted: result.accepted,
      mock: result.mock,
      error: result.errorMessage,
    };
  }

  private windowFor(lastInboundAt: Date | null): ServiceWindow {
    if (!lastInboundAt) {
      return { open: false, expiresAt: null, minutesRemaining: 0, lastInboundAt: null };
    }
    const expiresAt = new Date(lastInboundAt.getTime() + WINDOW_MS);
    const remaining = expiresAt.getTime() - Date.now();

    return {
      open: remaining > 0,
      expiresAt,
      minutesRemaining: Math.max(0, Math.floor(remaining / 60_000)),
      lastInboundAt,
    };
  }
}
