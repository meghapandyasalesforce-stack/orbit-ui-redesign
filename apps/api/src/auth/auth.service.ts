import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { Organization, User } from '@prisma/client';
import { compare, hash } from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { MailService } from '../mail/mail.service';
import { AuthUser } from '../common/types/auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { PERMISSIONS, permissionsFor } from './rbac/permissions.catalog';
import { TokenService } from './token.service';

interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly mail: MailService,
  ) {}

  private readonly logger = new Logger(AuthService.name);

  async login(dto: LoginDto, meta: RequestMeta) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
      include: { organization: true },
    });

    // Same message and roughly the same work for "no such user" and "wrong
    // password", so the endpoint cannot be used to enumerate accounts.
    const passwordOk = user
      ? await compare(dto.password, user.passwordHash)
      : await compare(dto.password, '$2b$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva');

    if (!user || !passwordOk) throw new UnauthorizedException('Incorrect email or password');
    if (!user.isActive) throw new UnauthorizedException('This account has been deactivated');
    if (!user.organization.isActive) {
      throw new UnauthorizedException(
        user.organization.suspendedReason
          ? `This workspace is suspended: ${user.organization.suspendedReason}`
          : 'This workspace is suspended',
      );
    }

    const pair = await this.tokens.issueTokens(user, meta);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return { ...pair, user: this.sessionUser(user, user.organization) };
  }

  async refresh(refreshToken: string, meta: RequestMeta) {
    const record = await this.tokens.rotate(refreshToken);
    const user = await this.prisma.user.findUnique({
      where: { id: record.userId },
      include: { organization: true },
    });
    if (!user?.isActive) throw new UnauthorizedException('Account is no longer active');

    const pair = await this.tokens.issueTokens(user, { ...meta, familyId: record.familyId });
    return { ...pair, user: this.sessionUser(user, user.organization) };
  }

  async logout(refreshToken: string) {
    await this.tokens.revokeFamily(refreshToken);
    return { success: true };
  }

  async me(identity: AuthUser) {
    const user = await this.prisma.user.findUnique({
      where: { id: identity.userId },
      include: { organization: true },
    });
    if (!user) throw new UnauthorizedException('Account no longer exists');
    return this.sessionUser(user, user.organization);
  }

  async changePassword(identity: AuthUser, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: identity.userId } });
    if (!(await compare(dto.currentPassword, user.passwordHash))) {
      throw new BadRequestException('Current password is incorrect');
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hash(dto.newPassword, 10) },
    });
    // Every other device holding a refresh token loses it.
    await this.tokens.revokeAllForUser(user.id);
    return { success: true };
  }

  /** Always answers the same way, so it cannot be used to find out which emails have accounts. */
  async forgotPassword(email: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: { organization: true },
    });
    if (user?.isActive && user.organization.isActive) {
      const token = randomBytes(32).toString('base64url');
      await this.prisma.passwordResetToken.deleteMany({ where: { userId: user.id } });
      await this.prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: createHash('sha256').update(token).digest('hex'),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      const base = (process.env.APP_URL ?? 'https://orbit.paarsiv.com').replace(/\/$/, '');
      void this.mail
        .sendPasswordReset(user.email, user.name, `${base}/login?reset=${token}`)
        .catch((err: unknown) => this.logger.error(`Password reset mail failed: ${String(err)}`));
    }
    return { success: true };
  }

  async resetPassword(token: string, newPassword: string) {
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: createHash('sha256').update(token).digest('hex') },
    });
    if (!record || record.expiresAt < new Date()) {
      throw new BadRequestException('This reset link is invalid or has expired');
    }
    const passwordHash = await hash(newPassword, 10);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
      this.prisma.passwordResetToken.deleteMany({ where: { userId: record.userId } }),
    ]);
    // Every device holding a refresh token loses it.
    await this.tokens.revokeAllForUser(record.userId);
    const owner = await this.prisma.user.findUnique({
      where: { id: record.userId },
      select: { email: true },
    });
    return { success: true, email: owner?.email };
  }

  catalog() {
    return Object.entries(PERMISSIONS).map(([key, label]) => ({ key, label }));
  }

  private sessionUser(user: User, organization: Organization) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      title: user.title,
      avatarHue: user.avatarHue,
      permissions: permissionsFor(user.role),
      organization: {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        timezone: organization.timezone,
        setupStep: organization.setupStep,
      },
    };
  }
}
