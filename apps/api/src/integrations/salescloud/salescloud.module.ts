import { Global, Module } from '@nestjs/common';
import { SalesCloudClient } from './salescloud.client';
import { SalesCloudCredentialResolver } from './salescloud-credentials';
import { SalesCloudRecordsService } from './salescloud-records.service';

/** The Sales Cloud boundary, mirroring the SFMC one. */
@Global()
@Module({
  providers: [SalesCloudClient, SalesCloudCredentialResolver, SalesCloudRecordsService],
  exports: [SalesCloudClient, SalesCloudCredentialResolver, SalesCloudRecordsService],
})
export class SalesCloudModule {}
