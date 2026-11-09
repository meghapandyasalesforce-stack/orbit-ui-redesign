import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ProjectRole } from '@prisma/client';
import { AuthUser } from '../common/types/auth-user';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Which projects the caller is allowed to see.
 *
 * The rule has two levels, because two different teams use this product:
 *
 *   An open project is visible to everyone in the workspace. A four-person
 *   agency should not have to manage membership lists before it has a second
 *   client.
 *
 *   A restricted project is visible only to its members. This is what an agency
 *   running FNP and Cobb Italy turns on: the people on one client's work cannot
 *   see the other client's tasks, contacts or messages — including through
 *   search, the dashboard, reports and the communication history, which is
 *   where isolation usually leaks.
 *
 * Admins bypass it, because someone has to be able to fix a project nobody is a
 * member of. That bypass is a permission, so it is visible in the catalogue
 * rather than hidden in a role check.
 */
@Injectable()
export class ProjectScopeService {
  constructor(private readonly prisma: PrismaService) {}

  /** True when the caller sees every project, restricted or not. */
  private canSeeEverything(user: AuthUser): boolean {
    return user.permissions.includes('projects.read.all');
  }

  /**
   * The ids the caller may read. `null` means "no restriction applies" — the
   * caller sees everything, and queries should not add a filter at all rather
   * than build an `IN` clause over every project in the workspace.
   */
  async visibleProjectIds(user: AuthUser): Promise<string[] | null> {
    if (this.canSeeEverything(user)) return null;

    const projects = await this.prisma.project.findMany({
      where: {
        organizationId: user.organizationId,
        OR: [{ isRestricted: false }, { members: { some: { userId: user.userId } } }],
      },
      select: { id: true },
    });
    return projects.map((project) => project.id);
  }

  /**
   * A `where` fragment to spread into any query that touches project data.
   *
   * Returns `{}` for unrestricted callers so the common case adds no clause,
   * and `{ projectId: { in: [...] } }` otherwise. The field name is a parameter
   * because communications and contacts hang off `projectId` too.
   */
  async filter(user: AuthUser, field = 'projectId'): Promise<Record<string, unknown>> {
    const ids = await this.visibleProjectIds(user);
    if (ids === null) return {};

    // An empty list must not silently become "no filter". It means this person
    // is on no project, and they should see nothing.
    return { [field]: { in: ids } };
  }

  /**
   * Same, but for tables where the project link is optional — a contact in the
   * shared book, or a message not tied to a project. Those stay visible,
   * because they belong to no client and hiding them would break the shared
   * contact book.
   */
  async filterNullable(user: AuthUser, field = 'projectId'): Promise<Record<string, unknown>> {
    const ids = await this.visibleProjectIds(user);
    if (ids === null) return {};
    return { OR: [{ [field]: { in: ids } }, { [field]: null }] };
  }

  /** Throws unless the caller may read this project. */
  async assertVisible(user: AuthUser, projectId: string): Promise<void> {
    if (this.canSeeEverything(user)) return;

    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        organizationId: user.organizationId,
        OR: [{ isRestricted: false }, { members: { some: { userId: user.userId } } }],
      },
      select: { id: true },
    });

    // Deliberately 404, not 403. Telling someone a project exists but is not
    // theirs leaks the client list of an agency that keeps its clients apart.
    if (!project) throw new NotFoundException('Project not found');
  }

  /** Throws unless the caller may change this project's membership or settings. */
  async assertCanAdminister(user: AuthUser, projectId: string): Promise<void> {
    if (this.canSeeEverything(user) && user.permissions.includes('projects.manage')) return;

    const membership = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: user.userId } },
      select: { role: true },
    });
    if (membership?.role !== ProjectRole.LEAD) {
      throw new ForbiddenException('Only a project lead or an admin can change this');
    }
  }

  async listMembers(user: AuthUser, projectId: string) {
    await this.assertVisible(user, projectId);
    return this.prisma.projectMember.findMany({
      where: { projectId },
      include: {
        user: { select: { id: true, name: true, email: true, avatarHue: true, role: true } },
      },
      orderBy: { role: 'asc' },
    });
  }

  async setMembers(
    user: AuthUser,
    projectId: string,
    members: { userId: string; role?: ProjectRole }[],
  ) {
    await this.assertCanAdminister(user, projectId);

    const ids = members.map((member) => member.userId);
    const valid = await this.prisma.user.findMany({
      where: { id: { in: ids }, organizationId: user.organizationId },
      select: { id: true },
    });
    if (valid.length !== ids.length) {
      throw new ForbiddenException('One or more of those people are not in this workspace');
    }

    await this.prisma.$transaction([
      this.prisma.projectMember.deleteMany({ where: { projectId } }),
      this.prisma.projectMember.createMany({
        data: members.map((member) => ({
          projectId,
          userId: member.userId,
          role: member.role ?? ProjectRole.MEMBER,
        })),
      }),
    ]);

    return { members: members.length };
  }

  /**
   * Turning restriction on with no members would lock everyone out except
   * admins, so the person doing it is added as lead if the list is empty.
   */
  async setRestricted(user: AuthUser, projectId: string, isRestricted: boolean) {
    await this.assertCanAdminister(user, projectId);

    const project = await this.prisma.project.findFirst({
      where: { id: projectId, organizationId: user.organizationId },
      include: { _count: { select: { members: true } } },
    });
    if (!project) throw new NotFoundException('Project not found');

    if (isRestricted && project._count.members === 0) {
      await this.prisma.projectMember.create({
        data: { projectId, userId: user.userId, role: ProjectRole.LEAD },
      });
    }

    return this.prisma.project.update({
      where: { id: projectId },
      data: { isRestricted },
      select: { id: true, key: true, isRestricted: true },
    });
  }
}

/** Narrows a Prisma where-clause type without losing the scope fragment. */
export function withScope<T>(where: T, scope: Record<string, unknown>): T & Prisma.JsonObject {
  return { ...(where as object), ...scope } as T & Prisma.JsonObject;
}
