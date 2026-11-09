import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StatusCategory } from '@prisma/client';
import { PaginationQuery, skipTake, toPage } from '../common/lib/pagination';
import { AuthUser } from '../common/types/auth-user';
import { ActivityService } from '../platform/activity.service';
import { AuditService } from '../platform/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectScopeService } from './project-scope.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { ListProjectsQuery } from './dto/list-projects.dto';
import { UpdateProjectDto } from './dto/update-project.dto';

const LIST_INCLUDE = {
  lead: { select: { id: true, name: true, email: true, avatarHue: true } },
  team: { select: { id: true, name: true } },
  // The admin screen needs to show which client org a project writes to, and
  // the composer needs it to warn before a send leaves from the wrong tenant.
  connection: { select: { id: true, name: true, provider: true, status: true } },
} satisfies Prisma.ProjectInclude;

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly audit: AuditService,
    private readonly scope: ProjectScopeService,
  ) {}

  async list(user: AuthUser, query: ListProjectsQuery) {
    // Restricted projects belonging to other clients never enter the list.
    const visible = await this.scope.visibleProjectIds(user);

    const where: Prisma.ProjectWhereInput = {
      organizationId: user.organizationId,
      ...(visible === null ? {} : { id: { in: visible } }),
      ...(query.status ? { status: query.status } : {}),
      ...(query.leadId ? { leadId: query.leadId } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { key: { contains: query.search.toUpperCase() } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.project.findMany({
        where,
        orderBy: [{ status: 'asc' }, { name: 'asc' }],
        ...skipTake(query),
        include: LIST_INCLUDE,
      }),
      this.prisma.project.count({ where }),
    ]);

    // One grouped count for the whole page rather than a count per project.
    const counts = await this.prisma.task.groupBy({
      by: ['projectId', 'statusId'],
      where: { projectId: { in: items.map((p) => p.id) } },
      _count: { _all: true },
    });
    const statuses = await this.prisma.workflowStatus.findMany({
      where: { organizationId: user.organizationId },
      select: { id: true, category: true },
    });
    const categoryOf = new Map(statuses.map((s) => [s.id, s.category]));

    const summary = new Map<string, { open: number; done: number }>();
    for (const row of counts) {
      const bucket = summary.get(row.projectId) ?? { open: 0, done: 0 };
      const category = categoryOf.get(row.statusId);
      if (category === StatusCategory.DONE) bucket.done += row._count._all;
      else if (category !== StatusCategory.CANCELLED) bucket.open += row._count._all;
      summary.set(row.projectId, bucket);
    }

    return toPage(
      items.map((project) => ({
        ...project,
        taskCounts: summary.get(project.id) ?? { open: 0, done: 0 },
      })),
      total,
      query,
    );
  }

  async get(user: AuthUser, id: string) {
    await this.scope.assertVisible(user, id);

    const project = await this.prisma.project.findFirst({
      where: { id, organizationId: user.organizationId },
      include: {
        ...LIST_INCLUDE,
        sprints: { orderBy: { startDate: 'asc' } },
        _count: { select: { tasks: true } },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  async create(user: AuthUser, dto: CreateProjectDto) {
    const duplicate = await this.prisma.project.findFirst({
      where: { organizationId: user.organizationId, key: dto.key },
      select: { id: true },
    });
    if (duplicate) {
      throw new BadRequestException(`Project key ${dto.key} is already in use`);
    }
    this.assertDateOrder(dto.startDate, dto.endDate);
    await this.assertMemberOfOrg(user, dto.leadId);

    const project = await this.prisma.project.create({
      data: {
        organizationId: user.organizationId,
        key: dto.key,
        name: dto.name,
        description: dto.description,
        leadId: dto.leadId,
        teamId: dto.teamId,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        endDate: dto.endDate ? new Date(dto.endDate) : null,
        priority: dto.priority,
        status: dto.status,
      },
      include: LIST_INCLUDE,
    });

    await this.activity.record({
      organizationId: user.organizationId,
      projectId: project.id,
      actorId: user.userId,
      type: 'project.created',
      summary: `created project ${project.key}`,
    });
    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'project.create',
      entityType: 'PROJECT',
      entityId: project.id,
      newValue: { key: project.key, name: project.name },
    });

    return project;
  }

  async update(user: AuthUser, id: string, dto: UpdateProjectDto) {
    const existing = await this.prisma.project.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!existing) throw new NotFoundException('Project not found');

    this.assertDateOrder(
      dto.startDate ?? existing.startDate?.toISOString(),
      dto.endDate ?? existing.endDate?.toISOString(),
    );
    await this.assertMemberOfOrg(user, dto.leadId);

    const project = await this.prisma.project.update({
      where: { id },
      data: {
        name: dto.name,
        description: dto.description,
        leadId: dto.leadId,
        teamId: dto.teamId,
        startDate: dto.startDate === undefined ? undefined : new Date(dto.startDate),
        endDate: dto.endDate === undefined ? undefined : new Date(dto.endDate),
        priority: dto.priority,
        status: dto.status,
      },
      include: LIST_INCLUDE,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'project.update',
      entityType: 'PROJECT',
      entityId: id,
      oldValue: { name: existing.name, status: existing.status },
      newValue: { name: project.name, status: project.status },
    });

    return project;
  }

  /**
   * Archiving is the default because deleting takes the issue keys with it, and
   * those keys are quoted in emails and commits. A hard delete is only allowed
   * on an empty project.
   */
  async remove(user: AuthUser, id: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { _count: { select: { tasks: true } } },
    });
    if (!project) throw new NotFoundException('Project not found');

    if (project._count.tasks > 0) {
      const archived = await this.prisma.project.update({
        where: { id },
        data: { status: 'ARCHIVED' },
      });
      await this.audit.record({
        organizationId: user.organizationId,
        actorId: user.userId,
        action: 'project.archive',
        entityType: 'PROJECT',
        entityId: id,
        newValue: { status: 'ARCHIVED', taskCount: project._count.tasks },
      });
      return { archived: true, deleted: false, project: archived };
    }

    await this.prisma.project.delete({ where: { id } });
    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'project.delete',
      entityType: 'PROJECT',
      entityId: id,
      oldValue: { key: project.key, name: project.name },
    });
    return { archived: false, deleted: true };
  }

  private assertDateOrder(start?: string | null, end?: string | null): void {
    if (start && end && new Date(start) > new Date(end)) {
      throw new BadRequestException('startDate must be on or before endDate');
    }
  }

  private async assertMemberOfOrg(user: AuthUser, userId?: string): Promise<void> {
    if (!userId) return;
    const member = await this.prisma.user.findFirst({
      where: { id: userId, organizationId: user.organizationId },
      select: { id: true },
    });
    if (!member) throw new BadRequestException('That user is not in this workspace');
  }
}
