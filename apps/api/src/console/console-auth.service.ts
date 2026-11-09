import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PlatformOperator } from '@prisma/client';
import { compare } from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

/**
 * The audience claim that separates the two planes.
 *
 * A tenant token carries no audience; a console token carries this one. The
 * tenant guard rejects anything with it, and the console guard rejects anything
 * without it. That means a workspace token — however it was obtained, including
 * by escalating to ADMIN inside a tenant — cannot be replayed against the
 * console, and an operator token cannot be used to act inside a customer's
 * workspace without an explicit, audited impersonation step.
 */
export const CONSOLE_AUDIENCE = 'orbit-console';

export interface OperatorTokenPayload {
  sub: string;
  nam: string;
  eml: string;
  aud: typeof CONSOLE_AUDIENCE;
}

export interface OperatorIdentity {
  operatorId: string;
  name: string;
  email: string;
}

@Injectable()
export class ConsoleAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async login(email: string, password: string, meta: { ip?: string; userAgent?: string }) {
    const operator = await this.prisma.platformOperator.findUnique({
      where: { email: email.toLowerCase() },
    });

    // Same work and the same message whether or not the account exists, so the
    // console cannot be used to enumerate Paarsiv staff.
    const passwordOk = operator
      ? await compare(password, operator.passwordHash)
      : await compare(password, '$2b$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva');

    if (!operator || !passwordOk) throw new UnauthorizedException('Incorrect email or password');
    if (!operator.isActive) throw new UnauthorizedException('This operator account is disabled');

    await this.prisma.platformOperator.update({
      where: { id: operator.id },
      data: { lastLoginAt: new Date() },
    });

    return this.issue(operator, meta);
  }

  async refresh(refreshToken: string, meta: { ip?: string; userAgent?: string }) {
    const record = await this.prisma.operatorRefreshToken.findUnique({
      where: { tokenHash: this.hash(refreshToken) },
    });
    if (!record) throw new UnauthorizedException('Invalid refresh token');

    if (record.revokedAt) {
      // Reuse means the token leaked. Console credentials reach every client's
      // org, so the whole family goes rather than just this token.
      await this.prisma.operatorRefreshToken.updateMany({
        where: { familyId: record.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh token reuse detected; session revoked');
    }
    if (record.expiresAt < new Date()) throw new UnauthorizedException('Refresh token expired');

    await this.prisma.operatorRefreshToken.update({
      where: { id: record.id },
      data: { revokedAt: new Date() },
    });

    const operator = await this.prisma.platformOperator.findUnique({
      where: { id: record.operatorId },
    });
    if (!operator?.isActive) throw new UnauthorizedException('Operator account is no longer active');

    return this.issue(operator, { ...meta, familyId: record.familyId });
  }

  async logout(refreshToken: string) {
    const record = await this.prisma.operatorRefreshToken.findUnique({
      where: { tokenHash: this.hash(refreshToken) },
    });
    if (record) {
      await this.prisma.operatorRefreshToken.updateMany({
        where: { familyId: record.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return { success: true };
  }

  async verify(token: string): Promise<OperatorIdentity> {
    const payload = await this.jwt.verifyAsync<OperatorTokenPayload>(token, {
      audience: CONSOLE_AUDIENCE,
    });
    return { operatorId: payload.sub, name: payload.nam, email: payload.eml };
  }

  private async issue(
    operator: PlatformOperator,
    meta: { ip?: string; userAgent?: string; familyId?: string },
  ) {
    const accessToken = await this.jwt.signAsync(
      { sub: operator.id, nam: operator.name, eml: operator.email },
      {
        audience: CONSOLE_AUDIENCE,
        // Shorter than a tenant session. This token can read every client's
        // configuration, so an unattended laptop is a shorter window.
        expiresIn: (process.env.CONSOLE_ACCESS_TTL ?? '10m') as `${number}m`,
      },
    );

    const refreshToken = randomBytes(48).toString('base64url');
    await this.prisma.operatorRefreshToken.create({
      data: {
        operatorId: operator.id,
        tokenHash: this.hash(refreshToken),
        familyId: meta.familyId ?? randomBytes(16).toString('hex'),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        userAgent: meta.userAgent,
        ip: meta.ip,
      },
    });

    return {
      accessToken,
      refreshToken,
      operator: { id: operator.id, name: operator.name, email: operator.email },
    };
  }
}
