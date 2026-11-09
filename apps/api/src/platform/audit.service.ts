import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PaginationQuery, skipTake, toPage } from '../common/lib/pagination';

/** Console actors are prefixed so the audit service can tell them apart. */
export const OPERATOR_ACTOR_PREFIX = 'operator:';

export interface AuditInput {
  organizationId: string;
  /** A workspace user id, or `operator:<id>` for a console action. */
  actorId?: string | null;
  actorLabel?: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValue?: Prisma.InputJsonValue;
  newValue?: Prisma.InputJsonValue;
  ip?: string;
  userAgent?: string;
}

/**
 * Who changed what, when, from where.
 *
 * Distinct from ActivityService on purpose: activity is a product feature the
 * team reads on a task, audit is a compliance record an admin reads about the
 * whole tenant — including logins, permission changes and integration edits
 * that have no task to hang from.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditInput): Promise<void> {
    try {
      // An operator is not a row in users, so the foreign key would reject the
      // write. Their identity moves to actorLabel instead of being lost.
      const isOperator = input.actorId?.startsWith(OPERATOR_ACTOR_PREFIX) ?? false;

      await this.prisma.auditLog.create({
        data: {
          ...input,
          actorId: isOperator ? null : input.actorId,
          actorLabel:
            input.actorLabel ??
            (isOperator ? input.actorId!.slice(OPERATOR_ACTOR_PREFIX.length) : undefined),
        },
      });
    } catch (error) {
      this.logger.warn(`Could not write audit entry "${input.action}": ${String(error)}`);
    }
  }

  async list(
    organizationId: string,
    filters: { entityType?: string; entityId?: string; actorId?: string; action?: string },
    pagination: PaginationQuery,
  ) {
    const where: Prisma.AuditLogWhereInput = {
      organizationId,
      ...(filters.entityType ? { entityType: filters.entityType } : {}),
      ...(filters.entityId ? { entityId: filters.entityId } : {}),
      ...(filters.actorId ? { actorId: filters.actorId } : {}),
      ...(filters.action ? { action: { contains: filters.action, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(pagination),
        include: { actor: { select: { id: true, name: true, email: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return toPage(items, total, pagination);
  }
}
