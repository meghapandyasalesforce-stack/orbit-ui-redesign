import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { AccessTokenPayload } from '../common/types/auth-user';
import { AuditService } from '../platform/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { OperatorIdentity } from './console-auth.service';

/** Read-only permissions a support session gets. Nothing that writes. */
const SUPPORT_PERMISSIONS = [
  'projects.read',
  'projects.read.all',
  'tasks.read',
  'sprints.read',
  'reports.read',
  'team.read',
  'comms.read',
  'contacts.read',
  'templates.read',
  'campaigns.read',
];

@Injectable()
export class OperatorAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  async list() {
    return this.prisma.platformOperator.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        email: true,
        isActive: true,
        isOwner: true,
        mustChangePassword: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });
  }

  /** Only an owner can hand out console access. */
  private async requireOwner(operator: OperatorIdentity) {
    const record = await this.prisma.platformOperator.findUnique({
      where: { id: operator.operatorId },
      select: { isOwner: true },
    });
    if (!record?.isOwner) {
      throw new ForbiddenException('Only a console owner can manage operator accounts');
    }
  }

  async create(
    operator: OperatorIdentity,
    input: { name: string; email: string; isOwner?: boolean },
  ) {
    await this.requireOwner(operator);
    const email = input.email.toLowerCase().trim();

    if (await this.prisma.platformOperator.findUnique({ where: { email }, select: { id: true } })) {
      throw new BadRequestException('An operator with that email already exists');
    }

    const temporaryPassword = randomBytes(12).toString('base64url');
    const created = await this.prisma.platformOperator.create({
      data: {
        email,
        name: input.name,
        isOwner: input.isOwner ?? false,
        // They must set their own before the account is useful to anyone else.
        mustChangePassword: true,
        passwordHash: await hash(temporaryPassword, 10),
      },
      select: { id: true, name: true, email: true, isOwner: true },
    });

    return { operator: created, temporaryPassword };
  }

  async setActive(operator: OperatorIdentity, operatorId: string, isActive: boolean) {
    await this.requireOwner(operator);

    if (operatorId === operator.operatorId && !isActive) {
      throw new BadRequestException('You cannot disable your own console access');
    }

    const target = await this.prisma.platformOperator.findUnique({ where: { id: operatorId } });
    if (!target) throw new NotFoundException('Operator not found');

    if (!isActive && target.isOwner) {
      const owners = await this.prisma.platformOperator.count({ where: { isOwner: true, isActive: true } });
      if (owners <= 1) throw new BadRequestException('The last console owner cannot be disabled');
    }

    const updated = await this.prisma.platformOperator.update({
      where: { id: operatorId },
      data: { isActive },
      select: { id: true, name: true, email: true, isActive: true },
    });

    // A disabled operator's sessions end now, not when their token expires.
    if (!isActive) {
      await this.prisma.operatorRefreshToken.updateMany({
        where: { operatorId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return updated;
  }

  /** An operator resetting another operator. The new password is shown once. */
  async resetPassword(operator: OperatorIdentity, operatorId: string) {
    await this.requireOwner(operator);

    const target = await this.prisma.platformOperator.findUnique({
      where: { id: operatorId },
      select: { id: true, name: true, email: true },
    });
    if (!target) throw new NotFoundException('Operator not found');

    const temporaryPassword = randomBytes(12).toString('base64url');
    await this.prisma.platformOperator.update({
      where: { id: operatorId },
      data: { passwordHash: await hash(temporaryPassword, 10), mustChangePassword: true },
    });
    await this.prisma.operatorRefreshToken.updateMany({
      where: { operatorId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return { operator: target, temporaryPassword };
  }

  /** An operator changing their own password. */
  async changeOwnPassword(operator: OperatorIdentity, currentPassword: string, newPassword: string) {
    if (newPassword.length < 12) {
      // Longer than the tenant minimum: this credential reaches every client.
      throw new BadRequestException('Console passwords must be at least 12 characters');
    }

    const record = await this.prisma.platformOperator.findUniqueOrThrow({
      where: { id: operator.operatorId },
    });
    if (!(await compare(currentPassword, record.passwordHash))) {
      throw new BadRequestException('Current password is incorrect');
    }

    await this.prisma.platformOperator.update({
      where: { id: operator.operatorId },
      data: { passwordHash: await hash(newPassword, 10), mustChangePassword: false },
    });
    // Every other device signs out; this one keeps its access token.
    await this.prisma.operatorRefreshToken.updateMany({
      where: { operatorId: operator.operatorId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return { success: true };
  }

  /**
   * Support access: a short, read-only session inside a customer's workspace.
   *
   * Support work needs to see what the customer sees, and the alternative —
   * operators knowing a customer's password, or a permanent back-door account
   * in every tenant — is worse in every way. So this is deliberately narrow:
   *
   *   - read-only permissions, so nothing can be changed while "helping"
   *   - fifteen minutes, not a working day
   *   - a reason is required, and it goes in the tenant's own audit log where
   *     the customer can see it
   *   - the token names the operator, so the trail never says "admin did it"
   */
  async supportAccess(operator: OperatorIdentity, organizationId: string, reason: string) {
    if (!reason || reason.trim().length < 8) {
      throw new BadRequestException('Give a reason for support access — it is shown to the customer');
    }

    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, isActive: true },
    });
    if (!organization) throw new NotFoundException('Workspace not found');

    const payload: AccessTokenPayload & { sup: string } = {
      sub: `support:${operator.operatorId}`,
      org: organizationId,
      nam: `${operator.name} (Paarsiv support)`,
      eml: operator.email,
      rol: 'VIEWER',
      prm: SUPPORT_PERMISSIONS,
      // Marks the session in logs, and is what the app can show as a banner.
      sup: reason.trim(),
    };

    const accessToken = await this.jwt.signAsync(payload, { expiresIn: '15m' });

    await this.audit.record({
      organizationId,
      actorId: `operator:${operator.name} <${operator.email}>`,
      action: 'tenant.support_access',
      entityType: 'ORGANIZATION',
      entityId: organizationId,
      newValue: { reason: reason.trim(), expiresInMinutes: 15, readOnly: true },
    });

    return {
      accessToken,
      organization,
      expiresInMinutes: 15,
      readOnly: true,
      reason: reason.trim(),
    };
  }
}
