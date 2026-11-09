import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [ContactsModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
