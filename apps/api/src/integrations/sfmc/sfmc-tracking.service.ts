import { Injectable, Logger } from '@nestjs/common';
import { CommunicationStatus } from '@prisma/client';
import { SfmcClient } from './sfmc.client';
import { SfmcCredentials } from './sfmc-credentials';

export interface TrackingEvent {
  messageKey: string;
  type: CommunicationStatus;
  occurredAt: Date;
  detail?: Record<string, unknown>;
}

/**
 * Reads delivery and engagement events back out of Marketing Cloud.
 *
 * Webhooks are the primary path — they arrive within seconds and cost nothing.
 * This poller is the safety net for the events a webhook misses (or that a
 * tenant has not subscribed to), and it exists because "the email said sent
 * three days ago and nothing since" is the single most common support question
 * about any sending product.
 */
@Injectable()
export class SfmcTrackingService {
  private readonly logger = new Logger(SfmcTrackingService.name);

  constructor(private readonly client: SfmcClient) {}

  /** SFMC's event vocabulary mapped onto ours. Unknown events are dropped. */
  static mapEventType(eventType: string): CommunicationStatus | null {
    const map: Record<string, CommunicationStatus> = {
      TransactionalSendEvents: CommunicationStatus.SENT,
      sent: CommunicationStatus.SENT,
      TransactionalSendDeliveryEvents: CommunicationStatus.DELIVERED,
      delivered: CommunicationStatus.DELIVERED,
      TransactionalSendOpenEvents: CommunicationStatus.OPENED,
      open: CommunicationStatus.OPENED,
      opened: CommunicationStatus.OPENED,
      TransactionalSendClickEvents: CommunicationStatus.CLICKED,
      click: CommunicationStatus.CLICKED,
      clicked: CommunicationStatus.CLICKED,
      TransactionalSendBounceEvents: CommunicationStatus.BOUNCED,
      bounce: CommunicationStatus.BOUNCED,
      bounced: CommunicationStatus.BOUNCED,
      notsent: CommunicationStatus.FAILED,
      failed: CommunicationStatus.FAILED,
    };
    return map[eventType] ?? map[eventType.toLowerCase()] ?? null;
  }

  async pollSince(
    credentials: SfmcCredentials,
    since: Date,
    pageSize = 200,
  ): Promise<TrackingEvent[]> {
    if (credentials.mock) return [];

    const response = await this.client.request<{
      items?: { messageKey: string; eventType: string; eventDate: string; [key: string]: unknown }[];
    }>({
      credentials,
      method: 'GET',
      operation: 'tracking.poll',
      path: '/messaging/v1/email/messages/events',
      query: { since: since.toISOString(), $pageSize: pageSize },
    });

    const events: TrackingEvent[] = [];
    for (const item of response.items ?? []) {
      const type = SfmcTrackingService.mapEventType(item.eventType);
      if (!type) continue;
      events.push({
        messageKey: item.messageKey,
        type,
        occurredAt: new Date(item.eventDate),
        detail: item,
      });
    }
    return events;
  }
}
