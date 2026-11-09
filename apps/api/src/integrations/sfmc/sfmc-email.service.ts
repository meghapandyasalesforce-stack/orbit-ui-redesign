import { Injectable, Logger } from '@nestjs/common';
import { IntegrationError } from '../../common/errors/integration.error';
import { SfmcClient } from './sfmc.client';
import { SfmcCredentials } from './sfmc-credentials';
import { SfmcMock } from './sfmc.mock';

export interface EmailSendRequest {
  /** Our own id for the send; becomes the messageKey so callbacks can find it. */
  messageKey: string;
  to: string;
  cc?: string[];
  bcc?: string[];
  subject: string;
  html: string;
  text?: string;
  /** Values substituted into the template before send. */
  attributes?: Record<string, string | number | boolean | null>;
  /** SFMC subscriber key; defaults to the address. */
  subscriberKey?: string;
}

export interface EmailSendResult {
  /** Which client tenant accepted it, for the audit trail. */
  connection: string;
  accepted: boolean;
  providerMessageId: string;
  mock: boolean;
  errorCode?: string;
  errorMessage?: string;
  raw?: unknown;
}

/**
 * Sending through the Transactional Messaging API.
 *
 * Why this API and not a triggered send or a journey entry: a message sent from
 * a task is one message, to one person, now, and the caller needs a message id
 * back in the same request to attach to the timeline. Transactional messaging
 * gives that; a journey entry is asynchronous and returns nothing useful to
 * hang a timeline on.
 *
 * The messageKey is ours. That single decision is what lets an event callback
 * arriving hours later be matched to a task without a lookup table.
 */
@Injectable()
export class SfmcEmailService {
  private readonly logger = new Logger(SfmcEmailService.name);

  constructor(
    private readonly client: SfmcClient,
    private readonly mock: SfmcMock,
  ) {}

  async send(credentials: SfmcCredentials, request: EmailSendRequest): Promise<EmailSendResult> {
    if (credentials.mock) {
      const outcome = this.mock.outcome(request.to);
      this.logger.log(
        JSON.stringify({
          provider: 'SFMC',
          event: 'email.send.mock',
          connection: credentials.label,
          to: maskAddress(request.to),
          accepted: outcome.accepted,
        }),
      );
      return {
        connection: credentials.label,
        accepted: outcome.accepted,
        providerMessageId: this.mock.messageId(request.messageKey),
        mock: true,
        errorCode: outcome.errorCode,
        errorMessage: outcome.errorMessage,
      };
    }

    try {
      const response = await this.client.request<{
        requestId?: string;
        errorcode?: number;
        message?: string;
      }>({
        credentials,
        method: 'POST',
        operation: 'email.send',
        path: `/messaging/v1/email/messages/${encodeURIComponent(request.messageKey)}`,
        body: {
          definitionKey: credentials.emailDefinitionKey,
          recipient: {
            contactKey: request.subscriberKey ?? request.to,
            to: request.to,
            attributes: {
              ...(request.attributes ?? {}),
              Subject: request.subject,
              HtmlBody: request.html,
              TextBody: request.text ?? stripHtml(request.html),
            },
          },
          ...(request.cc?.length || request.bcc?.length
            ? { options: { cc: request.cc, bcc: request.bcc } }
            : {}),
        },
      });

      return {
        connection: credentials.label,
        accepted: true,
        providerMessageId: response.requestId ?? request.messageKey,
        mock: false,
        raw: response,
      };
    } catch (error) {
      // A rejected recipient is a per-message outcome, not a broken
      // integration: the caller records it against the message and carries on
      // with the rest of the batch. Anything else is a real failure.
      if (error instanceof IntegrationError && error.providerStatus === 400) {
        return {
          connection: credentials.label,
          accepted: false,
          providerMessageId: request.messageKey,
          mock: false,
          errorCode: 'SFMC_REJECTED',
          errorMessage: `${credentials.label} rejected this recipient`,
          raw: error.providerBody,
        };
      }
      throw error;
    }
  }

  /**
   * Creates the transactional send definition Orbit sends through, if the
   * client's tenant does not have it yet.
   *
   * This used to be a manual setup step, and it was the one thing a fully
   * provisioned connection still failed its own test on. It is two calls: a
   * Content Builder email whose subject and body are AMPscript placeholders,
   * and a definition pointing at it. The placeholders matter — a transactional
   * send takes its subject and body from the recipient attributes on each
   * message, so the asset is a shell, not a template. The authored copy stays
   * in Orbit, where a marketer can edit it without an SFMC login.
   *
   * Existing definitions are left alone. A client who has already wired their
   * own definition to a reviewed, brand-approved asset should not have Orbit
   * quietly point it at an empty shell.
   */
  async ensureSendDefinition(
    credentials: SfmcCredentials,
  ): Promise<{ key: string; created: boolean }> {
    const key = credentials.emailDefinitionKey;
    if (credentials.mock) return { key, created: false };

    try {
      await this.client.request({
        credentials,
        method: 'GET',
        operation: 'email.definition.get',
        path: `/messaging/v1/email/definitions/${encodeURIComponent(key)}`,
      });
      return { key, created: false };
    } catch (error) {
      if (!(error instanceof IntegrationError) || error.providerStatus !== 404) throw error;
    }

    await this.client.request({
      credentials,
      method: 'POST',
      operation: 'content.create.senddefinition',
      path: '/asset/v1/content/assets',
      body: {
        name: 'Orbit Transactional Email',
        customerKey: key,
        // 208 is "htmlemail" in Content Builder's asset type table.
        assetType: { id: 208, name: 'htmlemail' },
        views: {
          html: { content: '<!DOCTYPE html><html><body>%%=v(@body)=%%</body></html>' },
          subjectline: { content: '%%=v(@subject)=%%' },
          text: { content: '%%=v(@body)=%%' },
        },
      },
    });

    await this.client.request({
      credentials,
      method: 'POST',
      operation: 'email.definition.create',
      path: '/messaging/v1/email/definitions',
      body: {
        definitionKey: key,
        name: 'Orbit Transactional Email',
        description: 'Created by Orbit for task-linked transactional email',
        classification: 'Default Transactional',
        status: 'Active',
        content: { customerKey: key },
        subscriptions: { list: 'All Subscribers', autoAddSubscriber: true, updateSubscriber: true },
      },
    });

    this.logger.log(`Created the "${key}" send definition in ${credentials.label}`);
    return { key, created: true };
  }

  /** Status of one transactional send, keyed by our messageKey. */
  async getStatus(
    credentials: SfmcCredentials,
    messageKey: string,
  ): Promise<{ status: string; raw?: unknown }> {
    if (credentials.mock) return { status: 'delivered' };

    const response = await this.client.request<{ status?: string }>({
      credentials,
      method: 'GET',
      operation: 'email.status',
      path: `/messaging/v1/email/messages/${encodeURIComponent(messageKey)}`,
    });
    return { status: response.status ?? 'unknown', raw: response };
  }
}

/** Plain-text fallback. Crude by design — a real text part should be authored. */
function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Logs record that we messaged someone, not who. */
function maskAddress(address: string): string {
  const [local, domain] = address.split('@');
  if (!domain) return `${address.slice(0, 2)}***`;
  return `${local.slice(0, 2)}***@${domain}`;
}
