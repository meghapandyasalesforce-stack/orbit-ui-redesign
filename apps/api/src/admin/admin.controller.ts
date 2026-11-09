import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { PaginationQuery } from '../common/lib/pagination';
import { AuthUser } from '../common/types/auth-user';
import { AdminService } from './admin.service';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('organization')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'Organisation settings and record counts' })
  organization(@CurrentUser() user: AuthUser) {
    return this.admin.organization(user);
  }

  @Patch('organization')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'Rename the workspace or change its timezone' })
  updateOrganization(
    @CurrentUser() user: AuthUser,
    @Body() body: { name?: string; timezone?: string; setupStep?: number },
  ) {
    return this.admin.updateOrganization(user, body);
  }

  @Get('setup')
  @ApiOperation({ summary: 'First-run wizard state: what is configured and what is not' })
  setup(@CurrentUser() user: AuthUser) {
    return this.admin.setupState(user);
  }

  @Get('integrations')
  @RequirePermissions('integrations.manage')
  @ApiOperation({
    summary: 'Integration settings',
    description: 'Secrets are reported as configured or not set, never returned.',
  })
  integrations(@CurrentUser() user: AuthUser) {
    return this.admin.integrations(user);
  }

  @Patch('integrations/:provider')
  @RequirePermissions('integrations.manage')
  @ApiOperation({ summary: 'Update non-secret integration configuration' })
  updateIntegration(
    @CurrentUser() user: AuthUser,
    @Param('provider') provider: IntegrationProvider,
    @Body() body: { config?: Record<string, unknown>; isEnabled?: boolean; mockMode?: boolean },
  ) {
    return this.admin.updateIntegration(user, provider, body);
  }

  @Post('integrations/sfmc/test')
  @HttpCode(200)
  @RequirePermissions('integrations.manage')
  @ApiOperation({
    summary: 'Test one Marketing Cloud tenant',
    description:
      'Without connectionId, tests the workspace credentials. With one, tests that client org: ' +
      'authentication, REST, Data Extensions and email capability.',
  })
  testSfmc(@CurrentUser() user: AuthUser) {
    // No connectionId: a workspace admin can only test the workspace's own
    // credentials, never a client org they were never meant to see.
    return this.admin.testSfmc(user);
  }

  @Post('integrations/whatsapp/test')
  @HttpCode(200)
  @RequirePermissions('integrations.manage')
  @ApiOperation({ summary: 'Test WhatsApp: credentials, number, business account, templates' })
  testWhatsApp(@CurrentUser() user: AuthUser) {
    return this.admin.testWhatsApp(user);
  }

  @Post('integrations/sfmc/provision')
  @HttpCode(200)
  @RequirePermissions('integrations.manage')
  @ApiOperation({ summary: 'Create any missing Data Extension in the workspace tenant' })
  provision(@CurrentUser() user: AuthUser) {
    return this.admin.provisionDataExtensions(user);
  }

  @Post('integrations/sfmc/resync-contacts')
  @HttpCode(200)
  @RequirePermissions('integrations.manage')
  @ApiOperation({ summary: 'Re-push every contact to Marketing Cloud' })
  resync(@CurrentUser() user: AuthUser) {
    return this.admin.resyncContacts(user);
  }

  @Get('audit')
  @RequirePermissions('audit.read')
  @ApiOperation({ summary: 'Audit log: who changed what, when' })
  audit(
    @CurrentUser() user: AuthUser,
    @Query() pagination: PaginationQuery,
    @Query('entityType') entityType?: string,
    @Query('entityId') entityId?: string,
    @Query('actorId') actorId?: string,
    @Query('action') action?: string,
  ) {
    return this.admin.auditLog(user, { entityType, entityId, actorId, action }, pagination);
  }
}
