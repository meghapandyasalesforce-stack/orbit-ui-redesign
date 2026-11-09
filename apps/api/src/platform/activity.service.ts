import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface ActivityInput {
  organizationId: string;
  taskId?: string | null;
  projectId?: string | null;
  actorId?: string | null;
  type: string;
  summary: string;
  field?: string;
  oldValue?: string | null;
  newValue?: string | null;
  metadata?: Prisma.InputJsonValue;
}

/**
 * The task timeline.
 *
 * Recording history must never be the reason a user's edit fails, so a write
 * here is logged and swallowed rather than thrown. The edit already succeeded;
 * losing one timeline row is the lesser harm.
 */
@Injectable()
export class ActivityService {
  private readonly logger = new Logger(ActivityService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(input: ActivityInput): Promise<void> {
    try {
      await this.prisma.activityEvent.create({
        data: {
          organizationId: input.organizationId,
          taskId: input.taskId ?? null,
          projectId: input.projectId ?? null,
          actorId: input.actorId ?? null,
          type: input.type,
          summary: input.summary,
          field: input.field,
          oldValue: input.oldValue ?? null,
          newValue: input.newValue ?? null,
          metadata: input.metadata,
        },
      });
    } catch (error) {
      this.logger.warn(`Could not record activity "${input.type}": ${String(error)}`);
    }
  }

  async recordMany(inputs: ActivityInput[]): Promise<void> {
    for (const input of inputs) await this.record(input);
  }

  async forTask(organizationId: string, taskId: string) {
    return this.prisma.activityEvent.findMany({
      where: { organizationId, taskId },
      orderBy: { createdAt: 'asc' },
      include: { actor: { select: { id: true, name: true, avatarHue: true } } },
    });
  }
}
