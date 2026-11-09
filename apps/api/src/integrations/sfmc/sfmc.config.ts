export interface SfmcConfig {
  clientId: string;
  clientSecret: string;
  authUrl: string;
  restBaseUrl: string;
  soapBaseUrl: string;
  accountId?: string;
  emailDefinitionKey: string;
  dePrefix: string;
  mirrorAppRecords: boolean;
  mock: boolean;
  timeoutMs: number;
  maxRetries: number;
}

/**
 * Read from the environment on every call rather than captured at module load,
 * so a test can flip MOCK_SFMC without rebuilding the injector.
 */
export function sfmcConfig(): SfmcConfig {
  return {
    clientId: process.env.SFMC_CLIENT_ID ?? '',
    clientSecret: process.env.SFMC_CLIENT_SECRET ?? '',
    authUrl: process.env.SFMC_AUTH_URL ?? 'https://example.auth.marketingcloudapis.com/',
    restBaseUrl: process.env.SFMC_REST_BASE_URL ?? 'https://example.rest.marketingcloudapis.com/',
    soapBaseUrl: process.env.SFMC_SOAP_BASE_URL ?? 'https://example.soap.marketingcloudapis.com/',
    accountId: process.env.SFMC_ACCOUNT_ID || undefined,
    emailDefinitionKey: process.env.SFMC_EMAIL_DEFINITION_KEY ?? 'orbit-transactional-email',
    dePrefix: process.env.SFMC_DE_PREFIX ?? 'APP_',
    mirrorAppRecords: process.env.SFMC_MIRROR !== 'false',
    mock: process.env.MOCK_SFMC === 'true',
    timeoutMs: Number(process.env.SFMC_TIMEOUT_MS ?? 15_000),
    maxRetries: Number(process.env.SFMC_MAX_RETRIES ?? 3),
  };
}

/** Full Data Extension external key, including the tenant-wide prefix. */
export function deKey(key: string): string {
  return `${sfmcConfig().dePrefix}${key}`;
}
