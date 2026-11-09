import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { ConsoleAuthService, OperatorIdentity } from './console-auth.service';

/**
 * Guards the control plane. Only a token carrying the console audience gets
 * through, so a workspace token is refused here no matter what role it holds.
 */
@Injectable()
export class ConsoleGuard implements CanActivate {
  constructor(
    private readonly auth: ConsoleAuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request & { operator?: OperatorIdentity }>();
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException('Missing operator token');

    try {
      request.operator = await this.auth.verify(token);
      return true;
    } catch {
      // Deliberately identical whether the token was expired, malformed, or a
      // perfectly valid tenant token. The console does not confirm which.
      throw new UnauthorizedException('Invalid or expired operator token');
    }
  }
}
