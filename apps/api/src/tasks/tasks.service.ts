import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StatusCategory, Task } from '@prisma/client';
import { rankBetween } from '../common/lib/rank';
import { PaginationQuery, skipTake, toPage } from '../common/lib/pagination';
import { AuthUser } from '../common/types/auth-user';
import { ActivityService } from '../platform/activity.service';
import { AuditService } from '../platform/audit.service';
import { NotificationsService } from '../platform/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectScopeService } from '../projects/project-scope.service';
import { BulkUpdateTasksDto } from './dto/bulk-update.dto';
import { CreateTaskDto } from './dto/create-task.dto';
import { ListTasksQuery } from './dto/list-tasks.dto';
import { MoveTaskDto } from './dto/move-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';

const CARD_INCLUDE = {
  status: { select: { id: true, name: true, category: true, color: true } },
  assignee: { select: { id: true, name: true, email: true, avatarHue: true } },
  reporter: { select: { id: true, name: true, avatarHue: true } },
  project: { select: { id: true, key: true, name: true } },
  sprint: { select: { id: true, name: true, state: true } },
  labels: { include: { label: true } },
  _count: { select: { comments: true, attachments: true, children: true, communications: true } },
} satisfies Prisma.TaskInclude;

const SORTS: Record<string, Prisma.TaskOrderByWithRelationInput[]> = {
  rank: [{ rank: 'asc' }],
  dueDate: [{ dueDate: { sort: 'asc', nulls: 'last' } }],
  priority: [{ priority: 'desc' }, { rank: 'asc' }],
  createdAt: [{ createdAt: 'desc' }],
  updatedAt: [{ updatedAt: 'desc' }],
};

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly scope: ProjectScopeService,
  ) {}

  // -------------------------------------------------------------- reading

  async list(user: AuthUser, query: ListTasksQuery) {
    const where = await this.buildWhere(user, query);
    const orderBy = SORTS[query.sort ?? 'rank'] ?? SORTS.rank;

    const [items, total] = await Promise.all([
      this.prisma.task.findMany({ where, orderBy, ...skipTake(query), include: CARD_INCLUDE }),
      this.prisma.task.count({ where }),
    ]);
    return toPage(items.map(shapeTask), total, query);
  }

  /** Accepts either the cuid or the human key (FNP-102) — both appear in URLs. */
  async get(user: AuthUser, idOrKey: string) {
    const scope = await this.scope.filter(user);

    const task = await this.prisma.task.findFirst({
      where: {
        organizationId: user.organizationId,
        ...scope,
        OR: [{ id: idOrKey }, { key: idOrKey.toUpperCase() }],
      },
      include: {
        ...CARD_INCLUDE,
        parent: { select: { id: true, key: true, title: true } },
        children: {
          orderBy: { rank: 'asc' },
          include: {
            status: { select: { id: true, name: true, category: true, color: true } },
            assignee: { select: { id: true, name: true, avatarHue: true } },
          },
        },
        attachments: {
          include: { uploadedBy: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!task) throw new NotFoundException('Task not found');
    return shapeTask(task);
  }

  /** The board: one query, grouped into the columns the project actually uses. */
  async board(user: AuthUser, projectId: string, sprintId?: string) {
    await this.scope.assertVisible(user, projectId);

    const project = await this.prisma.project.findFirst({
      where: { id: projectId, organizationId: user.organizationId },
      select: { id: true, key: true, name: true },
    });
    if (!project) throw new NotFoundException('Project not found');

    const statuses = await this.statusesFor(user.organizationId, projectId);
    const tasks = await this.prisma.task.findMany({
      where: {
        organizationId: user.organizationId,
        projectId,
        ...(sprintId ? { sprintId } : {}),
        type: { not: 'SUBTASK' },
      },
      orderBy: { rank: 'asc' },
      include: CARD_INCLUDE,
    });

    return {
      project,
      columns: statuses.map((status) => {
        const columnTasks = tasks.filter((task) => task.statusId === status.id).map(shapeTask);
        return {
          status,
          tasks: columnTasks,
          count: columnTasks.length,
          points: columnTasks.reduce((sum, task) => sum + (task.storyPoints ?? 0), 0),
        };
      }),
    };
  }

  // -------------------------------------------------------------- writing

  async create(user: AuthUser, dto: CreateTaskDto) {
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, organizationId: user.organizationId },
    });
    if (!project) throw new NotFoundException('Project not found');

    const statusId = dto.statusId ?? (await this.defaultStatusId(user.organizationId, project.id));
    await this.assertStatusBelongs(user.organizationId, project.id, statusId);
    if (dto.assigneeId) await this.assertUserInOrg(user.organizationId, dto.assigneeId);
    await this.validateCustomFields(user.organizationId, dto.customFields);

    let parent: Task | null = null;
    if (dto.parentId) {
      parent = await this.prisma.task.findFirst({
        where: { id: dto.parentId, organizationId: user.organizationId },
      });
      if (!parent) throw new BadRequestException('Parent task not found');
      if (parent.parentId) throw new BadRequestException('Subtasks cannot have subtasks');
      if (parent.projectId !== project.id) {
        throw new BadRequestException('A subtask must live in the same project as its parent');
      }
    }

    const topRank = await this.prisma.task.findFirst({
      where: { projectId: project.id, statusId },
      orderBy: { rank: 'asc' },
      select: { rank: true },
    });

    // The counter bump and the insert share a transaction: two people pressing
    // Create at the same moment must not both get FNP-104.
    const task = await this.prisma.$transaction(async (tx) => {
      const { issueCounter } = await tx.project.update({
        where: { id: project.id },
        data: { issueCounter: { increment: 1 } },
        select: { issueCounter: true },
      });

      return tx.task.create({
        data: {
          organizationId: user.organizationId,
          projectId: project.id,
          key: `${project.key}-${issueCounter}`,
          number: issueCounter,
          title: dto.title,
          description: dto.description,
          type: parent ? 'SUBTASK' : (dto.type ?? 'TASK'),
          statusId,
          priority: dto.priority ?? 'MEDIUM',
          assigneeId: dto.assigneeId,
          reporterId: user.userId,
          sprintId: dto.sprintId ?? parent?.sprintId ?? null,
          parentId: parent?.id ?? null,
          storyPoints: dto.storyPoints,
          startDate: dto.startDate ? new Date(dto.startDate) : null,
          dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
          rank: rankBetween(undefined, topRank?.rank),
          customFields: (dto.customFields ?? {}) as Prisma.InputJsonValue,
          labels: dto.labelIds?.length
            ? { create: dto.labelIds.map((labelId) => ({ labelId })) }
            : undefined,
        },
        include: CARD_INCLUDE,
      });
    });

    await this.activity.record({
      organizationId: user.organizationId,
      taskId: task.id,
      projectId: project.id,
      actorId: user.userId,
      type: 'task.created',
      summary: 'created this task',
    });

    if (task.assigneeId) {
      await this.notifications.notify(
        [
          {
            organizationId: user.organizationId,
            userId: task.assigneeId,
            type: 'task.assigned',
            title: `${task.key} assigned to you`,
            body: task.title,
            entityType: 'TASK',
            entityId: task.id,
          },
        ],
        user.userId,
      );
    }

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'task.create',
      entityType: 'TASK',
      entityId: task.id,
      newValue: { key: task.key, title: task.title },
    });

    return shapeTask(task);
  }

  async update(user: AuthUser, id: string, dto: UpdateTaskDto) {
    const existing = await this.prisma.task.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { status: true, assignee: { select: { name: true } }, labels: true },
    });
    if (!existing) throw new NotFoundException('Task not found');

    if (dto.statusId) {
      await this.assertStatusBelongs(user.organizationId, existing.projectId, dto.statusId);
    }
    if (dto.assigneeId) await this.assertUserInOrg(user.organizationId, dto.assigneeId);
    await this.validateCustomFields(user.organizationId, dto.customFields);

    const completedAt = await this.completionStamp(existing, dto.statusId);

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        title: dto.title,
        description: dto.description,
        type: dto.type,
        statusId: dto.statusId,
        priority: dto.priority,
        assigneeId: dto.assigneeId,
        sprintId: dto.sprintId,
        storyPoints: dto.storyPoints,
        startDate: dto.startDate === undefined ? undefined : new Date(dto.startDate),
        dueDate: dto.dueDate === undefined ? undefined : new Date(dto.dueDate),
        customFields:
          dto.customFields === undefined ? undefined : (dto.customFields as Prisma.InputJsonValue),
        completedAt,
        ...(dto.labelIds
          ? {
              labels: {
                deleteMany: {},
                create: dto.labelIds.map((labelId) => ({ labelId })),
              },
            }
          : {}),
      },
      include: CARD_INCLUDE,
    });

    await this.recordChanges(user, existing, updated, dto);
    return shapeTask(updated);
  }

  /**
   * A drag. Status, sprint and position all change through here so the board
   * and the backlog share one code path — and one activity entry.
   */
  async move(user: AuthUser, id: string, dto: MoveTaskDto) {
    const task = await this.prisma.task.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { status: true },
    });
    if (!task) throw new NotFoundException('Task not found');

    if (dto.statusId) {
      await this.assertStatusBelongs(user.organizationId, task.projectId, dto.statusId);
    }

    const neighbours = await this.prisma.task.findMany({
      where: {
        organizationId: user.organizationId,
        id: { in: [dto.afterId, dto.beforeId].filter((v): v is string => Boolean(v)) },
      },
      select: { id: true, rank: true },
    });
    const rankOf = (neighbourId?: string) =>
      neighbourId ? neighbours.find((n) => n.id === neighbourId)?.rank : undefined;

    const rank = rankBetween(rankOf(dto.afterId), rankOf(dto.beforeId));
    const completedAt = await this.completionStamp(task, dto.statusId);

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        rank,
        statusId: dto.statusId,
        sprintId: dto.sprintId === undefined ? undefined : dto.sprintId,
        completedAt,
      },
      include: CARD_INCLUDE,
    });

    if (dto.statusId && dto.statusId !== task.statusId) {
      await this.activity.record({
        organizationId: user.organizationId,
        taskId: task.id,
        projectId: task.projectId,
        actorId: user.userId,
        type: 'task.status',
        summary: `moved this from ${task.status.name} to ${updated.status.name}`,
        field: 'statusId',
        oldValue: task.status.name,
        newValue: updated.status.name,
      });
      await this.notifyWatchers(user, updated, `${updated.key} moved to ${updated.status.name}`);
    }

    return shapeTask(updated);
  }

  async bulkUpdate(user: AuthUser, dto: BulkUpdateTasksDto) {
    const tasks = await this.prisma.task.findMany({
      where: { id: { in: dto.taskIds }, organizationId: user.organizationId },
      select: { id: true, projectId: true, key: true },
    });
    if (tasks.length === 0) throw new NotFoundException('No matching tasks');

    if (dto.statusId) {
      for (const projectId of new Set(tasks.map((t) => t.projectId))) {
        await this.assertStatusBelongs(user.organizationId, projectId, dto.statusId);
      }
    }
    if (dto.assigneeId) await this.assertUserInOrg(user.organizationId, dto.assigneeId);

    const doneCategory = dto.statusId
      ? await this.prisma.workflowStatus.findUnique({
          where: { id: dto.statusId },
          select: { category: true },
        })
      : null;

    const ids = tasks.map((t) => t.id);
    await this.prisma.task.updateMany({
      where: { id: { in: ids } },
      data: {
        statusId: dto.statusId,
        assigneeId: dto.assigneeId,
        priority: dto.priority,
        // An empty string is the wire form of "no sprint" — a JSON null would
        // be indistinguishable from an omitted field after validation.
        sprintId: dto.sprintId === undefined ? undefined : dto.sprintId === '' ? null : dto.sprintId,
        ...(doneCategory
          ? { completedAt: doneCategory.category === StatusCategory.DONE ? new Date() : null }
          : {}),
      },
    });

    if (dto.addLabelIds?.length) {
      await this.prisma.taskLabel.createMany({
        data: ids.flatMap((taskId) => dto.addLabelIds!.map((labelId) => ({ taskId, labelId }))),
        skipDuplicates: true,
      });
    }

    await this.activity.recordMany(
      tasks.map((task) => ({
        organizationId: user.organizationId,
        taskId: task.id,
        projectId: task.projectId,
        actorId: user.userId,
        type: 'task.bulk_update',
        summary: 'updated this task in a bulk change',
      })),
    );
    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'task.bulk_update',
      entityType: 'TASK',
      entityId: ids.join(','),
      newValue: { ...dto, taskIds: undefined, count: ids.length },
    });

    return { updated: ids.length };
  }

  async remove(user: AuthUser, id: string) {
    const task = await this.prisma.task.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { _count: { select: { children: true, communications: true } } },
    });
    if (!task) throw new NotFoundException('Task not found');

    // Communications are a record of something that actually reached a
    // customer. Deleting the task would orphan them, so it is refused.
    if (task._count.communications > 0) {
      throw new BadRequestException(
        'This task has sent messages against it. Cancel it instead of deleting it.',
      );
    }

    await this.prisma.task.delete({ where: { id } });
    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'task.delete',
      entityType: 'TASK',
      entityId: id,
      oldValue: { key: task.key, title: task.title, subtasks: task._count.children },
    });
    return { deleted: true };
  }

  async timeline(user: AuthUser, idOrKey: string) {
    const scope = await this.scope.filter(user);

    const task = await this.prisma.task.findFirst({
      where: {
        organizationId: user.organizationId,
        ...scope,
        OR: [{ id: idOrKey }, { key: idOrKey.toUpperCase() }],
      },
      select: { id: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    return this.activity.forTask(user.organizationId, task.id);
  }

  // -------------------------------------------------------------- helpers

  private async buildWhere(user: AuthUser, query: ListTasksQuery): Promise<Prisma.TaskWhereInput> {
    const search = query.search?.trim();
    // Applied to every list, so a task from a restricted project cannot appear
    // in My Work, a filtered search, or an unscoped "all tasks" view.
    const scope = await this.scope.filter(user);

    return {
      organizationId: user.organizationId,
      ...scope,
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.statusId ? { statusId: query.statusId } : {}),
      ...(query.statusCategory
        ? { status: { category: query.statusCategory as StatusCategory } }
        : {}),
      ...(query.mine ? { assigneeId: user.userId } : query.assigneeId ? { assigneeId: query.assigneeId } : {}),
      ...(query.reporterId ? { reporterId: query.reporterId } : {}),
      ...(query.sprintId ? { sprintId: query.sprintId } : {}),
      ...(query.noSprint ? { sprintId: null } : {}),
      ...(query.parentId ? { parentId: query.parentId } : {}),
      ...(query.topLevelOnly ? { parentId: null } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.labelId ? { labels: { some: { labelId: query.labelId } } } : {}),
      ...(query.dueBefore || query.dueAfter
        ? {
            dueDate: {
              ...(query.dueAfter ? { gte: new Date(query.dueAfter) } : {}),
              ...(query.dueBefore ? { lte: new Date(query.dueBefore) } : {}),
            },
          }
        : {}),
      ...(query.overdue
        ? {
            dueDate: { lt: new Date() },
            status: { category: { notIn: [StatusCategory.DONE, StatusCategory.CANCELLED] } },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { key: { contains: search.toUpperCase() } },
              { title: { contains: search, mode: 'insensitive' } },
              { description: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  /** Project-specific statuses when the project defines them, org-wide otherwise. */
  async statusesFor(organizationId: string, projectId: string) {
    const scoped = await this.prisma.workflowStatus.findMany({
      where: { organizationId, projectId },
      orderBy: { position: 'asc' },
    });
    if (scoped.length > 0) return scoped;
    return this.prisma.workflowStatus.findMany({
      where: { organizationId, projectId: null },
      orderBy: { position: 'asc' },
    });
  }

  private async defaultStatusId(organizationId: string, projectId: string): Promise<string> {
    const statuses = await this.statusesFor(organizationId, projectId);
    const fallback = statuses.find((s) => s.isDefault) ?? statuses[0];
    if (!fallback) {
      throw new BadRequestException('This workspace has no statuses configured');
    }
    return fallback.id;
  }

  private async assertStatusBelongs(
    organizationId: string,
    projectId: string,
    statusId: string,
  ): Promise<void> {
    const statuses = await this.statusesFor(organizationId, projectId);
    if (!statuses.some((s) => s.id === statusId)) {
      throw new BadRequestException('That status is not available on this project');
    }
  }

  private async assertUserInOrg(organizationId: string, userId: string): Promise<void> {
    const member = await this.prisma.user.findFirst({
      where: { id: userId, organizationId, isActive: true },
      select: { id: true },
    });
    if (!member) throw new BadRequestException('That user is not in this workspace');
  }

  private async validateCustomFields(
    organizationId: string,
    values?: Record<string, unknown>,
  ): Promise<void> {
    if (!values) return;
    const defs = await this.prisma.customFieldDef.findMany({
      where: { organizationId, entity: 'TASK' },
    });
    const byKey = new Map(defs.map((d) => [d.key, d]));

    for (const [key, value] of Object.entries(values)) {
      const def = byKey.get(key);
      if (!def) throw new BadRequestException(`Unknown custom field "${key}"`);
      if (value === null || value === '') continue;

      if (def.type === 'NUMBER' && typeof value !== 'number') {
        throw new BadRequestException(`"${def.label}" must be a number`);
      }
      if (def.type === 'CHECKBOX' && typeof value !== 'boolean') {
        throw new BadRequestException(`"${def.label}" must be true or false`);
      }
      if (def.type === 'DROPDOWN' && !def.options.includes(String(value))) {
        throw new BadRequestException(
          `"${def.label}" must be one of: ${def.options.join(', ')}`,
        );
      }
      if (def.type === 'MULTI_SELECT') {
        const list = Array.isArray(value) ? value : [value];
        const invalid = list.filter((v) => !def.options.includes(String(v)));
        if (invalid.length > 0) {
          throw new BadRequestException(`"${def.label}" has invalid values: ${invalid.join(', ')}`);
        }
      }
    }

    for (const def of defs.filter((d) => d.isRequired)) {
      const value = values[def.key];
      if (value === undefined || value === null || value === '') {
        throw new BadRequestException(`"${def.label}" is required`);
      }
    }
  }

  /** Stamps completedAt when a task enters a DONE status, clears it on the way out. */
  private async completionStamp(
    task: { statusId: string; completedAt: Date | null },
    nextStatusId?: string,
  ): Promise<Date | null | undefined> {
    if (!nextStatusId || nextStatusId === task.statusId) return undefined;
    const status = await this.prisma.workflowStatus.findUnique({
      where: { id: nextStatusId },
      select: { category: true },
    });
    if (status?.category === StatusCategory.DONE) return task.completedAt ?? new Date();
    return null;
  }

  private async recordChanges(
    user: AuthUser,
    before: Prisma.TaskGetPayload<{ include: { status: true; assignee: { select: { name: true } } } }>,
    after: Prisma.TaskGetPayload<{ include: typeof CARD_INCLUDE }>,
    dto: UpdateTaskDto,
  ): Promise<void> {
    const base = {
      organizationId: user.organizationId,
      taskId: after.id,
      projectId: after.projectId,
      actorId: user.userId,
    };

    if (dto.statusId && dto.statusId !== before.statusId) {
      await this.activity.record({
        ...base,
        type: 'task.status',
        summary: `moved this from ${before.status.name} to ${after.status.name}`,
        field: 'statusId',
        oldValue: before.status.name,
        newValue: after.status.name,
      });
    }

    if (dto.assigneeId !== undefined && dto.assigneeId !== before.assigneeId) {
      await this.activity.record({
        ...base,
        type: 'task.assigned',
        summary: after.assignee
          ? `assigned this to ${after.assignee.name}`
          : 'removed the assignee',
        field: 'assigneeId',
        oldValue: before.assignee?.name ?? null,
        newValue: after.assignee?.name ?? null,
      });
      if (after.assigneeId) {
        await this.notifications.notify(
          [
            {
              organizationId: user.organizationId,
              userId: after.assigneeId,
              type: 'task.assigned',
              title: `${after.key} assigned to you`,
              body: after.title,
              entityType: 'TASK',
              entityId: after.id,
            },
          ],
          user.userId,
        );
      }
    }

    if (dto.priority && dto.priority !== before.priority) {
      await this.activity.record({
        ...base,
        type: 'task.priority',
        summary: `changed priority from ${before.priority} to ${after.priority}`,
        field: 'priority',
        oldValue: before.priority,
        newValue: after.priority,
      });
    }

    if (dto.dueDate !== undefined && dto.dueDate !== before.dueDate?.toISOString()) {
      await this.activity.record({
        ...base,
        type: 'task.due_date',
        summary: after.dueDate
          ? `set the due date to ${after.dueDate.toISOString().slice(0, 10)}`
          : 'cleared the due date',
        field: 'dueDate',
        oldValue: before.dueDate?.toISOString() ?? null,
        newValue: after.dueDate?.toISOString() ?? null,
      });
    }

    if (dto.title && dto.title !== before.title) {
      await this.activity.record({
        ...base,
        type: 'task.renamed',
        summary: 'renamed this task',
        field: 'title',
        oldValue: before.title,
        newValue: after.title,
      });
    }

    if (dto.sprintId !== undefined && dto.sprintId !== before.sprintId) {
      await this.activity.record({
        ...base,
        type: 'task.sprint',
        summary: after.sprint ? `moved this into ${after.sprint.name}` : 'moved this to the backlog',
        field: 'sprintId',
      });
    }
  }

  private async notifyWatchers(user: AuthUser, task: Task, title: string): Promise<void> {
    const watchers = [task.assigneeId, task.reporterId].filter((id): id is string => Boolean(id));
    await this.notifications.notify(
      [...new Set(watchers)].map((userId) => ({
        organizationId: user.organizationId,
        userId,
        type: 'task.status',
        title,
        body: task.title,
        entityType: 'TASK',
        entityId: task.id,
      })),
      user.userId,
    );
  }
}

/** Flattens the label join table — the client should never see TaskLabel rows. */
function shapeTask<T extends { labels?: { label: unknown }[] }>(task: T) {
  return { ...task, labels: task.labels?.map((entry) => entry.label) ?? [] };
}
