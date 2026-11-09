import { Module } from '@nestjs/common';
import { TemplatesModule } from '../templates/templates.module';
import { CommunicationRepository } from './communication.repository';
import { CommunicationsController } from './communications.controller';
import { CommunicationsScheduler } from './communications.scheduler';
import { CommunicationsService } from './communications.service';
import { ConversationsController } from './conversations.controller';
import { ConversationsService } from './conversations.service';

@Module({
  imports: [TemplatesModule],
  controllers: [CommunicationsController, ConversationsController],
  providers: [
    CommunicationsService,
    ConversationsService,
    CommunicationRepository,
    CommunicationsScheduler,
  ],
  exports: [CommunicationsService, ConversationsService, CommunicationRepository],
})
export class CommunicationsModule {}
