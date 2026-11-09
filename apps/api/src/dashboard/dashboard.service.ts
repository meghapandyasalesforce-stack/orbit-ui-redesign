import { Injectable } from '@nestjs/common';
import { Channel, CommunicationStatus, Prisma, StatusCategory } from '@prisma/client';
import { AuthUser } from '../common/types/auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectScopeService } from '../projects/project-scope.service';

const DAY = 86_400_000;

export type RangeKey = 'today' | '7d' | '30d' | '90d' | 'custom';

export interface RangeInput {
  range?: RangeKey;
  from?: string;
  to?: string;
  projectId?: string;
}

/** Resolves the date filter once so every panel on the page agrees on "since". */
export function resolveRange(input: RangeInput): { from: Date; to: Date; label: string } {
  const to = input.to ? new Date(input.to) : new Date();
  if (input.range === 'custom' && input.from) {
    return { from: new Date(input.from), to, label: 'Custom range' };
  }
  const days = input.range === 'today' ? 1 : input.range === '7d' ? 7 : input.range === '90d' ? 90 : 30;
  const from =
    input.range === 'today'
      ? new Date(new Date().setHours(0, 0, 0, 0))
      : new Date(to.getTime() - days * DAY);
  const label =
    input.range === 'today' ? 'Today' : input.range === '7d' ? 'Last 7 days' : input.range === '90d' ? 'Last 90 days' : 'Last 30 days';
  return { from, to, label };
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ProjectScopeService,
  ) {}

  /**
   * The project filter for every panel: the one the user picked, or all the
   * ones they may see. An unscoped aggregate would quietly total up another
   * client's work.
   */
  private async projectFilter(user: AuthUser, projectId?: string) {
    if (projectId) {
      await this.scope.assertVisible(user, projectId);
      return { projectId };
    }
    const visible = await this.scope.visibleProjectIds(user);
    return visible === null ? {} : { projectId: { in: visible } };
  }

  async summary(user: AuthUser, input: RangeInput) {
    const organizationId = user.organizationId;
    const { from, to, label } = resolveRange(input);
    const projectFilter = await this.projectFilter(user, input.projectId);

    const openStatus: Prisma.TaskWhereInput = {
      status: { category: { notIn: [StatusCategory.DONE, StatusCategory.CANCELLED] } },
    };
    const startOfToday = new Date(new Date().setHours(0, 0, 0, 0));
    const endOfToday = new Date(startOfToday.getTime() + DAY);

    const [
      projects,
      activeProjects,
      openTasks,
      completedTasks,
      overdueTasks,
      dueToday,
      assignedToMe,
      activeSprints,
      unreadNotifications,
    ] = await Promise.all([
      this.prisma.project.count({ where: { organizationId } }),
      this.prisma.project.count({ where: { organizationId, status: 'ACTIVE' } }),
      this.prisma.task.count({ where: { organizationId, ...projectFilter, ...openStatus } }),
      this.prisma.task.count({
        where: { organizationId, ...projectFilter, completedAt: { gte: from, lte: to } },
      }),
      this.prisma.task.count({
        where: { organizationId, ...projectFilter, ...openStatus, dueDate: { lt: new Date() } },
      }),
      this.prisma.task.count({
        where: {
          organizationId,
          ...projectFilter,
          ...openStatus,
          dueDate: { gte: startOfToday, lt: endOfToday },
        },
      }),
      this.prisma.task.count({
        where: { organizationId, ...projectFilter, ...openStatus, assigneeId: user.userId },
      }),
      this.prisma.sprint.count({ where: { organizationId, state: 'ACTIVE' } }),
      this.prisma.notification.count({ where: { organizationId, userId: user.userId, readAt: null } }),
    ]);

    const [email, whatsapp] = await Promise.all([
      this.channelStats(organizationId, Channel.EMAIL, from, to, projectFilter),
      this.channelStats(organizationId, Channel.WHATSAPP, from, to, projectFilter),
    ]);

    return {
      range: { from, to, label },
      work: {
        projects,
        activeProjects,
        openTasks,
        completedTasks,
        overdueTasks,
        dueToday,
        assignedToMe,
        activeSprints,
        unreadNotifications,
      },
      email,
      whatsapp,
    };
  }

  /**
   * Sent / delivered / failed for one channel, plus the rates.
   *
   * A message that was delivered is also a message that was sent, but the
   * status column only holds the furthest point reached. Counting "sent" means
   * counting everything that left the building, so the buckets are derived from
   * the timestamps rather than from the status.
   */
  private async channelStats(
    organizationId: string,
    channel: Channel,
    from: Date,
    to: Date,
    projectFilter: Record<string, unknown>,
  ) {
    const where: Prisma.CommunicationWhereInput = {
      organizationId,
      channel,
      ...projectFilter,
      createdAt: { gte: from, lte: to },
    };

    const [sent, delivered, opened, clicked, read, failed, queued, scheduled] = await Promise.all([
      this.prisma.communication.count({ where: { ...where, sentAt: { not: null } } }),
      this.prisma.communication.count({ where: { ...where, deliveredAt: { not: null } } }),
      this.prisma.communication.count({ where: { ...where, openedAt: { not: null } } }),
      this.prisma.communication.count({ where: { ...where, clickedAt: { not: null } } }),
      this.prisma.communication.count({ where: { ...where, readAt: { not: null } } }),
      this.prisma.communication.count({
        where: {
          ...where,
          status: { in: [CommunicationStatus.FAILED, CommunicationStatus.BOUNCED] },
        },
      }),
      this.prisma.communication.count({ where: { ...where, status: CommunicationStatus.QUEUED } }),
      this.prisma.communication.count({
        where: { ...where, status: CommunicationStatus.SCHEDULED },
      }),
    ]);

    const rate = (part: number) => (sent === 0 ? 0 : Math.round((part / sent) * 1000) / 10);

    return {
      sent,
      delivered,
      opened,
      clicked,
      read,
      failed,
      queued,
      scheduled,
      deliveryRate: rate(delivered),
      openRate: rate(opened),
      clickRate: rate(clicked),
      readRate: rate(read),
      failureRate: rate(failed),
    };
  }

  /** Daily series for the trend charts: completions, and volume per channel. */
  async trends(user: AuthUser, input: RangeInput) {
    const { from, to } = resolveRange(input);
    const organizationId = user.organizationId;
    const projectFilter = await this.projectFilter(user, input.projectId);

    const [completed, created, comms] = await Promise.all([
      this.prisma.task.findMany({
        where: { organizationId, ...projectFilter, completedAt: { gte: from, lte: to } },
        select: { completedAt: true },
      }),
      this.prisma.task.findMany({
        where: { organizationId, ...projectFilter, createdAt: { gte: from, lte: to } },
        select: { createdAt: true },
      }),
      this.prisma.communication.findMany({
        where: { organizationId, ...projectFilter, createdAt: { gte: from, lte: to } },
        select: { createdAt: true, channel: true, status: true },
      }),
    ]);

    const days = Math.max(1, Math.ceil((to.getTime() - from.getTime()) / DAY));
    const buckets: {
      date: string;
      completed: number;
      created: number;
      email: number;
      whatsapp: number;
      failed: number;
    }[] = [];

    for (let i = 0; i < days; i += 1) {
      const start = new Date(from.getTime() + i * DAY);
      const end = new Date(start.getTime() + DAY);
      const within = (value: Date | null) => value !== null && value >= start && value < end;

      buckets.push({
        date: start.toISOString().slice(0, 10),
        completed: completed.filter((t) => within(t.completedAt)).length,
        created: created.filter((t) => within(t.createdAt)).length,
        email: comms.filter((c) => c.channel === 'EMAIL' && within(c.createdAt)).length,
        whatsapp: comms.filter((c) => c.channel === 'WHATSAPP' && within(c.createdAt)).length,
        failed: comms.filter(
          (c) => within(c.createdAt) && (c.status === 'FAILED' || c.status === 'BOUNCED'),
        ).length,
      });
    }

    return { from, to, buckets };
  }

  /** Where the work sits right now: by status category, by project, by person. */
  async breakdown(user: AuthUser, input: RangeInput) {
    const organizationId = user.organizationId;
    const projectFilter = await this.projectFilter(user, input.projectId);

    const tasks = await this.prisma.task.findMany({
      where: { organizationId, ...projectFilter },
      select: {
        storyPoints: true,
        status: { select: { name: true, category: true, color: true } },
        project: { select: { id: true, key: true, name: true } },
        assignee: { select: { id: true, name: true, avatarHue: true } },
        completedAt: true,
        dueDate: true,
      },
    });

    const tally = <K extends string>(
      rows: { key: K; label: string; extra?: Record<string, unknown> }[],
    ) => {
      const map = new Map<K, { key: K; label: string; count: number; extra?: Record<string, unknown> }>();
      for (const row of rows) {
        const current = map.get(row.key) ?? { key: row.key, label: row.label, count: 0, extra: row.extra };
        current.count += 1;
        map.set(row.key, current);
      }
      return [...map.values()].sort((a, b) => b.count - a.count);
    };

    const open = tasks.filter((t) => t.status.category !== 'DONE' && t.status.category !== 'CANCELLED');

    return {
      byStatus: tally(
        tasks.map((t) => ({
          key: t.status.name,
          label: t.status.name,
          extra: { color: t.status.color, category: t.status.category },
        })),
      ),
      byProject: tally(
        tasks.map((t) => ({ key: t.project.key, label: t.project.name, extra: { id: t.project.id } })),
      ),
      byAssignee: tally(
        open
          .filter((t) => t.assignee)
          .map((t) => ({
            key: t.assignee!.id,
            label: t.assignee!.name,
            extra: { avatarHue: t.assignee!.avatarHue },
          })),
      ),
      unassigned: open.filter((t) => !t.assignee).length,
    };
  }
}
