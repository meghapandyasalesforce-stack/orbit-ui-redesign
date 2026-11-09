import { Module } from '@nestjs/common';
import { ContactRepository } from './contact.repository';
import { ContactsController } from './contacts.controller';
import { ContactsService } from './contacts.service';

@Module({
  controllers: [ContactsController],
  providers: [ContactsService, ContactRepository],
  exports: [ContactsService, ContactRepository],
})
export class ContactsModule {}
