import { CommunicationStatus } from '@prisma/client';

export interface WhatsAppTemplateMessage {
  /** Our own id, echoed back so a status callback can be matched. */
  messageKey: string;
  to: string;
  templateName: string;
  language: string;
  /** Positional body variables: {{1}}, {{2}} … */
  bodyVariables: string[];
  headerVariables?: string[];
  buttonVariables?: string[];
}

export interface WhatsAppTextMessage {
  messageKey: string;
  to: string;
  text: string;
}

export interface WhatsAppSendResult {
  accepted: boolean;
  providerMessageId: string;
  mock: boolean;
  errorCode?: string;
  errorMessage?: string;
  raw?: unknown;
}

export interface WhatsAppConnectionCheck {
  name: string;
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  detail: string;
}

/**
 * What Orbit needs from a WhatsApp provider.
 *
 * Meta is the implementation today. The interface exists because the parts of
 * the product that send — the composer, campaigns, task actions — should not
 * have to change if the number moves to a BSP like Twilio or Gupshup, which is
 * a routine event in this market.
 */
export abstract class WhatsAppProvider {
  abstract sendTemplate(message: WhatsAppTemplateMessage): Promise<WhatsAppSendResult>;

  /**
   * Free-form text, only valid inside the 24-hour customer service window.
   * Outside it Meta rejects the message, which is why the template path is the
   * default everywhere in the product.
   */
  abstract sendText(message: WhatsAppTextMessage): Promise<WhatsAppSendResult>;

  abstract listTemplates(): Promise<
    { name: string; language: string; status: string; category: string }[]
  >;

  abstract testConnection(): Promise<{ ok: boolean; mock: boolean; checks: WhatsAppConnectionCheck[] }>;

  /** Maps a provider status string onto Orbit's communication status. */
  static mapStatus(status: string): CommunicationStatus | null {
    const map: Record<string, CommunicationStatus> = {
      sent: CommunicationStatus.SENT,
      delivered: CommunicationStatus.DELIVERED,
      read: CommunicationStatus.READ,
      failed: CommunicationStatus.FAILED,
      deleted: CommunicationStatus.CANCELLED,
    };
    return map[status.toLowerCase()] ?? null;
  }
}
