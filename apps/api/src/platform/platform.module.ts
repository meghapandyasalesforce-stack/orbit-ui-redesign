import { Global, Module } from '@nestjs/common';
import { ActivityService } from './activity.service';
import { AuditService } from './audit.service';
import { NotificationsService } from './notifications.service';

/**
 * Cross-cutting services every feature module writes to. Global because the
 * alternative — importing this into a dozen modules — adds nothing.
 */
@Global()
@Module({
  providers: [ActivityService, NotificationsService, AuditService],
  exports: [ActivityService, NotificationsService, AuditService],
})
export class PlatformModule {}
