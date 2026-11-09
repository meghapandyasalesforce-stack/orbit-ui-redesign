import { Logger } from '@nestjs/common';

const logger = new Logger('Environment');

/**
 * Fail fast on missing configuration, and refuse to run a live integration
 * without credentials. Booting with MOCK_SFMC=false and no client id would
 * otherwise look healthy until the first send.
 */
export function validateEnvironment(): void {
  const required = ['DATABASE_URL', 'JWT_SECRET'];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  if (process.env.NODE_ENV === 'production' && (process.env.JWT_SECRET ?? '').length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production');
  }

  // The vault derives this lazily, so without a check here a production
  // container starts, passes its health check and looks deployed — and the
  // fault surfaces later as a 500 the first time an operator saves a client's
  // credentials. A deployment that cannot hold them is not a working one.
  if (process.env.NODE_ENV === 'production' && !process.env.ORBIT_CREDENTIAL_KEY) {
    throw new Error(
      'ORBIT_CREDENTIAL_KEY must be set in production; it seals every client’s ' +
        'Salesforce credentials. Changing it later makes stored credentials unreadable.',
    );
  }

  if (process.env.MOCK_SFMC !== 'true') {
    const sfmc = [
      'SFMC_CLIENT_ID',
      'SFMC_CLIENT_SECRET',
      'SFMC_AUTH_URL',
      'SFMC_REST_BASE_URL',
    ].filter((key) => !process.env[key]);
    if (sfmc.length > 0) {
      throw new Error(
        `MOCK_SFMC is off but these are unset: ${sfmc.join(', ')}. ` +
          'Set MOCK_SFMC=true for local development.',
      );
    }
  } else {
    logger.warn('MOCK_SFMC=true — no request will reach Salesforce Marketing Cloud');
  }

  if (process.env.MOCK_WHATSAPP !== 'true') {
    const meta = ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID'].filter(
      (key) => !process.env[key],
    );
    if (meta.length > 0) {
      throw new Error(
        `MOCK_WHATSAPP is off but these are unset: ${meta.join(', ')}. ` +
          'Set MOCK_WHATSAPP=true for local development.',
      );
    }
  } else {
    logger.warn('MOCK_WHATSAPP=true — no request will reach the Meta WhatsApp Cloud API');
  }
}
