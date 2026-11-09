import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface NotificationInput {
  organizationId: string;
  userId: string;
  type: string;
  title: string;
  body?: string;
  entityType?: string;
  entityId?: string;
}

/**
 * In-app notifications. The service takes a list of recipients and drops the
 * actor from it — telling someone they assigned a task to themselves is noise,
 * and noise is how a notification centre stops being read.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async notify(inputs: NotificationInput[], actorId?: string): Promise<void> {
    const recipients = inputs.filter((n) => n.userId && n.userId !== actorId);
    if (recipients.length === 0) return;
    try {
      await this.prisma.notification.createMany({ data: recipients });
    } catch (error) {
      this.logger.warn(`Could not write notifications: ${String(error)}`);
    }
  }

  async list(organizationId: string, userId: string, unreadOnly: boolean, limit = 50) {
    return this.prisma.notification.findMany({
      where: { organizationId, userId, ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async unreadCount(organizationId: string, userId: string): Promise<number> {
    return this.prisma.notification.count({ where: { organizationId, userId, readAt: null } });
  }

  async markRead(organizationId: string, userId: string, ids?: string[]) {
    const { count } = await this.prisma.notification.updateMany({
      where: {
        organizationId,
        userId,
        readAt: null,
        ...(ids && ids.length > 0 ? { id: { in: ids } } : {}),
      },
      data: { readAt: new Date() },
    });
    return { updated: count };
  }
}
