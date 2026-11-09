import { Injectable, Logger } from '@nestjs/common';
import { CommunicationStatus, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { CommunicationRepository } from '../communications/communication.repository';
import { SfmcTrackingService } from '../integrations/sfmc/sfmc-tracking.service';
import { WhatsAppProvider } from '../integrations/whatsapp/whatsapp.provider';
import { ActivityService } from '../platform/activity.service';
import { NotificationsService } from '../platform/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

interface Processed {
  received: number;
  applied: number;
  duplicates: number;
  unmatched: number;
}

/**
 * Delivery callbacks from Marketing Cloud and Meta.
 *
 * Three rules hold this together:
 *
 *   Authenticate first. An unauthenticated endpoint that writes delivery status
 *   lets anyone mark a customer's message as read.
 *
 *   Record every event before acting on it. A replayed callback is dropped by a
 *   unique index rather than by application logic, so an at-least-once provider
 *   cannot double-count an open.
 *
 *   Never fail loudly at the provider. A 500 makes them retry the same event
 *   forever; anything we cannot match is stored, answered with 200, and left
 *   for a human to look at.
 */
@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly communications: CommunicationRepository,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationsService,
  ) {}

  async handleSfmc(payload: unknown, signatureValid: boolean): Promise<Processed> {
    const events = Array.isArray(payload) ? payload : [payload];
    const result: Processed = { received: events.length, applied: 0, duplicates: 0, unmatched: 0 };

    for (const raw of events) {
      const event = raw as {
        eventCategoryType?: string;
        messageKey?: string;
        timestampUTC?: string;
        info?: Record<string, unknown>;
      };

      const externalId =
        (event.info?.eventId as string) ??
        this.syntheticId('sfmc', event.messageKey, event.eventCategoryType, event.timestampUTC);

      const stored = await this.store('SFMC', externalId, raw, signatureValid);
      if (!stored) {
        result.duplicates += 1;
        continue;
      }

      const status = SfmcTrackingService.mapEventType(event.eventCategoryType ?? '');
      const messageKey = event.messageKey ?? (event.info?.messageKey as string | undefined);

      if (!status || !messageKey) {
        result.unmatched += 1;
        await this.finish(stored.id, 'IGNORED', 'Event type or message key not recognised');
        continue;
      }

      // The messageKey is our own communication id — that is the whole point of
      // choosing it at send time rather than accepting one from the provider.
      const communication = await this.prisma.communication.findUnique({ where: { id: messageKey } });
      if (!communication) {
        result.unmatched += 1;
        await this.finish(stored.id, 'UNMATCHED', `No message with id ${messageKey}`);
        continue;
      }

      await this.apply(communication.id, status, event.timestampUTC, raw);
      await this.finish(stored.id, 'APPLIED');
      result.applied += 1;
    }

    return result;
  }

  async handleWhatsApp(payload: unknown, signatureValid: boolean): Promise<Processed> {
    const body = payload as {
      entry?: {
        changes?: {
          value?: {
            statuses?: {
              id: string;
              status: string;
              timestamp: string;
              recipient_id?: string;
              errors?: { code: number; title: string; message?: string }[];
            }[];
            messages?: { id: string; from: string; text?: { body: string }; timestamp: string }[];
          };
        }[];
      }[];
    };

    const result: Processed = { received: 0, applied: 0, duplicates: 0, unmatched: 0 };

    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const status of change.value?.statuses ?? []) {
          result.received += 1;

          const externalId = this.syntheticId('meta', status.id, status.status, status.timestamp);
          const stored = await this.store('META_WHATSAPP', externalId, status, signatureValid);
          if (!stored) {
            result.duplicates += 1;
            continue;
          }

          const mapped = WhatsAppProvider.mapStatus(status.status);
          const communication = await this.communications.findByProviderMessageId(status.id);

          if (!mapped || !communication) {
            result.unmatched += 1;
            await this.finish(stored.id, 'UNMATCHED', `No message with provider id ${status.id}`);
            continue;
          }

          const error = status.errors?.[0];
          await this.apply(
            communication.id,
            mapped,
            new Date(Number(status.timestamp) * 1000).toISOString(),
            status,
            error ? { code: `META_${error.code}`, message: error.message ?? error.title } : undefined,
          );
          await this.finish(stored.id, 'APPLIED');
          result.applied += 1;
        }

        // Inbound replies. Recorded so a customer's answer appears on the same
        // task as the message that prompted it.
        for (const message of change.value?.messages ?? []) {
          result.received += 1;
          const stored = await this.store('META_WHATSAPP', `inbound-${message.id}`, message, signatureValid);
          if (!stored) {
            result.duplicates += 1;
            continue;
          }
          const recorded = await this.recordInbound(message);
          await this.finish(stored.id, recorded ? 'APPLIED' : 'UNMATCHED');
          recorded ? (result.applied += 1) : (result.unmatched += 1);
        }
      }
    }

    return result;
  }

  /** Stores the event, returning null when this id has already been seen. */
  private async store(
    provider: string,
    externalId: string,
    payload: unknown,
    signatureValid: boolean,
  ): Promise<{ id: string } | null> {
    try {
      return await this.prisma.webhookEvent.create({
        data: {
          provider,
          externalId,
          signatureValid,
          payload: payload as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
      throw error;
    }
  }

  private async finish(id: string, status: string, error?: string): Promise<void> {
    await this.prisma.webhookEvent.update({
      where: { id },
      data: { status, error, processedAt: new Date() },
    });
  }

  private async apply(
    communicationId: string,
    status: CommunicationStatus,
    occurredAt: string | undefined,
    payload: unknown,
    error?: { code: string; message: string },
  ): Promise<void> {
    const communication = await this.communications.applyStatus(communicationId, status, {
      occurredAt: occurredAt ? new Date(occurredAt) : undefined,
      errorCode: error?.code,
      errorMessage: error?.message,
      payload: payload as Prisma.InputJsonValue,
    });
    if (!communication) return;

    if (communication.taskId) {
      await this.activity.record({
        organizationId: communication.organizationId,
        taskId: communication.taskId,
        projectId: communication.projectId,
        type: `comms.${status.toLowerCase()}`,
        summary: `${communication.channel === 'EMAIL' ? 'Email' : 'WhatsApp message'} to ${
          communication.toAddress
        } was ${status.toLowerCase()}`,
        metadata: { communicationId: communication.id },
      });
    }

    // Only failure is worth interrupting someone for. Nobody wants a
    // notification every time an email is opened.
    if ((status === 'BOUNCED' || status === 'FAILED') && communication.sentById) {
      await this.notifications.notify([
        {
          organizationId: communication.organizationId,
          userId: communication.sentById,
          type: 'comms.failed',
          title: `Message to ${communication.toAddress} ${status.toLowerCase()}`,
          body: error?.message ?? 'The provider reported a delivery failure',
          entityType: 'COMMUNICATION',
          entityId: communication.id,
        },
      ]);
    }
  }

  /** Matches an inbound reply to the contact, and to their last outbound message. */
  private async recordInbound(message: {
    id: string;
    from: string;
    text?: { body: string };
    timestamp: string;
  }): Promise<boolean> {
    const digits = message.from.replace(/\D/g, '').slice(-10);
    const contact = await this.prisma.contact.findFirst({
      where: { whatsappNumber: { contains: digits } },
    });
    if (!contact) return false;

    const previous = await this.prisma.communication.findFirst({
      where: { contactId: contact.id, channel: 'WHATSAPP', direction: 'OUTBOUND' },
      orderBy: { createdAt: 'desc' },
      select: { taskId: true, projectId: true },
    });

    await this.prisma.communication.create({
      data: {
        organizationId: contact.organizationId,
        channel: 'WHATSAPP',
        direction: 'INBOUND',
        status: CommunicationStatus.DELIVERED,
        contactId: contact.id,
        taskId: previous?.taskId ?? null,
        projectId: previous?.projectId ?? null,
        toAddress: message.from,
        body: message.text?.body ?? '',
        bodyPreview: (message.text?.body ?? '').slice(0, 160),
        providerMessageId: message.id,
        sentAt: new Date(Number(message.timestamp) * 1000),
        deliveredAt: new Date(Number(message.timestamp) * 1000),
      },
    });

    if (previous?.taskId) {
      await this.activity.record({
        organizationId: contact.organizationId,
        taskId: previous.taskId,
        projectId: previous.projectId,
        type: 'comms.replied',
        summary: `${contact.firstName} replied on WhatsApp`,
      });
    }
    return true;
  }

  private syntheticId(...parts: (string | undefined)[]): string {
    return createHash('sha256').update(parts.filter(Boolean).join('|')).digest('hex').slice(0, 40);
  }
}
