import { Global, Logger, Module } from '@nestjs/common';
import { LocalStorageDriver } from './local-storage.driver';
import { S3StorageDriver } from './s3-storage.driver';
import { FileStorageDriver, StorageService } from './storage.service';

/**
 * The driver is picked once, at boot, from STORAGE_DRIVER. Anything other than
 * "s3" means local disk — an unrecognised value falls back rather than failing,
 * but says so loudly, because silently writing to the wrong place is worse than
 * either outcome.
 */
@Global()
@Module({
  providers: [
    LocalStorageDriver,
    S3StorageDriver,
    {
      provide: FileStorageDriver,
      inject: [LocalStorageDriver, S3StorageDriver],
      useFactory: (local: LocalStorageDriver, s3: S3StorageDriver): FileStorageDriver => {
        const configured = (process.env.STORAGE_DRIVER ?? 'local').toLowerCase();
        const logger = new Logger('Storage');

        if (configured === 's3') {
          logger.log(`Attachments: ${s3.describe()}`);
          return s3;
        }
        if (configured !== 'local') {
          logger.warn(`STORAGE_DRIVER="${configured}" is not recognised — using local disk`);
        }
        logger.log(`Attachments: ${local.describe()}`);
        return local;
      },
    },
    StorageService,
  ],
  exports: [StorageService],
})
export class StorageModule {}
