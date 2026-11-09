import { Injectable } from '@nestjs/common';
import { Channel, StatusCategory } from '@prisma/client';
import { AuthUser } from '../common/types/auth-user';
import { resolveRange, RangeInput } from '../dashboard/dashboard.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectScopeService } from '../projects/project-scope.service';

/**
 * The six reports the product promises, each returning rows a table can render
 * and a CSV can be built from without reshaping.
 *
 * Rates are computed against what was actually sent rather than what was
 * queued, so a report never claims a 0% open rate for a campaign that failed
 * to send at all — it shows nothing sent, which is the real problem.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ProjectScopeService,
  ) {}

  /**
   * An explicitly requested project must be one the caller may read.
   *
   * The row filters below would drop a restricted project's data anyway, but a
   * bare filter turns "you may not see this" into an empty report, which reads
   * as "there is nothing here". Asserting first gives the honest answer, and
   * matches what the task and project endpoints already do.
   */
  private async assertRequestedProject(user: AuthUser, projectId?: string): Promise<void> {
    if (projectId) await this.scope.assertVisible(user, projectId);
  }

  async projectProgress(user: AuthUser) {
    const projects = await this.prisma.project.findMany({
      where: {
        organizationId: user.organizationId,
        // Scoped on `id`, not `projectId`: this query is over projects
        // themselves. Without it a non-member read the name, status, task
        // counts and overdue count of every restricted project in the
        // workspace — the one surface that was filtering on tenant alone.
        ...(await this.scope.filter(user, 'id')),
      },
      include: {
        lead: { select: { name: true } },
        tasks: {
          select: {
            storyPoints: true,
            dueDate: true,
            completedAt: true,
            status: { select: { category: true } },
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    const now = Date.now();
    return projects.map((project) => {
      const open = project.tasks.filter(
        (task) =>
          task.status.category !== StatusCategory.DONE &&
          task.status.category !== StatusCategory.CANCELLED,
      );
      const done = project.tasks.filter((task) => task.status.category === StatusCategory.DONE);
      const points = (rows: typeof project.tasks) =>
        rows.reduce((sum, task) => sum + (task.storyPoints ?? 0), 0);

      return {
        projectKey: project.key,
        project: project.name,
        lead: project.lead?.name ?? '—',
        status: project.status,
        total: project.tasks.length,
        open: open.length,
        done: done.length,
        overdue: open.filter((task) => task.dueDate && task.dueDate.getTime() < now).length,
        pointsDone: points(done),
        pointsTotal: points(project.tasks),
        completion:
          project.tasks.length === 0 ? 0 : Math.round((done.length / project.tasks.length) * 100),
        endDate: project.endDate,
      };
    });
  }

  async taskPerformance(user: AuthUser, input: RangeInput) {
    const { from, to } = resolveRange(input);
    await this.assertRequestedProject(user, input.projectId);

    const tasks = await this.prisma.task.findMany({
      where: {
        organizationId: user.organizationId,
        ...(await this.scope.filter(user)),
        ...(input.projectId ? { projectId: input.projectId } : {}),
        completedAt: { gte: from, lte: to },
      },
      select: {
        key: true,
        title: true,
        type: true,
        priority: true,
        createdAt: true,
        completedAt: true,
        storyPoints: true,
        assignee: { select: { name: true } },
        project: { select: { key: true } },
      },
    });

    const cycleHours = tasks.map(
      (task) => (task.completedAt!.getTime() - task.createdAt.getTime()) / 3_600_000,
    );

    return {
      completed: tasks.length,
      medianCycleHours: median(cycleHours),
      averageCycleHours:
        cycleHours.length === 0
          ? 0
          : Math.round((cycleHours.reduce((a, b) => a + b, 0) / cycleHours.length) * 10) / 10,
      pointsCompleted: tasks.reduce((sum, task) => sum + (task.storyPoints ?? 0), 0),
      rows: tasks
        .map((task) => ({
          key: task.key,
          title: task.title,
          project: task.project.key,
          type: task.type,
          priority: task.priority,
          assignee: task.assignee?.name ?? 'Unassigned',
          points: task.storyPoints ?? 0,
          cycleHours:
            Math.round(((task.completedAt!.getTime() - task.createdAt.getTime()) / 3_600_000) * 10) / 10,
          completedAt: task.completedAt,
        }))
        .sort((a, b) => b.cycleHours - a.cycleHours),
    };
  }

  async teamPerformance(user: AuthUser, input: RangeInput) {
    const { from, to } = resolveRange(input);
    const members = await this.prisma.user.findMany({
      where: { organizationId: user.organizationId, isActive: true },
      select: { id: true, name: true, role: true },
      orderBy: { name: 'asc' },
    });

    // Counts are still per person, but only over work the caller may see.
    // Otherwise the totals themselves leak: "Neha has 40 open tasks" when the
    // reader can account for three of them says exactly how much is hidden,
    // and on which client.
    const visible = await this.scope.filter(user);
    const visibleMessages = await this.scope.filterNullable(user);

    const rows = [];
    for (const member of members) {
      const [open, completed, overdue, sent] = await Promise.all([
        this.prisma.task.count({
          where: {
            organizationId: user.organizationId,
            ...visible,
            assigneeId: member.id,
            status: { category: { notIn: [StatusCategory.DONE, StatusCategory.CANCELLED] } },
          },
        }),
        this.prisma.task.count({
          where: {
            organizationId: user.organizationId,
            ...visible,
            assigneeId: member.id,
            completedAt: { gte: from, lte: to },
          },
        }),
        this.prisma.task.count({
          where: {
            organizationId: user.organizationId,
            ...visible,
            assigneeId: member.id,
            dueDate: { lt: new Date() },
            status: { category: { notIn: [StatusCategory.DONE, StatusCategory.CANCELLED] } },
          },
        }),
        this.prisma.communication.count({
          where: {
            organizationId: user.organizationId,
            ...visibleMessages,
            sentById: member.id,
            createdAt: { gte: from, lte: to },
          },
        }),
      ]);

      rows.push({ name: member.name, role: member.role, open, completed, overdue, messagesSent: sent });
    }
    return rows;
  }

  async channelPerformance(user: AuthUser, channel: Channel, input: RangeInput) {
    const { from, to } = resolveRange(input);
    await this.assertRequestedProject(user, input.projectId);

    const messages = await this.prisma.communication.findMany({
      where: {
        organizationId: user.organizationId,
        channel,
        // Nullable: a message not tied to a project belongs to no client, so
        // hiding it would break the shared inbox rather than protect anyone.
        ...(await this.scope.filterNullable(user)),
        ...(input.projectId ? { projectId: input.projectId } : {}),
        createdAt: { gte: from, lte: to },
      },
      select: {
        status: true,
        sentAt: true,
        deliveredAt: true,
        openedAt: true,
        clickedAt: true,
        readAt: true,
        failedAt: true,
        errorCode: true,
        template: { select: { name: true } },
        campaign: { select: { code: true, name: true } },
      },
    });

    const sent = messages.filter((m) => m.sentAt).length;
    const rate = (count: number) => (sent === 0 ? 0 : Math.round((count / sent) * 1000) / 10);

    const byTemplate = new Map<string, { sent: number; delivered: number; engaged: number; failed: number }>();
    for (const message of messages) {
      const name = message.template?.name ?? 'Ad hoc';
      const row = byTemplate.get(name) ?? { sent: 0, delivered: 0, engaged: 0, failed: 0 };
      if (message.sentAt) row.sent += 1;
      if (message.deliveredAt) row.delivered += 1;
      if (message.openedAt || message.readAt || message.clickedAt) row.engaged += 1;
      if (message.failedAt) row.failed += 1;
      byTemplate.set(name, row);
    }

    const failureReasons = new Map<string, number>();
    for (const message of messages.filter((m) => m.errorCode)) {
      failureReasons.set(message.errorCode!, (failureReasons.get(message.errorCode!) ?? 0) + 1);
    }

    return {
      channel,
      totals: {
        created: messages.length,
        sent,
        delivered: messages.filter((m) => m.deliveredAt).length,
        opened: messages.filter((m) => m.openedAt).length,
        clicked: messages.filter((m) => m.clickedAt).length,
        read: messages.filter((m) => m.readAt).length,
        failed: messages.filter((m) => m.failedAt).length,
      },
      rates: {
        delivery: rate(messages.filter((m) => m.deliveredAt).length),
        open: rate(messages.filter((m) => m.openedAt).length),
        click: rate(messages.filter((m) => m.clickedAt).length),
        read: rate(messages.filter((m) => m.readAt).length),
        failure: rate(messages.filter((m) => m.failedAt).length),
      },
      byTemplate: [...byTemplate.entries()]
        .map(([name, row]) => ({ template: name, ...row }))
        .sort((a, b) => b.sent - a.sent),
      failureReasons: [...failureReasons.entries()]
        .map(([code, count]) => ({ code, count }))
        .sort((a, b) => b.count - a.count),
    };
  }

  async campaignPerformance(user: AuthUser, input: RangeInput) {
    const { from, to } = resolveRange(input);
    const campaigns = await this.prisma.campaign.findMany({
      where: {
        organizationId: user.organizationId,
        ...(await this.scope.filterNullable(user)),
        createdAt: { gte: from, lte: to },
      },
      include: {
        template: { select: { name: true } },
        owner: { select: { name: true } },
        communications: {
          select: { sentAt: true, deliveredAt: true, openedAt: true, clickedAt: true, readAt: true, failedAt: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return campaigns.map((campaign) => {
      const sent = campaign.communications.filter((c) => c.sentAt).length;
      const rate = (count: number) => (sent === 0 ? 0 : Math.round((count / sent) * 1000) / 10);
      const engaged = campaign.communications.filter((c) => c.openedAt || c.readAt).length;

      return {
        code: campaign.code,
        name: campaign.name,
        channel: campaign.channel,
        status: campaign.status,
        owner: campaign.owner?.name ?? '—',
        template: campaign.template?.name ?? '—',
        audience: campaign.communications.length,
        sent,
        delivered: campaign.communications.filter((c) => c.deliveredAt).length,
        engaged,
        failed: campaign.communications.filter((c) => c.failedAt).length,
        deliveryRate: rate(campaign.communications.filter((c) => c.deliveredAt).length),
        engagementRate: rate(engaged),
        completedAt: campaign.completedAt,
      };
    });
  }

  /** Turns any report's rows into CSV, quoting whatever needs it. */
  toCsv(rows: Record<string, unknown>[]): string {
    if (rows.length === 0) return '';
    const header = Object.keys(rows[0]);
    const escape = (value: unknown): string => {
      if (value === null || value === undefined) return '';
      const text = value instanceof Date ? value.toISOString() : String(value);
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    return [
      header.join(','),
      ...rows.map((row) => header.map((key) => escape(row[key])).join(',')),
    ].join('\n');
  }
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
  return Math.round(value * 10) / 10;
}
