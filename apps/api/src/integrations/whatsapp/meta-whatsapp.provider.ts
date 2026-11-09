import { Injectable, Logger } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { IntegrationError } from '../../common/errors/integration.error';
import {
  WhatsAppConnectionCheck,
  WhatsAppProvider,
  WhatsAppSendResult,
  WhatsAppTemplateMessage,
  WhatsAppTextMessage,
} from './whatsapp.provider';

interface MetaConfig {
  accessToken: string;
  phoneNumberId: string;
  businessAccountId: string;
  apiVersion: string;
  appSecret: string;
  verifyToken: string;
  mock: boolean;
  timeoutMs: number;
}

function metaConfig(): MetaConfig {
  return {
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN ?? '',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
    businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '',
    apiVersion: process.env.WHATSAPP_API_VERSION ?? 'v21.0',
    appSecret: process.env.WHATSAPP_APP_SECRET ?? '',
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN ?? '',
    mock: process.env.MOCK_WHATSAPP === 'true',
    timeoutMs: Number(process.env.WHATSAPP_TIMEOUT_MS ?? 15_000),
  };
}

/**
 * WhatsApp through the Meta Cloud API.
 *
 * The access token never leaves the backend. That is not a style preference:
 * a Cloud API token can send from the business number to any number in the
 * world, so putting it anywhere a browser can read it hands over the phone.
 */
@Injectable()
export class MetaWhatsAppProvider extends WhatsAppProvider {
  private readonly logger = new Logger(MetaWhatsAppProvider.name);

