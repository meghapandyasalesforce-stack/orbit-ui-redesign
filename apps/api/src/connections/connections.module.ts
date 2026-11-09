import { Global, Module } from '@nestjs/common';
import { ConnectionsService } from './connections.service';
import { CredentialVault } from './credential-vault.service';
import { StorageRouter } from './storage-router.service';

/**
 * Global because every repository needs to ask where a project's data goes.
 *
 * Deliberately exposes no controller. Client credentials and the choice of
 * storage backend are operator decisions, reachable only through /console —
 * a workspace admin managing their own team has no business seeing another
 * client's Salesforce keys.
 */
@Global()
@Module({
  providers: [CredentialVault, ConnectionsService, StorageRouter],
  exports: [CredentialVault, ConnectionsService, StorageRouter],
})
export class ConnectionsModule {}
