import { HttpStatus } from '@nestjs/common';

export type IntegrationProviderName = 'SFMC' | 'SALESFORCE' | 'WHATSAPP' | 'STORAGE';

/**
 * A failure that came from someone else's system.
 *
 * It carries two messages on purpose: `userMessage` is what a project manager
 * reads in a toast, `providerBody` is what an engineer needs at 2am. Only the
 * first one crosses the API boundary.
 */
export class IntegrationError extends Error {
  constructor(
    readonly provider: IntegrationProviderName,
    readonly code: string,
    readonly userMessage: string,
    readonly options: {
      httpStatus?: number;
      providerStatus?: number;
      providerBody?: unknown;
      diagnostics?: unknown;
      cause?: unknown;
    } = {},
  ) {
    super(`[${provider}] ${code}: ${userMessage}`);
    this.name = 'IntegrationError';
  }

  get httpStatus(): number {
    return this.options.httpStatus ?? HttpStatus.BAD_GATEWAY;
  }

  get providerStatus(): number | undefined {
    return this.options.providerStatus;
  }

  get providerBody(): unknown {
    return this.options.providerBody;
  }

  get diagnostics(): unknown {
    return this.options.diagnostics;
  }
}