  async sendTemplate(message: WhatsAppTemplateMessage): Promise<WhatsAppSendResult> {
    const components: unknown[] = [];

    if (message.headerVariables?.length) {
      components.push({
        type: 'header',
        parameters: message.headerVariables.map((text) => ({ type: 'text', text })),
      });
    }
    if (message.bodyVariables.length) {
      components.push({
        type: 'body',
        parameters: message.bodyVariables.map((text) => ({ type: 'text', text })),
      });
    }

    return this.post(message.messageKey, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normaliseNumber(message.to),
      type: 'template',
      template: {
        name: message.templateName,
        language: { code: message.language },
        ...(components.length > 0 ? { components } : {}),
      },
    });
  }

  async sendText(message: WhatsAppTextMessage): Promise<WhatsAppSendResult> {
    return this.post(message.messageKey, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normaliseNumber(message.to),
      type: 'text',
      text: { preview_url: false, body: message.text },
    });
  }

  async listTemplates(): Promise<{ name: string; language: string; status: string; category: string }[]> {
    const config = metaConfig();
    if (config.mock) {
      return [
        { name: 'order_dispatch_update', language: 'en', status: 'APPROVED', category: 'UTILITY' },
        { name: 'task_update_notice', language: 'en', status: 'PENDING', category: 'UTILITY' },
      ];
    }

    const url = `https://graph.facebook.com/${config.apiVersion}/${config.businessAccountId}/message_templates?limit=100`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${config.accessToken}` },
      signal: AbortSignal.timeout(config.timeoutMs),
    });

    if (!response.ok) {
      throw new IntegrationError('WHATSAPP', 'WHATSAPP_TEMPLATE_LIST_FAILED', 'Could not read templates from Meta', {
        providerStatus: response.status,
        providerBody: await safeBody(response),
      });
    }

    const payload = (await response.json()) as {
      data?: { name: string; language: string; status: string; category: string }[];
    };
    return payload.data ?? [];
  }

  async testConnection(): Promise<{ ok: boolean; mock: boolean; checks: WhatsAppConnectionCheck[] }> {
    const config = metaConfig();

    if (config.mock) {
      return {
        ok: true,
        mock: true,
        checks: [
          {
            name: 'Mock mode',
            status: 'SKIPPED',
            detail: 'MOCK_WHATSAPP=true — no request reaches Meta. Nothing was verified.',
          },
        ],
      };
    }

    const checks: WhatsAppConnectionCheck[] = [];

    const missing = (['accessToken', 'phoneNumberId', 'businessAccountId'] as const).filter(
      (key) => !config[key],
    );
    checks.push({
      name: 'Credentials',
      status: missing.length === 0 ? 'PASS' : 'FAIL',
      detail: missing.length === 0 ? 'Token, phone number id and business account id are set' : `Missing: ${missing.join(', ')}`,
    });

    if (missing.length > 0) return { ok: false, mock: false, checks };

    checks.push(
      await this.probe('Phone number', `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`, (body) => {
        const data = body as { display_phone_number?: string; verified_name?: string; quality_rating?: string };
        return `${data.verified_name ?? 'Unnamed'} on ${data.display_phone_number ?? 'unknown number'} (quality ${data.quality_rating ?? 'n/a'})`;
      }),
    );

    checks.push(
      await this.probe('Business account', `https://graph.facebook.com/${config.apiVersion}/${config.businessAccountId}?fields=name,timezone_id`, (body) => {
        const data = body as { name?: string };
        return `Connected to ${data.name ?? 'the business account'}`;
      }),
    );

    checks.push(
      await this.probe('Template access', `https://graph.facebook.com/${config.apiVersion}/${config.businessAccountId}/message_templates?limit=1`, (body) => {
        const data = body as { data?: unknown[] };
        return `Templates readable (${data.data?.length ?? 0} returned)`;
      }),
    );

    checks.push({
      name: 'Webhook secret',
      status: config.appSecret && config.verifyToken ? 'PASS' : 'FAIL',
      detail:
        config.appSecret && config.verifyToken
          ? 'App secret and verify token are set, so callbacks can be authenticated'
          : 'WHATSAPP_APP_SECRET or WHATSAPP_VERIFY_TOKEN is unset — delivery callbacks will be rejected',
    });

    return { ok: checks.every((check) => check.status !== 'FAIL'), mock: false, checks };
  }

  /**
   * Verifies X-Hub-Signature-256 over the raw body.
   *
   * The raw bytes matter: re-serialising the parsed JSON changes key order and
   * whitespace, and the signature stops matching. Comparison is constant-time
   * so a rejected signature does not leak how much of it was right.
   */
  static verifySignature(rawBody: Buffer, signatureHeader?: string): boolean {
    const { appSecret } = metaConfig();
    if (!appSecret || !signatureHeader) return false;

    const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
    const a = Buffer.from(expected);
    const b = Buffer.from(signatureHeader);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  static verifyToken(): string {
    return metaConfig().verifyToken;
  }

  private async post(messageKey: string, body: unknown): Promise<WhatsAppSendResult> {
    const config = metaConfig();

    if (config.mock) {
      const to = (body as { to?: string }).to ?? messageKey;
      const failing = /0{4}$/.test(to);
      this.logger.log(
        JSON.stringify({ provider: 'WHATSAPP', event: 'send.mock', to: maskNumber(to), accepted: !failing }),
      );
      return {
        accepted: !failing,
        providerMessageId: `wamid.mock-${createHash('sha256').update(messageKey).digest('hex').slice(0, 16)}`,
        mock: true,
        errorCode: failing ? 'INVALID_RECIPIENT' : undefined,
        errorMessage: failing ? 'That number is not on WhatsApp' : undefined,
      };
    }

    const url = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (cause) {
      throw new IntegrationError('WHATSAPP', 'WHATSAPP_UNREACHABLE', 'Could not reach the WhatsApp Cloud API', {
        cause,
        httpStatus: 504,
      });
    }

    const payload = await safeBody(response);

    if (!response.ok) {
      const error = (payload as { error?: { code?: number; message?: string; error_data?: { details?: string } } })
        ?.error;

      // 4xx from Meta is nearly always about this recipient or this template —
      // an unopted number, an unapproved template, a variable count mismatch.
      // Those belong on the message, not as a 502 from Orbit.
      if (response.status >= 400 && response.status < 500) {
        return {
          accepted: false,
          providerMessageId: messageKey,
          mock: false,
          errorCode: error?.code ? `META_${error.code}` : 'META_REJECTED',
          errorMessage: error?.error_data?.details ?? error?.message ?? 'Meta rejected this message',
          raw: payload,
        };
      }

      throw new IntegrationError('WHATSAPP', 'WHATSAPP_SERVER_ERROR', 'The WhatsApp Cloud API returned an error', {
        providerStatus: response.status,
        providerBody: payload,
      });
    }

    const sent = payload as { messages?: { id: string }[] };
    return {
      accepted: true,
      providerMessageId: sent.messages?.[0]?.id ?? messageKey,
      mock: false,
      raw: payload,
    };
  }

  private async probe(
    name: string,
    url: string,
    describe: (body: unknown) => string,
  ): Promise<WhatsAppConnectionCheck> {
    const config = metaConfig();
    try {
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${config.accessToken}` },
        signal: AbortSignal.timeout(config.timeoutMs),
      });
      const body = await safeBody(response);
      if (!response.ok) {
        const error = (body as { error?: { message?: string } })?.error;
        return { name, status: 'FAIL', detail: error?.message ?? `HTTP ${response.status}` };
      }
      return { name, status: 'PASS', detail: describe(body) };
    } catch (error) {
      return { name, status: 'FAIL', detail: error instanceof Error ? error.message : String(error) };
    }
  }
}

/** Meta wants digits only, no plus, no spaces. */
function normaliseNumber(value: string): string {
  return value.replace(/[^\d]/g, '');
}

function maskNumber(value: string): string {
  return value.length <= 4 ? '****' : `${'*'.repeat(value.length - 4)}${value.slice(-4)}`;
}

async function safeBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}
