import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { hash } from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { AuthUser } from '../common/types/auth-user';
import { AuditService } from '../platform/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { permissionsFor } from '../auth/rbac/permissions.catalog';
import { CreateTeamDto, InviteUserDto, UpdateUserDto } from './dto/team.dto';

const PUBLIC_FIELDS = {
  id: true,
  name: true,
  email: true,
  role: true,
  title: true,
  avatarHue: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

@Injectable()
export class TeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listMembers(user: AuthUser, includeInactive = false) {
    const members = await this.prisma.user.findMany({
      where: {
        organizationId: user.organizationId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      select: PUBLIC_FIELDS,
    });

    // One grouped query rather than a workload count per person.
    const open = await this.prisma.task.groupBy({
      by: ['assigneeId'],
      where: {
        organizationId: user.organizationId,
        assigneeId: { not: null },
        status: { category: { notIn: ['DONE', 'CANCELLED'] } },
      },
      _count: { _all: true },
    });
    const openBy = new Map(open.map((row) => [row.assigneeId, row._count._all]));

    return members.map((member) => ({ ...member, openTasks: openBy.get(member.id) ?? 0 }));
  }

  async listTeams(user: AuthUser) {
    return this.prisma.team.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: 'asc' },
      include: {
        members: { include: { user: { select: PUBLIC_FIELDS } } },
        _count: { select: { projects: true } },
      },
    });
  }

  /**
   * Invites create the account with a random password the admin never sees;
   * the user sets their own through the reset flow. An admin typing a password
   * for someone else is a password two people know.
   */
  async invite(user: AuthUser, dto: InviteUserDto) {
    const email = dto.email.toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new BadRequestException('Someone already uses that email address');

    const temporaryPassword = randomBytes(12).toString('base64url');
    const created = await this.prisma.user.create({
      data: {
        organizationId: user.organizationId,
        email,
        name: dto.name,
        role: dto.role,
        title: dto.title,
        avatarHue: Math.floor(Math.random() * 360),
        passwordHash: await hash(temporaryPassword, 10),
      },
      select: PUBLIC_FIELDS,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'user.invite',
      entityType: 'USER',
      entityId: created.id,
      newValue: { email, role: dto.role },
    });

    return { user: created, temporaryPassword };
  }

  async updateMember(user: AuthUser, id: string, dto: UpdateUserDto) {
    const member = await this.requireMember(user, id);

    // The last admin cannot demote or deactivate themselves out of the org.
    const losingAdmin =
      member.role === UserRole.ADMIN &&
      ((dto.role && dto.role !== UserRole.ADMIN) || dto.isActive === false);
    if (losingAdmin) {
      const admins = await this.prisma.user.count({
        where: { organizationId: user.organizationId, role: UserRole.ADMIN, isActive: true },
      });
      if (admins <= 1) {
        throw new BadRequestException('This workspace needs at least one active admin');
      }
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: { name: dto.name, role: dto.role, title: dto.title, isActive: dto.isActive },
      select: PUBLIC_FIELDS,
    });

    // A revoked role must not survive in an access token that is still valid.
    if (dto.role || dto.isActive === false) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'user.update',
      entityType: 'USER',
      entityId: id,
      oldValue: { role: member.role, isActive: member.isActive },
      newValue: { role: updated.role, isActive: updated.isActive },
    });

    return updated;
  }

  async createTeam(user: AuthUser, dto: CreateTeamDto) {
    return this.prisma.team.create({
      data: {
        organizationId: user.organizationId,
        name: dto.name,
        description: dto.description,
        members: { create: (dto.memberIds ?? []).map((userId) => ({ userId })) },
      },
      include: { members: { include: { user: { select: PUBLIC_FIELDS } } } },
    });
  }

  async setTeamMembers(user: AuthUser, teamId: string, memberIds: string[]) {
    const team = await this.prisma.team.findFirst({
      where: { id: teamId, organizationId: user.organizationId },
    });
    if (!team) throw new NotFoundException('Team not found');

    const members = await this.prisma.user.findMany({
      where: { id: { in: memberIds }, organizationId: user.organizationId },
      select: { id: true },
    });
    if (members.length !== memberIds.length) {
      throw new BadRequestException('One or more people are not in this workspace');
    }

    await this.prisma.$transaction([
      this.prisma.teamMember.deleteMany({ where: { teamId } }),
      this.prisma.teamMember.createMany({
        data: memberIds.map((userId) => ({ teamId, userId })),
      }),
    ]);
    return { members: memberIds.length };
  }

  async deleteTeam(user: AuthUser, id: string) {
    const team = await this.prisma.team.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { _count: { select: { projects: true } } },
    });
    if (!team) throw new NotFoundException('Team not found');
    if (team._count.projects > 0) {
      throw new BadRequestException('Move this team off its projects before deleting it');
    }
    await this.prisma.team.delete({ where: { id } });
    return { deleted: true };
  }

  rolesCatalog() {
    return Object.values(UserRole).map((role) => ({
      role,
      permissions: permissionsFor(role),
    }));
  }

  private async requireMember(user: AuthUser, id: string) {
    const member = await this.prisma.user.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!member) throw new NotFoundException('That person is not in this workspace');
    return member;
  }
}
