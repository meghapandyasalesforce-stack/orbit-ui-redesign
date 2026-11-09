import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { Public } from '../common/decorators/public.decorator';
import { MetaWhatsAppProvider } from '../integrations/whatsapp/meta-whatsapp.provider';
import { WebhooksService } from './webhooks.service';

/**
 * Provider callbacks.
 *
 * Public because the caller is a machine with no session, which makes the
 * signature check the only thing standing between the internet and our
 * delivery data. Both endpoints answer 200 to anything they accept, including
 * events they cannot match — a retry storm from a provider is worse than an
 * event sitting unprocessed in a table.
 */
@ApiTags('webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Public()
  @Post('sfmc')
  @HttpCode(200)
  @ApiOperation({ summary: 'Marketing Cloud tracking callback' })
  async sfmc(@Body() body: unknown, @Headers('x-orbit-signature') signature?: string) {
    const secret = process.env.SFMC_WEBHOOK_SECRET;

    // Refusing when no secret is configured is deliberate. Accepting unsigned
    // events "for now" is how an endpoint ships to production unprotected.
    if (!secret) {
      throw new ForbiddenException('SFMC_WEBHOOK_SECRET is not configured; callbacks are refused');
    }
    if (!signature || !safeEqual(signature, secret)) {
      throw new ForbiddenException('Invalid webhook signature');
    }

    return this.webhooks.handleSfmc(body, true);
  }

  /** Meta's subscription handshake: echo hub.challenge if the token matches. */
  @Public()
  @Get('whatsapp')
  @ApiExcludeEndpoint()
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    if (mode === 'subscribe' && token && safeEqual(token, MetaWhatsAppProvider.verifyToken())) {
      return Number(challenge);
    }
    throw new ForbiddenException('Verification token does not match');
  }

  @Public()
  @Post('whatsapp')
  @HttpCode(200)
  @ApiOperation({ summary: 'WhatsApp Cloud API status and inbound-message callback' })
  async whatsapp(
    @Req() request: Request & { rawBody?: Buffer },
    @Body() body: unknown,
    @Headers('x-hub-signature-256') signature?: string,
  ) {
    // Verified against the raw bytes: re-serialising the parsed body changes
    // key order and the HMAC no longer matches.
    const raw = request.rawBody ?? Buffer.from(JSON.stringify(body));
    if (!MetaWhatsAppProvider.verifySignature(raw, signature)) {
      throw new ForbiddenException('Invalid webhook signature');
    }

    return this.webhooks.handleWhatsApp(body, true);
  }
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
