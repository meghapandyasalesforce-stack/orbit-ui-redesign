import { Global, Module } from '@nestjs/common';
import { SfmcAuthService } from './sfmc-auth.service';
import { SfmcClient } from './sfmc.client';
import { SfmcCredentialResolver } from './sfmc-credentials';
import { SfmcConnectionService } from './sfmc-connection.service';
import { SfmcContentService } from './sfmc-content.service';
import { SfmcDataExtensionService } from './sfmc-data-extension.service';
import { SfmcEmailService } from './sfmc-email.service';
import { SfmcMock } from './sfmc.mock';
import { SfmcSoapClient } from './sfmc-soap.client';
import { SfmcTrackingService } from './sfmc-tracking.service';
import { SsjsEndpointGenerator } from './ssjs-endpoint.generator';

/**
 * The Marketing Cloud boundary. Nothing outside this folder knows what an
 * access token, a Data Extension key or a send definition is.
 */
@Global()
@Module({
  providers: [
    SfmcMock,
    SfmcAuthService,
    SfmcCredentialResolver,
    SfmcClient,
    SfmcSoapClient,
    SfmcDataExtensionService,
    SfmcEmailService,
    SfmcTrackingService,
    SfmcContentService,
    SfmcConnectionService,
    SsjsEndpointGenerator,
  ],
  exports: [
    SfmcMock,
    SfmcAuthService,
    SfmcCredentialResolver,
    SfmcDataExtensionService,
    SfmcEmailService,
    SfmcTrackingService,
    SfmcContentService,
    SfmcConnectionService,
    SsjsEndpointGenerator,
  ],
})
export class SfmcModule {}
