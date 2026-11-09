import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { Observable, tap } from 'rxjs';
import { AuthUser } from '../types/auth-user';

/**
 * One structured line per request. Request id, tenant and actor are on every
 * line so a support question ("what did this org do at 11:04?") is a grep.
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request & { user?: AuthUser; id?: string }>();
    const requestId = (request.headers['x-request-id'] as string) ?? randomUUID();
    request.id = requestId;
    const startedAt = Date.now();

    return next.handle().pipe(
      tap({
        next: () => this.write(request, requestId, startedAt, 'ok'),
        error: (error: unknown) =>
          this.write(request, requestId, startedAt, error instanceof Error ? error.name : 'error'),
      }),
    );
  }

  private write(
    request: Request & { user?: AuthUser },
    requestId: string,
    startedAt: number,
    outcome: string,
  ): void {
    this.logger.log(
      JSON.stringify({
        requestId,
        method: request.method,
        path: request.url,
        orgId: request.user?.organizationId ?? null,
        userId: request.user?.userId ?? null,
        durationMs: Date.now() - startedAt,
        outcome,
      }),
    );
  }
}
