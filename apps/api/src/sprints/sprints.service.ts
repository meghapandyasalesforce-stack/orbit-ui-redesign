import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { SprintState, StatusCategory } from '@prisma/client';
import { AuthUser } from '../common/types/auth-user';
import { ActivityService } from '../platform/activity.service';
import { NotificationsService } from '../platform/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSprintDto } from './dto/create-sprint.dto';
import { UpdateSprintDto } from './dto/update-sprint.dto';

@Injectable()
export class SprintsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(user: AuthUser, projectId?: string, state?: SprintState) {
    const sprints = await this.prisma.sprint.findMany({
      where: {
        organizationId: user.organizationId,
        ...(projectId ? { projectId } : {}),
        ...(state ? { state } : {}),
      },
      orderBy: [{ state: 'asc' }, { startDate: 'asc' }],
      include: { project: { select: { id: true, key: true, name: true } } },
    });
    return Promise.all(sprints.map(async (sprint) => ({ ...sprint, ...(await this.progress(sprint.id)) })));
  }

  async get(user: AuthUser, id: string) {
    const sprint = await this.prisma.sprint.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { project: { select: { id: true, key: true, name: true } } },
    });
    if (!sprint) throw new NotFoundException('Sprint not found');
    return { ...sprint, ...(await this.progress(sprint.id)) };
  }

  async create(user: AuthUser, dto: CreateSprintDto) {
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, organizationId: user.organizationId },
      select: { id: true },
    });
    if (!project) throw new NotFoundException('Project not found');
    this.assertDates(dto.startDate, dto.endDate);

    return this.prisma.sprint.create({
      data: {
        organizationId: user.organizationId,
        projectId: project.id,
        name: dto.name,
        goal: dto.goal,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        endDate: dto.endDate ? new Date(dto.endDate) : null,
      },
    });
  }

  async update(user: AuthUser, id: string, dto: UpdateSprintDto) {
    const sprint = await this.requireSprint(user, id);
    this.assertDates(dto.startDate ?? sprint.startDate?.toISOString(), dto.endDate ?? sprint.endDate?.toISOString());

    return this.prisma.sprint.update({
      where: { id },
      data: {
        name: dto.name,
        goal: dto.goal,
        startDate: dto.startDate === undefined ? undefined : new Date(dto.startDate),
        endDate: dto.endDate === undefined ? undefined : new Date(dto.endDate),
      },
    });
  }

  /**
   * Starting a sprint freezes the commitment. Everything after this is measured
   * against that number, which is the only way a burndown says anything true
   * about scope added mid-sprint.
   */
  async start(user: AuthUser, id: string) {
    const sprint = await this.requireSprint(user, id);
    if (sprint.state !== SprintState.PLANNED) {
      throw new BadRequestException('Only a planned sprint can be started');
    }

    const active = await this.prisma.sprint.findFirst({
      where: {
        organizationId: user.organizationId,
        projectId: sprint.projectId,
        state: SprintState.ACTIVE,
      },
      select: { name: true },
    });
    if (active) {
      throw new BadRequestException(`${active.name} is still active — complete it first`);
    }

    const { _sum } = await this.prisma.task.aggregate({
      where: { sprintId: id },
      _sum: { storyPoints: true },
    });

    const started = await this.prisma.sprint.update({
      where: { id },
      data: {
        state: SprintState.ACTIVE,
        startedAt: new Date(),
        startDate: sprint.startDate ?? new Date(),
        committedPoints: _sum.storyPoints ?? 0,
      },
    });

    await this.activity.record({
      organizationId: user.organizationId,
      projectId: sprint.projectId,
      actorId: user.userId,
      type: 'sprint.started',
      summary: `started ${sprint.name}`,
    });
    await this.notifyAssignees(user, id, `${sprint.name} has started`);

    return started;
  }

  /**
   * Completing a sprint moves unfinished work somewhere explicit — the next
   * sprint or the backlog. Leaving it attached to a closed sprint is how work
   * quietly disappears.
   */
  async complete(user: AuthUser, id: string, moveToSprintId?: string) {
    const sprint = await this.requireSprint(user, id);
    if (sprint.state !== SprintState.ACTIVE) {
      throw new BadRequestException('Only an active sprint can be completed');
    }

    if (moveToSprintId) {
      const target = await this.prisma.sprint.findFirst({
        where: {
          id: moveToSprintId,
          organizationId: user.organizationId,
          projectId: sprint.projectId,
        },
        select: { id: true },
      });
      if (!target) throw new BadRequestException('Target sprint not found in this project');
    }

    const unfinished = await this.prisma.task.findMany({
      where: {
        sprintId: id,
        status: { category: { notIn: [StatusCategory.DONE, StatusCategory.CANCELLED] } },
      },
      select: { id: true },
    });

    await this.prisma.task.updateMany({
      where: { id: { in: unfinished.map((t) => t.id) } },
      data: { sprintId: moveToSprintId ?? null },
    });

    const completed = await this.prisma.sprint.update({
      where: { id },
      data: { state: SprintState.COMPLETED, completedAt: new Date() },
    });

    await this.activity.record({
      organizationId: user.organizationId,
      projectId: sprint.projectId,
      actorId: user.userId,
      type: 'sprint.completed',
      summary: `completed ${sprint.name}, moving ${unfinished.length} unfinished issue(s) ${
        moveToSprintId ? 'to the next sprint' : 'to the backlog'
      }`,
    });

    return { sprint: completed, movedTasks: unfinished.length };
  }

  async remove(user: AuthUser, id: string) {
    const sprint = await this.requireSprint(user, id);
    if (sprint.state === SprintState.ACTIVE) {
      throw new BadRequestException('Complete the sprint before deleting it');
    }
    await this.prisma.task.updateMany({ where: { sprintId: id }, data: { sprintId: null } });
    await this.prisma.sprint.delete({ where: { id } });
    return { deleted: true };
  }

  /**
   * Burndown. The ideal line is a straight drop from the commitment to zero
   * across the sprint's days; the actual line only extends to today, because
   * drawing it into the future implies knowledge nobody has.
   */
  async burndown(user: AuthUser, id: string) {
    const sprint = await this.requireSprint(user, id);
    const tasks = await this.prisma.task.findMany({
      where: { sprintId: id },
      select: { storyPoints: true, completedAt: true },
    });

    const total = tasks.reduce((sum, t) => sum + (t.storyPoints ?? 0), 0);
    const committed = sprint.committedPoints ?? total;
    const start = sprint.startedAt ?? sprint.startDate ?? sprint.createdAt;
    const end = sprint.endDate ?? new Date(start.getTime() + 14 * 86_400_000);

    const dayMs = 86_400_000;
    const days = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / dayMs));
    const today = Date.now();

    const points = [];
    for (let i = 0; i <= days; i += 1) {
      const at = new Date(start.getTime() + i * dayMs);
      const burned = tasks
        .filter((t) => t.completedAt && t.completedAt <= at)
        .reduce((sum, t) => sum + (t.storyPoints ?? 0), 0);
      points.push({
        date: at.toISOString().slice(0, 10),
        ideal: Math.round((committed * (1 - i / days)) * 10) / 10,
        remaining: at.getTime() <= today ? committed - burned : null,
      });
    }

    return { sprint: { id: sprint.id, name: sprint.name, state: sprint.state }, committed, scope: total, points };
  }

  private async progress(sprintId: string) {
    const tasks = await this.prisma.task.findMany({
      where: { sprintId },
      select: { storyPoints: true, status: { select: { category: true } } },
    });
    const points = (filter: (c: StatusCategory) => boolean) =>
      tasks
        .filter((t) => filter(t.status.category))
        .reduce((sum, t) => sum + (t.storyPoints ?? 0), 0);

    return {
      taskCount: tasks.length,
      totalPoints: points(() => true),
      completedPoints: points((c) => c === StatusCategory.DONE),
      remainingPoints: points((c) => c !== StatusCategory.DONE && c !== StatusCategory.CANCELLED),
    };
  }

  private async notifyAssignees(user: AuthUser, sprintId: string, title: string): Promise<void> {
    const assignees = await this.prisma.task.findMany({
      where: { sprintId, assigneeId: { not: null } },
      select: { assigneeId: true },
      distinct: ['assigneeId'],
    });
    await this.notifications.notify(
      assignees.map((a) => ({
        organizationId: user.organizationId,
        userId: a.assigneeId!,
        type: 'sprint.started',
        title,
        entityType: 'SPRINT',
        entityId: sprintId,
      })),
      user.userId,
    );
  }

  private async requireSprint(user: AuthUser, id: string) {
    const sprint = await this.prisma.sprint.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!sprint) throw new NotFoundException('Sprint not found');
    return sprint;
  }

  private assertDates(start?: string | null, end?: string | null): void {
    if (start && end && new Date(start) > new Date(end)) {
      throw new BadRequestException('startDate must be on or before endDate');
    }
  }
}
