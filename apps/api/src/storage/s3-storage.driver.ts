import { Injectable, NotFoundException } from '@nestjs/common';
import { IntegrationError } from '../common/errors/integration.error';
import { FileStorageDriver } from './storage.service';

/** The slice of the AWS SDK this driver uses. */
interface S3Sdk {
  S3Client: new (config: Record<string, unknown>) => { send: (command: unknown) => Promise<unknown> };
  PutObjectCommand: new (input: Record<string, unknown>) => unknown;
  GetObjectCommand: new (input: Record<string, unknown>) => unknown;
  DeleteObjectCommand: new (input: Record<string, unknown>) => unknown;
}


/**
 * S3-compatible object storage — AWS S3, Cloudflare R2, MinIO, DigitalOcean
 * Spaces. Anything that speaks the S3 API and accepts a custom endpoint.
 *
 * The SDK is imported on first use rather than at module load, so a deployment
 * running on local disk never pays for it and never has to install it. That is
 * also why `@aws-sdk/client-s3` is an optional dependency: choosing
 * STORAGE_DRIVER=s3 without installing it fails immediately, with a message
 * that says what to run.
 *
 * Signing is left to the SDK deliberately. A hand-rolled SigV4 is ~150 lines
 * that are wrong in a way nobody notices until a request with an unusual header
 * or a non-ASCII key fails in production.
 */
@Injectable()
export class S3StorageDriver extends FileStorageDriver {
  private client: unknown;

  private config() {
    const bucket = process.env.STORAGE_S3_BUCKET;
    if (!bucket) throw new Error('STORAGE_S3_BUCKET is required when STORAGE_DRIVER=s3');
    return {
      bucket,
      region: process.env.STORAGE_S3_REGION ?? 'us-east-1',
      endpoint: process.env.STORAGE_S3_ENDPOINT || undefined,
      accessKeyId: process.env.STORAGE_S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.STORAGE_S3_SECRET_ACCESS_KEY,
    };
  }

  /**
   * The specifier is held in a variable so TypeScript does not try to resolve
   * a package that a local-disk deployment has no reason to install. The shape
   * we need is narrow and stable, so it is declared here rather than pulled in
   * as a type-only dependency.
   */
  private async sdk(): Promise<S3Sdk> {
    const specifier = '@aws-sdk/client-s3';
    try {
      return (await import(specifier)) as S3Sdk;
    } catch {
      throw new Error(
        'STORAGE_DRIVER=s3 needs the S3 client. Run: npm install @aws-sdk/client-s3 --workspace apps/api',
      );
    }
  }

  private async getClient() {
    if (this.client) return this.client as { send: (command: unknown) => Promise<unknown> };

    const { S3Client } = await this.sdk();
    const config = this.config();

    this.client = new S3Client({
      region: config.region,
      ...(config.endpoint
        ? {
            endpoint: config.endpoint,
            // Non-AWS providers serve buckets on a path rather than a
            // subdomain; without this the request goes to the wrong host.
            forcePathStyle: true,
          }
        : {}),
      ...(config.accessKeyId && config.secretAccessKey
        ? {
            credentials: {
              accessKeyId: config.accessKeyId,
              secretAccessKey: config.secretAccessKey,
            },
          }
        : {}),
    });

    return this.client as { send: (command: unknown) => Promise<unknown> };
  }

  async put(key: string, buffer: Buffer, mimeType: string): Promise<void> {
    const { PutObjectCommand } = await this.sdk();
    const client = await this.getClient();

    try {
      await client.send(
        new PutObjectCommand({
          Bucket: this.config().bucket,
          Key: key,
          Body: buffer,
          ContentType: mimeType,
          // Attachments are served through the API, which checks the tenant
          // first. Nothing here should be readable straight from the bucket.
          ACL: 'private',
        }),
      );
    } catch (cause) {
      throw new IntegrationError('STORAGE', 'STORAGE_WRITE_FAILED', 'Could not store that file', {
        cause,
      });
    }
  }

  async get(key: string): Promise<Buffer> {
    const { GetObjectCommand } = await this.sdk();
    const client = await this.getClient();

    try {
      const response = (await client.send(
        new GetObjectCommand({ Bucket: this.config().bucket, Key: key }),
      )) as { Body?: { transformToByteArray?: () => Promise<Uint8Array> } };

      const bytes = await response.Body?.transformToByteArray?.();
      if (!bytes) throw new NotFoundException('That file is no longer in storage');
      return Buffer.from(bytes);
    } catch (cause) {
      if (cause instanceof NotFoundException) throw cause;
      const name = (cause as { name?: string })?.name;
      if (name === 'NoSuchKey' || name === 'NotFound') {
        throw new NotFoundException('That file is no longer in storage');
      }
      throw new IntegrationError('STORAGE', 'STORAGE_READ_FAILED', 'Could not read that file', {
        cause,
      });
    }
  }

  async delete(key: string): Promise<void> {
    const { DeleteObjectCommand } = await this.sdk();
    const client = await this.getClient();

    try {
      await client.send(new DeleteObjectCommand({ Bucket: this.config().bucket, Key: key }));
    } catch {
      // Already gone is the desired end state.
    }
  }

  describe(): string {
    const config = this.config();
    return `S3-compatible bucket "${config.bucket}" in ${config.region}${
      config.endpoint ? ` via ${config.endpoint}` : ''
    }`;
  }
}
