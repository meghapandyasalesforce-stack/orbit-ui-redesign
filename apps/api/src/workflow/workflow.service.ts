import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { StatusCategory } from '@prisma/client';
import { AuthUser } from '../common/types/auth-user';
import { AuditService } from '../platform/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCustomFieldDto } from './dto/custom-field.dto';
import { CreateLabelDto } from './dto/label.dto';
import { CreateStatusDto, UpdateStatusDto } from './dto/status.dto';

/**
 * The configurable parts of the workflow: statuses, labels and custom fields.
 *
 * Statuses are the delicate one. A status with issues on it cannot simply be
 * deleted, and the last DONE column cannot be removed at all — a board with no
 * way to finish work is not a board.
 */
@Injectable()
export class WorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------- statuses

  async listStatuses(user: AuthUser, projectId?: string) {
    if (projectId) {
      const scoped = await this.prisma.workflowStatus.findMany({
        where: { organizationId: user.organizationId, projectId },
        orderBy: { position: 'asc' },
      });
      if (scoped.length > 0) return scoped;
    }
    return this.prisma.workflowStatus.findMany({
      where: { organizationId: user.organizationId, projectId: null },
      orderBy: { position: 'asc' },
    });
  }

  async createStatus(user: AuthUser, dto: CreateStatusDto) {
    const siblings = await this.prisma.workflowStatus.count({
      where: { organizationId: user.organizationId, projectId: dto.projectId ?? null },
    });

    const status = await this.prisma.workflowStatus.create({
      data: {
        organizationId: user.organizationId,
        projectId: dto.projectId ?? null,
        name: dto.name.toUpperCase(),
        category: dto.category,
        color: dto.color ?? '#79847f',
        position: dto.position ?? siblings,
      },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'workflow.status.create',
      entityType: 'WORKFLOW_STATUS',
      entityId: status.id,
      newValue: { name: status.name, category: status.category },
    });
    return status;
  }

  async updateStatus(user: AuthUser, id: string, dto: UpdateStatusDto) {
    const status = await this.requireStatus(user, id);

    if (dto.isDefault) {
      await this.prisma.workflowStatus.updateMany({
        where: { organizationId: user.organizationId, projectId: status.projectId },
        data: { isDefault: false },
      });
    }

    return this.prisma.workflowStatus.update({
      where: { id },
      data: {
        name: dto.name?.toUpperCase(),
        category: dto.category,
        color: dto.color,
        position: dto.position,
        isDefault: dto.isDefault,
      },
    });
  }

  async deleteStatus(user: AuthUser, id: string, moveToStatusId?: string) {
    const status = await this.requireStatus(user, id);

    const inUse = await this.prisma.task.count({ where: { statusId: id } });
    if (inUse > 0) {
      if (!moveToStatusId) {
        throw new BadRequestException(
          `${inUse} task(s) are in ${status.name}. Choose a status to move them to first.`,
        );
      }
      await this.requireStatus(user, moveToStatusId);
      await this.prisma.task.updateMany({
        where: { statusId: id },
        data: { statusId: moveToStatusId },
      });
    }

    const remainingDone = await this.prisma.workflowStatus.count({
      where: {
        organizationId: user.organizationId,
        projectId: status.projectId,
        category: StatusCategory.DONE,
        id: { not: id },
      },
    });
    if (status.category === StatusCategory.DONE && remainingDone === 0) {
      throw new BadRequestException('A board needs at least one Done status');
    }

    await this.prisma.workflowStatus.delete({ where: { id } });
    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'workflow.status.delete',
      entityType: 'WORKFLOW_STATUS',
      entityId: id,
      oldValue: { name: status.name, movedTasks: inUse },
    });
    return { deleted: true, movedTasks: inUse };
  }

  async reorderStatuses(user: AuthUser, orderedIds: string[]) {
    const statuses = await this.prisma.workflowStatus.findMany({
      where: { organizationId: user.organizationId, id: { in: orderedIds } },
      select: { id: true },
    });
    if (statuses.length !== orderedIds.length) {
      throw new BadRequestException('One or more statuses do not belong to this workspace');
    }
    await this.prisma.$transaction(
      orderedIds.map((id, position) =>
        this.prisma.workflowStatus.update({ where: { id }, data: { position } }),
      ),
    );
    return { reordered: orderedIds.length };
  }

  // --------------------------------------------------------------- labels

  async listLabels(user: AuthUser) {
    return this.prisma.label.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: 'asc' },
      include: { _count: { select: { tasks: true } } },
    });
  }

  async createLabel(user: AuthUser, dto: CreateLabelDto) {
    return this.prisma.label.create({
      data: {
        organizationId: user.organizationId,
        name: dto.name.toLowerCase(),
        color: dto.color ?? '#2e5a86',
      },
    });
  }

  async deleteLabel(user: AuthUser, id: string) {
    const label = await this.prisma.label.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!label) throw new NotFoundException('Label not found');
    await this.prisma.label.delete({ where: { id } });
    return { deleted: true };
  }

  // -------------------------------------------------------- custom fields

  async listCustomFields(user: AuthUser, entity = 'TASK') {
    return this.prisma.customFieldDef.findMany({
      where: { organizationId: user.organizationId, entity },
      orderBy: { position: 'asc' },
    });
  }

  async createCustomField(user: AuthUser, dto: CreateCustomFieldDto) {
    if ((dto.type === 'DROPDOWN' || dto.type === 'MULTI_SELECT') && !dto.options?.length) {
      throw new BadRequestException('A dropdown needs at least one option');
    }
    const count = await this.prisma.customFieldDef.count({
      where: { organizationId: user.organizationId, entity: dto.entity ?? 'TASK' },
    });

    return this.prisma.customFieldDef.create({
      data: {
        organizationId: user.organizationId,
        entity: dto.entity ?? 'TASK',
        key: dto.key,
        label: dto.label,
        type: dto.type,
        options: dto.options ?? [],
        isRequired: dto.isRequired ?? false,
        position: dto.position ?? count,
      },
    });
  }

  /**
   * The values live in a JSON column on the task, so removing the definition
   * leaves them behind. That is deliberate: the definition is how the field is
   * rendered, and losing the rendering should not destroy the data.
   */
  async deleteCustomField(user: AuthUser, id: string) {
    const field = await this.prisma.customFieldDef.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!field) throw new NotFoundException('Custom field not found');
    await this.prisma.customFieldDef.delete({ where: { id } });
    return { deleted: true, note: 'Existing values are retained on tasks but no longer shown' };
  }

  private async requireStatus(user: AuthUser, id: string) {
    const status = await this.prisma.workflowStatus.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!status) throw new NotFoundException('Status not found');
    return status;
  }
}
