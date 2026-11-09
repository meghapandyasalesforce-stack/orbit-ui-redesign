import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PlanTier, UserRole } from '@prisma/client';
import { hash } from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../platform/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { OperatorIdentity } from './console-auth.service';

/** Roles that can administer a workspace, and therefore consume an admin seat. */
const ADMIN_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.SUPER_ADMIN];

const PLAN_DEFAULTS: Record<PlanTier, { maxAdmins: number; maxUsers: number | null; maxProjects: number | null }> = {
  TRIAL: { maxAdmins: 2, maxUsers: 10, maxProjects: 3 },
  STANDARD: { maxAdmins: 5, maxUsers: 50, maxProjects: 25 },
  ENTERPRISE: { maxAdmins: 20, maxUsers: null, maxProjects: null },
};

/**
 * Tenant lifecycle, run by Paarsiv.
 *
 * Creating a workspace, suspending one, and handing out admin seats are
 * operator jobs: they decide what a customer has paid for and who inside that
 * customer can change everything. None of it is reachable from the product.
 */
@Injectable()
export class TenantAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Creates a workspace and its first admin in one transaction.
   *
   * A workspace with no admin is unusable and needs an operator to fix it by
   * hand, so the two are never created separately. The default statuses come
   * with it for the same reason — a board with no columns is not a workspace.
   */
  async createTenant(
    operator: OperatorIdentity,
    input: {
      name: string;
      slug: string;
      timezone?: string;
      plan?: PlanTier;
      adminName: string;
      adminEmail: string;
    },
  ) {
    const slug = input.slug.toLowerCase().trim();
    if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) {
      throw new BadRequestException('Slug must be 3–40 lowercase letters, digits or hyphens');
    }

    const [existingSlug, existingEmail] = await Promise.all([
      this.prisma.organization.findUnique({ where: { slug }, select: { id: true } }),
      this.prisma.user.findUnique({ where: { email: input.adminEmail.toLowerCase() }, select: { id: true } }),
    ]);
    if (existingSlug) throw new BadRequestException(`The slug "${slug}" is taken`);
    if (existingEmail) {
      throw new BadRequestException('That email already has an account in another workspace');
    }

    const plan = input.plan ?? PlanTier.STANDARD;
    const limits = PLAN_DEFAULTS[plan];
    const temporaryPassword = randomBytes(12).toString('base64url');

    const result = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: input.name.trim(),
          slug,
          timezone: input.timezone ?? 'Asia/Kolkata',
          plan,
          maxAdmins: limits.maxAdmins,
          maxUsers: limits.maxUsers,
          maxProjects: limits.maxProjects,
        },
      });

      const admin = await tx.user.create({
        data: {
          organizationId: organization.id,
          email: input.adminEmail.toLowerCase(),
          name: input.adminName,
          role: UserRole.ADMIN,
          avatarHue: Math.floor(Math.random() * 360),
          passwordHash: await hash(temporaryPassword, 10),
        },
        select: { id: true, email: true, name: true },
      });

      // The board columns every project falls back to. Without them the first
      // task a user creates fails with "no statuses configured".
      await tx.workflowStatus.createMany({
        data: [
          { organizationId: organization.id, name: 'TO DO', category: 'TODO', color: '#79847f', position: 0, isDefault: true },
          { organizationId: organization.id, name: 'IN PROGRESS', category: 'IN_PROGRESS', color: '#2e5a86', position: 1 },
          { organizationId: organization.id, name: 'BLOCKED', category: 'IN_PROGRESS', color: '#a32b22', position: 2 },
          { organizationId: organization.id, name: 'IN REVIEW', category: 'IN_PROGRESS', color: '#5b4b8a', position: 3 },
          { organizationId: organization.id, name: 'DONE', category: 'DONE', color: '#1f6f52', position: 4 },
          { organizationId: organization.id, name: 'CANCELLED', category: 'CANCELLED', color: '#79847f', position: 5 },
        ],
      });

      return { organization, admin };
    });

    await this.audit.record({
      organizationId: result.organization.id,
      actorId: `operator:${operator.name} <${operator.email}>`,
      action: 'tenant.create',
      entityType: 'ORGANIZATION',
      entityId: result.organization.id,
      newValue: { name: result.organization.name, slug, plan, firstAdmin: result.admin.email },
    });

    // Shown once. The operator hands it over; nobody can read it back.
    return { ...result, temporaryPassword };
  }

  async updateTenant(
    operator: OperatorIdentity,
    organizationId: string,
    input: { name?: string; timezone?: string; plan?: PlanTier; maxAdmins?: number; maxUsers?: number | null; maxProjects?: number | null; operatorNotes?: string },
  ) {
    const organization = await this.require(organizationId);

    // Lowering a limit below what a tenant already uses would leave them over
    // quota with no way back, so it is refused rather than silently applied.
    if (input.maxAdmins !== undefined) {
      const admins = await this.prisma.user.count({
        where: { organizationId, role: { in: ADMIN_ROLES }, isActive: true },
      });
      if (input.maxAdmins < admins) {
        throw new BadRequestException(
          `They already have ${admins} active admins. Deactivate some before lowering the cap to ${input.maxAdmins}.`,
        );
      }
    }

    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        name: input.name,
        timezone: input.timezone,
        plan: input.plan,
        ...(input.plan ? PLAN_DEFAULTS[input.plan] : {}),
        // An explicit limit wins over the plan default sent in the same call.
        ...(input.maxAdmins === undefined ? {} : { maxAdmins: input.maxAdmins }),
        ...(input.maxUsers === undefined ? {} : { maxUsers: input.maxUsers }),
        ...(input.maxProjects === undefined ? {} : { maxProjects: input.maxProjects }),
        ...(input.operatorNotes === undefined ? {} : { operatorNotes: input.operatorNotes }),
      },
    });

    await this.audit.record({
      organizationId,
      actorId: `operator:${operator.name} <${operator.email}>`,
      action: 'tenant.update',
      entityType: 'ORGANIZATION',
      entityId: organizationId,
      oldValue: { plan: organization.plan, maxAdmins: organization.maxAdmins },
      newValue: { plan: updated.plan, maxAdmins: updated.maxAdmins },
    });
    return updated;
  }

  /**
   * Suspends a workspace. Sessions are revoked immediately rather than left to
   * expire — an account suspended for non-payment or a security incident must
   * stop working now, not in fifteen minutes.
   */
  async setActive(operator: OperatorIdentity, organizationId: string, isActive: boolean, reason?: string) {
    await this.require(organizationId);

    const organization = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        isActive,
        suspendedAt: isActive ? null : new Date(),
        suspendedReason: isActive ? null : (reason ?? 'Suspended by Paarsiv'),
      },
    });

    if (!isActive) {
      await this.prisma.refreshToken.updateMany({
        where: { user: { organizationId }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await this.audit.record({
      organizationId,
      actorId: `operator:${operator.name} <${operator.email}>`,
      action: isActive ? 'tenant.reactivate' : 'tenant.suspend',
      entityType: 'ORGANIZATION',
      entityId: organizationId,
      newValue: { isActive, reason: organization.suspendedReason },
    });
    return organization;
  }

  async listUsers(organizationId: string) {
    const [users, organization] = await Promise.all([
      this.prisma.user.findMany({
        where: { organizationId },
        orderBy: [{ isActive: 'desc' }, { role: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          title: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
        },
      }),
      this.require(organizationId),
    ]);

    const admins = users.filter((user) => ADMIN_ROLES.includes(user.role) && user.isActive).length;
    return {
      users,
      seats: {
        admins,
        maxAdmins: organization.maxAdmins,
        users: users.filter((user) => user.isActive).length,
        maxUsers: organization.maxUsers,
      },
    };
  }

  /** Creates a workspace user, enforcing the seat caps the plan sold. */
  async createUser(
    operator: OperatorIdentity,
    organizationId: string,
    input: { name: string; email: string; role: UserRole; title?: string },
  ) {
    const organization = await this.require(organizationId);
    const email = input.email.toLowerCase().trim();

    if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new BadRequestException('That email already has an account');
    }

    if (ADMIN_ROLES.includes(input.role)) {
      const admins = await this.prisma.user.count({
        where: { organizationId, role: { in: ADMIN_ROLES }, isActive: true },
      });
      if (admins >= organization.maxAdmins) {
        throw new BadRequestException(
          `This workspace is limited to ${organization.maxAdmins} admins and already has ${admins}. Raise the cap or deactivate one first.`,
        );
      }
    }

    if (organization.maxUsers !== null) {
      const active = await this.prisma.user.count({ where: { organizationId, isActive: true } });
      if (active >= organization.maxUsers) {
        throw new BadRequestException(
          `This workspace is limited to ${organization.maxUsers} users and already has ${active}.`,
        );
      }
    }

    const temporaryPassword = randomBytes(12).toString('base64url');
    const user = await this.prisma.user.create({
      data: {
        organizationId,
        email,
        name: input.name,
        role: input.role,
        title: input.title,
        avatarHue: Math.floor(Math.random() * 360),
        passwordHash: await hash(temporaryPassword, 10),
      },
      select: { id: true, name: true, email: true, role: true },
    });

    await this.audit.record({
      organizationId,
      actorId: `operator:${operator.name} <${operator.email}>`,
      action: 'tenant.user.create',
      entityType: 'USER',
      entityId: user.id,
      newValue: { email, role: input.role },
    });

    return { user, temporaryPassword };
  }

  /**
   * Resets a workspace user's password.
   *
   * Every session of theirs is revoked at the same time: if this is being used
   * because an account was compromised, leaving the attacker's refresh token
   * alive would make the reset pointless.
   */
  async resetPassword(operator: OperatorIdentity, organizationId: string, userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, organizationId },
      select: { id: true, email: true, name: true },
    });
    if (!user) throw new NotFoundException('That user is not in this workspace');

    const temporaryPassword = randomBytes(12).toString('base64url');
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await hash(temporaryPassword, 10) },
    });
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    await this.audit.record({
      organizationId,
      actorId: `operator:${operator.name} <${operator.email}>`,
      action: 'tenant.user.password_reset',
      entityType: 'USER',
      entityId: userId,
      newValue: { email: user.email },
    });

    return { user, temporaryPassword };
  }

  async setUserActive(
    operator: OperatorIdentity,
    organizationId: string,
    userId: string,
    isActive: boolean,
  ) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, organizationId },
      select: { id: true, email: true, role: true },
    });
    if (!user) throw new NotFoundException('That user is not in this workspace');

    // The last admin cannot be switched off: someone has to be able to let the
    // others back in.
    if (!isActive && ADMIN_ROLES.includes(user.role)) {
      const admins = await this.prisma.user.count({
        where: { organizationId, role: { in: ADMIN_ROLES }, isActive: true },
      });
      if (admins <= 1) {
        throw new BadRequestException('This workspace would be left with no active admin');
      }
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { isActive },
      select: { id: true, name: true, email: true, isActive: true },
    });

    if (!isActive) {
      await this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await this.audit.record({
      organizationId,
      actorId: `operator:${operator.name} <${operator.email}>`,
      action: isActive ? 'tenant.user.reactivate' : 'tenant.user.deactivate',
      entityType: 'USER',
      entityId: userId,
      newValue: { email: user.email, isActive },
    });
    return updated;
  }

  /** Creates a project from the console, respecting the plan's project cap. */
  async createProject(
    operator: OperatorIdentity,
    organizationId: string,
    input: { key: string; name: string; description?: string; leadId?: string },
  ) {
    const organization = await this.require(organizationId);
    const key = input.key.toUpperCase().trim();

    if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) {
      throw new BadRequestException('Key must be 2–10 characters, starting with a letter');
    }
    if (await this.prisma.project.findFirst({ where: { organizationId, key }, select: { id: true } })) {
      throw new BadRequestException(`Project key ${key} is already in use here`);
    }
    if (organization.maxProjects !== null) {
      const count = await this.prisma.project.count({ where: { organizationId } });
      if (count >= organization.maxProjects) {
        throw new BadRequestException(
          `This workspace is limited to ${organization.maxProjects} projects and already has ${count}.`,
        );
      }
    }

    const project = await this.prisma.project.create({
      data: {
        organizationId,
        key,
        name: input.name.trim(),
        description: input.description,
        leadId: input.leadId,
      },
      select: { id: true, key: true, name: true, dataResidency: true },
    });

    await this.audit.record({
      organizationId,
      actorId: `operator:${operator.name} <${operator.email}>`,
      action: 'tenant.project.create',
      entityType: 'PROJECT',
      entityId: project.id,
      newValue: { key, name: project.name },
    });
    return project;
  }

  private async require(organizationId: string) {
    const organization = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!organization) throw new NotFoundException('Workspace not found');
    return organization;
  }
}
