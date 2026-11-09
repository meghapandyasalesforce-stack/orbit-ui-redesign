import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DependencyType, Prisma, StatusCategory } from '@prisma/client';
import { rankBetween } from '../common/lib/rank';
import { AuthUser } from '../common/types/auth-user';
import { ActivityService } from '../platform/activity.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectScopeService } from '../projects/project-scope.service';
import { AddDependencyDto, CreatePlanItemDto, UpdatePlanItemDto } from './dto/plan.dto';

const DAY = 86_400_000;

/**
 * The Flight Plan: the project's schedule.
 *
 * A plan row *is* a task. There is no separate plan-item table, and that is the
 * central decision here: two tables holding the same work would need syncing,
 * and every planning tool that has tried it ends up with a Gantt chart that
 * disagrees with the board. So a task scheduled on the plan is the same record
 * the board moves, and a row added on the plan is a real ticket the moment it
 * is saved — which is exactly the two-way behaviour the plan is for.
 *
 * What the plan adds on top of a task is scheduling: a duration in working
 * days, a baseline to measure slippage against, and dependencies between rows.
 */
@Injectable()
export class PlanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly scope: ProjectScopeService,
  ) {}

  async forProject(user: AuthUser, projectId: string, options: { includeDone?: boolean } = {}) {
    await this.scope.assertVisible(user, projectId);

    const project = await this.prisma.project.findFirst({
      where: { id: projectId, organizationId: user.organizationId },
      select: { id: true, key: true, name: true, startDate: true, endDate: true },
    });
    if (!project) throw new NotFoundException('Project not found');

    const tasks = await this.prisma.task.findMany({
      where: {
        organizationId: user.organizationId,
        projectId,
        ...(options.includeDone
          ? {}
          : { status: { category: { not: StatusCategory.CANCELLED } } }),
      },
      orderBy: [{ startDate: { sort: 'asc', nulls: 'last' } }, { rank: 'asc' }],
      include: {
        status: { select: { id: true, name: true, category: true, color: true } },
        assignee: { select: { id: true, name: true, avatarHue: true } },
        parent: { select: { id: true, key: true } },
        dependsOn: {
          include: { predecessor: { select: { id: true, key: true, title: true, dueDate: true } } },
        },
        labels: { include: { label: true } },
      },
    });

    const rows = tasks.map((task) => {
      const start = task.startDate;
      const end = task.dueDate;
      const done = task.status.category === StatusCategory.DONE;

      return {
        id: task.id,
        key: task.key,
        title: task.title,
        type: task.type,
        priority: task.priority,
        status: task.status,
        assignee: task.assignee,
        parentKey: task.parent?.key ?? null,
        labels: task.labels.map((entry) => entry.label),
        storyPoints: task.storyPoints,

        startDate: start,
        dueDate: end,
        // "Expected date" on the plan: the baseline if one was set, otherwise
        // today's target. Showing both is what makes slippage legible.
        baselineDueDate: task.baselineDueDate,
        durationDays: task.durationDays ?? this.workingDays(start, end),
        completedAt: task.completedAt,

        slipDays:
          task.baselineDueDate && end
            ? Math.round((end.getTime() - task.baselineDueDate.getTime()) / DAY)
            : 0,
        // Late means the target has passed and the work is not finished. A task
        // with no due date cannot be late, only unscheduled.
        isLate: Boolean(end && !done && end.getTime() < Date.now()),
        isUnscheduled: !start || !end,

        dependsOn: task.dependsOn.map((edge) => ({
          id: edge.id,
          type: edge.type,
          lagDays: edge.lagDays,
          predecessor: edge.predecessor,
          // A dependency is breached when this row is due to start before its
          // predecessor finishes — the plan says one thing and the dates say
          // another.
          breached: Boolean(
            edge.type === DependencyType.FINISH_TO_START &&
              start &&
              edge.predecessor.dueDate &&
              start.getTime() < edge.predecessor.dueDate.getTime() + edge.lagDays * DAY,
          ),
        })),
      };
    });

    const scheduled = rows.filter((row) => row.startDate && row.dueDate);
    const starts = scheduled.map((row) => row.startDate!.getTime());
    const ends = scheduled.map((row) => row.dueDate!.getTime());

    return {
      project,
      // The window the chart draws. Falls back to the project's own dates, then
      // to a month around today, so an empty plan still renders a usable grid.
      window: {
        start: new Date(Math.min(...starts, project.startDate?.getTime() ?? Infinity, Date.now())),
        end: new Date(
          Math.max(...ends, project.endDate?.getTime() ?? -Infinity, Date.now() + 14 * DAY),
        ),
      },
      summary: {
        total: rows.length,
        scheduled: scheduled.length,
        unscheduled: rows.filter((row) => row.isUnscheduled).length,
        late: rows.filter((row) => row.isLate).length,
        slipped: rows.filter((row) => row.slipDays > 0).length,
        breachedDependencies: rows.filter((row) => row.dependsOn.some((edge) => edge.breached))
          .length,
      },
      rows,
    };
  }

  /**
   * Adds a row to the plan, which means creating a task. It appears on the
   * board in the same instant, because it is the same record.
   */
  async createItem(user: AuthUser, dto: CreatePlanItemDto) {
    await this.scope.assertVisible(user, dto.projectId);

    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, organizationId: user.organizationId },
    });
    if (!project) throw new NotFoundException('Project not found');

    const { startDate, dueDate, durationDays } = this.resolveDates(dto);

    const status = await this.defaultStatus(user.organizationId, project.id);
    const topRank = await this.prisma.task.findFirst({
      where: { projectId: project.id },
      orderBy: { rank: 'desc' },
      select: { rank: true },
    });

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
          type: dto.type ?? 'TASK',
          statusId: status.id,
          priority: dto.priority ?? 'MEDIUM',
          assigneeId: dto.assigneeId,
          reporterId: user.userId,
          parentId: dto.parentId,
          startDate,
          dueDate,
          durationDays,
          // The first committed end date becomes the baseline, so the very
          // first slip is measurable rather than invisible.
          baselineDueDate: dueDate,
          rank: rankBetween(topRank?.rank, undefined),
        },
        include: { status: true },
      });
    });

    if (dto.dependsOnIds?.length) {
      for (const predecessorId of dto.dependsOnIds) {
        await this.addDependency(user, { predecessorId, successorId: task.id });
      }
    }

    await this.activity.record({
      organizationId: user.organizationId,
      taskId: task.id,
      projectId: project.id,
      actorId: user.userId,
      type: 'task.created',
      summary: 'added this from the flight plan',
    });

    return task;
  }

  async updateItem(user: AuthUser, id: string, dto: UpdatePlanItemDto) {
    const task = await this.prisma.task.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { dependsOn: { include: { predecessor: { select: { key: true, dueDate: true } } } } },
    });
    if (!task) throw new NotFoundException('Task not found');

    const { startDate, dueDate, durationDays } = this.resolveDates({
      startDate: dto.startDate ?? task.startDate?.toISOString(),
      dueDate: dto.dueDate ?? task.dueDate?.toISOString(),
      durationDays: dto.durationDays ?? task.durationDays ?? undefined,
    });

    // Moving a row earlier than a predecessor finishes is refused rather than
    // silently accepted: a plan that contradicts its own dependencies is worse
    // than one that will not let you draw it.
    if (startDate && !dto.ignoreDependencies) {
      for (const edge of task.dependsOn) {
        if (edge.type !== DependencyType.FINISH_TO_START) continue;
        const earliest = edge.predecessor.dueDate;
        if (earliest && startDate.getTime() < earliest.getTime() + edge.lagDays * DAY) {
          throw new BadRequestException(
            `This cannot start before ${edge.predecessor.key} finishes on ${earliest
              .toISOString()
              .slice(0, 10)}. Move that first, or send ignoreDependencies to override.`,
          );
        }
      }
    }

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        title: dto.title,
        assigneeId: dto.assigneeId,
        priority: dto.priority,
        startDate,
        dueDate,
        durationDays,
        // Set the baseline the first time an end date is committed, and only
        // then; overwriting it on every edit would erase the slippage it exists
        // to reveal.
        baselineDueDate: task.baselineDueDate ?? dueDate,
      },
      include: { status: true },
    });

    if (dto.dueDate && task.dueDate && dto.dueDate !== task.dueDate.toISOString()) {
      const slip = Math.round(
        (new Date(dto.dueDate).getTime() - task.dueDate.getTime()) / DAY,
      );
      await this.activity.record({
        organizationId: user.organizationId,
        taskId: id,
        projectId: task.projectId,
        actorId: user.userId,
        type: 'task.rescheduled',
        summary:
          slip > 0
            ? `pushed the end date out by ${slip} day${slip === 1 ? '' : 's'}`
            : `pulled the end date in by ${Math.abs(slip)} day${Math.abs(slip) === 1 ? '' : 's'}`,
        field: 'dueDate',
        oldValue: task.dueDate.toISOString(),
        newValue: dto.dueDate,
      });
    }

    // Optionally push everything downstream by the same amount, which is what
    // a project manager means by "the whole thing moved a week".
    const cascaded = dto.cascade ? await this.cascade(user, id) : 0;

    return { task: updated, cascadedTasks: cascaded };
  }

  async addDependency(user: AuthUser, dto: AddDependencyDto) {
    if (dto.predecessorId === dto.successorId) {
      throw new BadRequestException('A task cannot depend on itself');
    }

    const tasks = await this.prisma.task.findMany({
      where: {
        id: { in: [dto.predecessorId, dto.successorId] },
        organizationId: user.organizationId,
      },
      select: { id: true, key: true, projectId: true },
    });
    if (tasks.length !== 2) throw new BadRequestException('Both tasks must exist in this workspace');

    if (await this.wouldCycle(dto.successorId, dto.predecessorId)) {
      throw new BadRequestException(
        'That would create a circular dependency — the two tasks would each be waiting on the other',
      );
    }

    return this.prisma.taskDependency.create({
      data: {
        organizationId: user.organizationId,
        predecessorId: dto.predecessorId,
        successorId: dto.successorId,
        type: dto.type ?? DependencyType.FINISH_TO_START,
        lagDays: dto.lagDays ?? 0,
      },
      include: {
        predecessor: { select: { id: true, key: true, title: true } },
        successor: { select: { id: true, key: true, title: true } },
      },
    });
  }

  async removeDependency(user: AuthUser, id: string) {
    const edge = await this.prisma.taskDependency.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!edge) throw new NotFoundException('Dependency not found');
    await this.prisma.taskDependency.delete({ where: { id } });
    return { deleted: true };
  }

  /**
   * Pushes successors so none of them starts before its predecessor finishes.
   *
   * Breadth-first from the moved task. Bounded by the number of tasks in the
   * project, and the cycle check at write time means it terminates.
   */
  private async cascade(user: AuthUser, fromTaskId: string): Promise<number> {
    const queue = [fromTaskId];
    const seen = new Set<string>();
    let moved = 0;

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (seen.has(current)) continue;
      seen.add(current);

      const edges = await this.prisma.taskDependency.findMany({
        where: { organizationId: user.organizationId, predecessorId: current },
        include: {
          predecessor: { select: { dueDate: true } },
          successor: { select: { id: true, startDate: true, dueDate: true, durationDays: true } },
        },
      });

      for (const edge of edges) {
        const finish = edge.predecessor.dueDate;
        const successor = edge.successor;
        if (!finish || !successor.startDate) continue;

        const earliestStart = new Date(finish.getTime() + Math.max(0, edge.lagDays) * DAY + DAY);
        if (successor.startDate.getTime() >= earliestStart.getTime()) continue;

        const shift = earliestStart.getTime() - successor.startDate.getTime();
        await this.prisma.task.update({
          where: { id: successor.id },
          data: {
            startDate: earliestStart,
            dueDate: successor.dueDate ? new Date(successor.dueDate.getTime() + shift) : null,
          },
        });
        moved += 1;
        queue.push(successor.id);
      }
    }

    return moved;
  }

  /** True when adding predecessor → successor would close a loop. */
  private async wouldCycle(startId: string, targetId: string): Promise<boolean> {
    const queue = [startId];
    const seen = new Set<string>();

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current === targetId) return true;
      if (seen.has(current)) continue;
      seen.add(current);

      const next = await this.prisma.taskDependency.findMany({
        where: { predecessorId: current },
        select: { successorId: true },
      });
      queue.push(...next.map((edge) => edge.successorId));
    }
    return false;
  }

  /**
   * Two of start, end and duration are enough; the third is derived. That is
   * how people actually plan — "it starts Monday and takes five days" is more
   * common than knowing both ends.
   */
  private resolveDates(input: { startDate?: string; dueDate?: string; durationDays?: number }) {
    const start = input.startDate ? new Date(input.startDate) : null;
    const due = input.dueDate ? new Date(input.dueDate) : null;
    const days = input.durationDays;

    if (start && due) {
      if (due < start) throw new BadRequestException('The end date is before the start date');
      return { startDate: start, dueDate: due, durationDays: days ?? this.workingDays(start, due) };
    }
    if (start && days) {
      return { startDate: start, dueDate: this.addWorkingDays(start, days - 1), durationDays: days };
    }
    if (due && days) {
      return { startDate: this.addWorkingDays(due, -(days - 1)), dueDate: due, durationDays: days };
    }
    return { startDate: start, dueDate: due, durationDays: days ?? null };
  }

  /** Inclusive working days between two dates, skipping weekends. */
  private workingDays(start: Date | null, end: Date | null): number | null {
    if (!start || !end) return null;
    let days = 0;
    const cursor = new Date(start);
    while (cursor <= end) {
      const weekday = cursor.getUTCDay();
      if (weekday !== 0 && weekday !== 6) days += 1;
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return Math.max(1, days);
  }

  private addWorkingDays(from: Date, days: number): Date {
    const cursor = new Date(from);
    const step = days >= 0 ? 1 : -1;
    let remaining = Math.abs(days);

    while (remaining > 0) {
      cursor.setUTCDate(cursor.getUTCDate() + step);
      const weekday = cursor.getUTCDay();
      if (weekday !== 0 && weekday !== 6) remaining -= 1;
    }
    return cursor;
  }

  private async defaultStatus(organizationId: string, projectId: string) {
    const scoped = await this.prisma.workflowStatus.findMany({
      where: { organizationId, projectId },
      orderBy: { position: 'asc' },
    });
    const statuses =
      scoped.length > 0
        ? scoped
        : await this.prisma.workflowStatus.findMany({
            where: { organizationId, projectId: null },
            orderBy: { position: 'asc' },
          });

    const fallback = statuses.find((status) => status.isDefault) ?? statuses[0];
    if (!fallback) throw new BadRequestException('This workspace has no statuses configured');
    return fallback;
  }
}
