import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import { IntegrationError } from '../errors/integration.error';

/**
 * Single exit point for errors. The client always gets the same envelope with a
 * machine-readable code; the technical detail (Prisma code, provider response,
 * stack) goes to the log and never to the browser.
 */
interface ErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string | string[];
    details?: unknown;
  };
  requestId?: string;
  path: string;
  timestamp: string;
}

const STATUS_CODES: Record<number, string> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { id?: string }>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message: string | string[] = 'Something went wrong';
    let details: unknown;

    if (exception instanceof IntegrationError) {
      status = exception.httpStatus;
      code = exception.code;
      message = exception.userMessage;
      details = exception.diagnostics;
      this.logger.error(
        JSON.stringify({
          requestId: request.id,
          provider: exception.provider,
          code: exception.code,
          providerStatus: exception.providerStatus,
          providerBody: exception.providerBody,
        }),
      );
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_CODES[status] ?? 'HTTP_ERROR';
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (typeof body === 'object' && body !== null) {
        const b = body as { message?: string | string[]; error?: string; code?: string };
        message = b.message ?? exception.message;
        if (b.code) code = b.code;
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        code = 'DUPLICATE_RECORD';
        message = 'A record with this value already exists';
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        code = 'NOT_FOUND';
        message = 'Record not found';
      } else if (exception.code === 'P2003') {
        status = HttpStatus.CONFLICT;
        code = 'RELATED_RECORDS_EXIST';
        message = 'Operation blocked by related records';
      } else {
        this.logger.error(`Prisma error ${exception.code}: ${exception.message}`);
      }
    } else {
      const stack = exception instanceof Error ? exception.stack : String(exception);
      this.logger.error(`Unhandled exception (request ${request.id})`, stack);
    }

    const envelope: ErrorEnvelope = {
      success: false,
      error: { code, message, ...(details === undefined ? {} : { details }) },
      requestId: request.id,
      path: request.url,
      timestamp: new Date().toISOString(),
    };
    response.status(status).json(envelope);
  }
}
