import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { IS_CONSOLE_KEY } from '../../console/console-route.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AccessTokenPayload, AuthUser } from '../types/auth-user';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    // The control plane authenticates operators with its own guard and its own
    // token audience. This guard steps aside rather than rejecting them.
    const isConsole = this.reflector.getAllAndOverride<boolean>(IS_CONSOLE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isConsole) return true;

    const request = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException('Missing access token');

    try {
      const payload = await this.jwtService.verifyAsync<AccessTokenPayload & { aud?: string }>(
        token,
      );

      // A console token is signed with the same secret but a different
      // audience. Without this check an operator token would authenticate as a
      // workspace user with no organisation, and every tenant query would run
      // unscoped.
      if (payload.aud) {
        throw new UnauthorizedException('This token is not valid for the application');
      }
      request.user = {
        userId: payload.sub,
        organizationId: payload.org,
        name: payload.nam,
        email: payload.eml,
        role: payload.rol,
        permissions: payload.prm,
      };
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }
}
