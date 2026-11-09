import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { extname } from 'node:path';

export interface StoredFile {
  key: string;
  size: number;
  mimeType: string;
  fileName: string;
}

export interface UploadInput {
  organizationId: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}

/**
 * What Orbit needs from a place to put files.
 *
 * The driver is chosen by STORAGE_DRIVER, so a laptop writes to disk and
 * production writes to object storage without any calling code changing. Large
 * files never go near a Data Extension: SFMC is not a filesystem, and a 20MB
 * base64 blob in a DE row is a bill and an outage waiting to happen.
 */
export abstract class FileStorageDriver {
  abstract put(key: string, buffer: Buffer, mimeType: string): Promise<void>;
  abstract get(key: string): Promise<Buffer>;
  abstract delete(key: string): Promise<void>;
  abstract describe(): string;
}

/**
 * Extensions that execute, or that browsers can be talked into executing.
 *
 * The check is on both extension and declared MIME type, because either can be
 * lied about independently — and a file called `invoice.pdf.html` served back to
 * a colleague is stored XSS against your own workspace.
 */
const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.com', '.msi', '.scr', '.ps1', '.sh', '.jar',
  '.app', '.deb', '.rpm', '.html', '.htm', '.xhtml', '.svg', '.js', '.mjs',
  '.vbs', '.hta', '.php', '.phtml',
]);

const BLOCKED_MIME_PREFIXES = ['text/html', 'application/x-msdownload', 'application/x-sh'];

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  constructor(private readonly driver: FileStorageDriver) {}

  get maxBytes(): number {
    return Number(process.env.STORAGE_MAX_FILE_MB ?? 25) * 1024 * 1024;
  }

  describe(): string {
    return this.driver.describe();
  }

  async upload(input: UploadInput): Promise<StoredFile> {
    this.validate(input);

    // The key is opaque and tenant-prefixed: an attacker who guesses one id
    // cannot walk to the next file, and nothing about the original filename
    // reaches the filesystem path.
    const key = [
      input.organizationId,
      new Date().toISOString().slice(0, 7),
      `${randomUUID()}${extname(input.fileName).toLowerCase()}`,
    ].join('/');

    await this.driver.put(key, input.buffer, input.mimeType);

    this.logger.log(
      JSON.stringify({
        event: 'file.stored',
        orgId: input.organizationId,
        bytes: input.buffer.length,
        mimeType: input.mimeType,
        // The name can carry customer information, so only its shape is logged.
        checksum: createHash('sha256').update(input.buffer).digest('hex').slice(0, 12),
      }),
    );

    return {
      key,
      size: input.buffer.length,
      mimeType: input.mimeType,
      fileName: this.safeName(input.fileName),
    };
  }

  async download(key: string): Promise<Buffer> {
    return this.driver.get(key);
  }

  async remove(key: string): Promise<void> {
    await this.driver.delete(key);
  }

  private validate(input: UploadInput): void {
    if (input.buffer.length === 0) throw new BadRequestException('That file is empty');

    if (input.buffer.length > this.maxBytes) {
      throw new BadRequestException(
        `That file is ${(input.buffer.length / 1024 / 1024).toFixed(1)}MB; the limit is ${
          this.maxBytes / 1024 / 1024
        }MB`,
      );
    }

    const extension = extname(input.fileName).toLowerCase();
    if (BLOCKED_EXTENSIONS.has(extension)) {
      throw new BadRequestException(`${extension} files cannot be attached`);
    }
    if (BLOCKED_MIME_PREFIXES.some((prefix) => input.mimeType.startsWith(prefix))) {
      throw new BadRequestException(`${input.mimeType} files cannot be attached`);
    }
  }

  /** Strips path separators and control characters out of a display name. */
  private safeName(fileName: string): string {
    return fileName
      .replace(/[\\/]/g, '_')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .slice(0, 200)
      .trim();
  }
}
