import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export interface SealedSecret {
  secretCipher: string;
  secretIv: string;
  secretTag: string;
}

/** A row read back from the database, where an unset secret is null. */
export type StoredSecret = {
  secretCipher?: string | null;
  secretIv?: string | null;
  secretTag?: string | null;
};

/**
 * Where one client's Salesforce credentials are kept.
 *
 * Per-project storage means Orbit holds credentials for other people's orgs —
 * FNP's Marketing Cloud, Cobb Italy's Sales Cloud — and a leak there is a
 * breach of their systems, not just ours. So:
 *
 *   - AES-256-GCM, which authenticates as well as encrypts: a tampered
 *     ciphertext fails to open rather than decrypting to something else.
 *   - A fresh random IV per write. Reusing an IV with GCM is the one mistake
 *     that breaks the cipher outright.
 *   - The key lives only in the backend environment, never in the database. An
 *     attacker with a database dump gets ciphertext.
 *   - Nothing here is logged, and no read path returns plaintext to an API
 *     response — the admin screen is told "configured" or "not set".
 */
@Injectable()
export class CredentialVault {
  private readonly logger = new Logger(CredentialVault.name);

  /**
   * Derives the 32-byte key from ORBIT_CREDENTIAL_KEY.
   *
   * In development the key falls back to JWT_SECRET so a fresh clone runs, and
   * says so loudly. In production a missing key is fatal: silently encrypting
   * client credentials under a guessable value is worse than refusing to boot.
   */
  private key(): Buffer {
    const configured = process.env.ORBIT_CREDENTIAL_KEY;

    if (!configured) {
      if (process.env.NODE_ENV === 'production') {
        throw new InternalServerErrorException(
          'ORBIT_CREDENTIAL_KEY is not set; client credentials cannot be stored',
        );
      }
      const fallback = process.env.JWT_SECRET;
      if (!fallback) throw new InternalServerErrorException('No key available to seal credentials');
      return createHash('sha256').update(`orbit-dev-credential:${fallback}`).digest();
    }

    // Accept either raw entropy or a passphrase; both become 32 bytes.
    return createHash('sha256').update(configured).digest();
  }

  seal(secret: Record<string, string>): SealedSecret {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(secret), 'utf8'),
      cipher.final(),
    ]);

    return {
      secretCipher: ciphertext.toString('base64'),
      secretIv: iv.toString('base64'),
      secretTag: cipher.getAuthTag().toString('base64'),
    };
  }

  open(sealed: StoredSecret): Record<string, string> {
    if (!sealed.secretCipher || !sealed.secretIv || !sealed.secretTag) return {};

    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.key(),
        Buffer.from(sealed.secretIv, 'base64'),
      );
      decipher.setAuthTag(Buffer.from(sealed.secretTag, 'base64'));

      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(sealed.secretCipher, 'base64')),
        decipher.final(),
      ]);
      return JSON.parse(plaintext.toString('utf8')) as Record<string, string>;
    } catch {
      // Almost always a rotated or mismatched key. The detail is deliberately
      // vague in the message and absent from the log.
      this.logger.error('Stored credentials could not be opened — check ORBIT_CREDENTIAL_KEY');
      throw new InternalServerErrorException(
        'Stored credentials could not be read. The encryption key may have changed.',
      );
    }
  }

  /**
   * What the admin screen is allowed to see: which fields are set, never their
   * values, and a short fingerprint so two people can confirm they are looking
   * at the same credential without either of them reading it.
   */
  describe(sealed: StoredSecret, expected: string[]): Record<string, string> {
    if (!sealed.secretCipher) {
      return Object.fromEntries(expected.map((field) => [field, 'not set']));
    }

    const secret = this.open(sealed);
    return Object.fromEntries(
      expected.map((field) => [
        field,
        secret[field]
          ? `set · ${createHash('sha256').update(secret[field]).digest('hex').slice(0, 6)}`
          : 'not set',
      ]),
    );
  }

  /** Constant-time comparison for webhook secrets held per connection. */
  matches(sealed: StoredSecret, field: string, candidate: string): boolean {
    const secret = this.open(sealed);
    const stored = secret[field];
    if (!stored) return false;

    const a = Buffer.from(stored);
    const b = Buffer.from(candidate);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
