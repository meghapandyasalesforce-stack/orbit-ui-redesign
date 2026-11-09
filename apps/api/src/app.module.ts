import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from './admin/admin.module';
import { AttachmentsModule } from './attachments/attachments.module';
import { AuthModule } from './auth/auth.module';
import { CommentsModule } from './comments/comments.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { CommunicationsModule } from './communications/communications.module';
import { ConnectionsModule } from './connections/connections.module';
import { ConsoleModule } from './console/console.module';
import { ContactsModule } from './contacts/contacts.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { DashboardModule } from './dashboard/dashboard.module';
import { SalesCloudModule } from './integrations/salescloud/salescloud.module';
import { SfmcModule } from './integrations/sfmc/sfmc.module';
import { WhatsAppModule } from './integrations/whatsapp/whatsapp.module';
import { HealthModule } from './health/health.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PlanModule } from './plan/plan.module';
import { PlatformModule } from './platform/platform.module';
import { PrismaModule } from './prisma/prisma.module';
import { StorageModule } from './storage/storage.module';
import { ProjectsModule } from './projects/projects.module';
import { ReportsModule } from './reports/reports.module';
import { SearchModule } from './search/search.module';
import { SprintsModule } from './sprints/sprints.module';
import { TasksModule } from './tasks/tasks.module';
import { TeamModule } from './team/team.module';
import { TemplatesModule } from './templates/templates.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { WorkflowModule } from './workflow/workflow.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ name: 'global', ttl: 60_000, limit: 300 }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    PlatformModule,
    ConnectionsModule,
    ConsoleModule,
    StorageModule,
    SfmcModule,
    SalesCloudModule,
    WhatsAppModule,
    AuthModule,
    ProjectsModule,
    TasksModule,
    PlanModule,
    SprintsModule,
    CommentsModule,
    AttachmentsModule,
    ContactsModule,
    TemplatesModule,
    CommunicationsModule,
    CampaignsModule,
    WebhooksModule,
    WorkflowModule,
    TeamModule,
    DashboardModule,
    ReportsModule,
    AdminModule,
    SearchModule,
    NotificationsModule,
    HealthModule,
  ],
  providers: [
    // Order matters: authenticate, then throttle, then authorise.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
  ],
})
export class AppModule {}
