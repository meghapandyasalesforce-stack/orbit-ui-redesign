import { Global, Module } from '@nestjs/common';
import { MetaWhatsAppProvider } from './meta-whatsapp.provider';
import { WhatsAppProvider } from './whatsapp.provider';

/**
 * Meta is bound to the abstract provider, so every caller depends on the
 * interface and a change of BSP is a change of one line here.
 */
@Global()
@Module({
  providers: [MetaWhatsAppProvider, { provide: WhatsAppProvider, useExisting: MetaWhatsAppProvider }],
  exports: [WhatsAppProvider, MetaWhatsAppProvider],
})
export class WhatsAppModule {}
