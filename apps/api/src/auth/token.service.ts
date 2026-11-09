import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { RefreshToken, User } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { AccessTokenPayload } from '../common/types/auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { permissionsFor } from './rbac/permissions.catalog';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private refreshTtlMs(): number {
    return Number(process.env.REFRESH_TTL_DAYS ?? 30) * 24 * 60 * 60 * 1000;
  }

  async issueTokens(
    user: User,
    meta: { userAgent?: string; ip?: string; familyId?: string },
  ): Promise<TokenPair> {
    const payload: AccessTokenPayload = {
      sub: user.id,
      org: user.organizationId,
      nam: user.name,
      eml: user.email,
      rol: user.role,
      prm: permissionsFor(user.role),
    };
    const accessToken = await this.jwtService.signAsync(payload);

    const refreshToken = randomBytes(48).toString('base64url');
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hash(refreshToken),
        familyId: meta.familyId ?? randomBytes(16).toString('hex'),
        expiresAt: new Date(Date.now() + this.refreshTtlMs()),
        userAgent: meta.userAgent,
        ip: meta.ip,
      },
    });

    return { accessToken, refreshToken };
  }

  /**
   * Rotates a refresh token. Presenting one that was already rotated means the
   * token leaked, so the whole family is revoked rather than just this token.
   */
  async rotate(refreshToken: string): Promise<RefreshToken> {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.hash(refreshToken) },
    });
    if (!record) throw new UnauthorizedException('Invalid refresh token');

    if (record.revokedAt) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: record.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh token reuse detected; session revoked');
    }
    if (record.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token expired');
    }

    await this.prisma.refreshToken.update({
      where: { id: record.id },
      data: { revokedAt: new Date() },
    });
    return record;
  }

  /** Logout is idempotent: an unknown token is not an error. */
  async revokeFamily(refreshToken: string): Promise<void> {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.hash(refreshToken) },
    });
    if (!record) return;
    await this.prisma.refreshToken.updateMany({
      where: { familyId: record.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Used when a password changes or an account is deactivated. */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
