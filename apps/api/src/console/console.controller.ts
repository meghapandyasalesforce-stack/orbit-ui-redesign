import { Body, Controller, Delete, Get, Headers, HttpCode, Ip, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ConnectionProvider, DataResidency, PlanTier, UserRole } from '@prisma/client';
import { ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator';
import { ConsoleAuthService, OperatorIdentity } from './console-auth.service';
import { ConsoleGuard } from './console.guard';
import { ConsoleRoute } from './console-route.decorator';
import { ConsoleService } from './console.service';
import { CurrentOperator } from './current-operator.decorator';
import { OperatorAdminService } from './operator-admin.service';
import { TenantAdminService } from './tenant-admin.service';

const LOGIN_THROTTLE = { global: { ttl: 60_000, limit: 5 } };

/**
 * The operator control plane.
 *
 * Every route is guarded by the console audience, so a workspace token — of any
 * role — is refused. Excluded from the public API docs: the tenant-facing
 * OpenAPI page should not advertise the surface that manages every client.
 */
@ApiTags('console')
@ApiExcludeController()
@Controller('console')
@ConsoleRoute()
@UseGuards(ConsoleGuard)
export class ConsoleController {
  constructor(
    private readonly auth: ConsoleAuthService,
    private readonly console: ConsoleService,
    private readonly tenants_: TenantAdminService,
    private readonly operators: OperatorAdminService,
  ) {}

  @Public()
  @Throttle(LOGIN_THROTTLE)
  @Post('auth/login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Operator sign in' })
  login(
    @Body() body: { email: string; password: string },
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.auth.login(body.email, body.password, { ip, userAgent });
  }

  @Public()
  @Throttle(LOGIN_THROTTLE)
  @Post('auth/refresh')
  @HttpCode(200)
  refresh(
    @Body() body: { refreshToken: string },
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.auth.refresh(body.refreshToken, { ip, userAgent });
  }

  @Public()
  @Post('auth/logout')
  @HttpCode(200)
  logout(@Body() body: { refreshToken: string }) {
    return this.auth.logout(body.refreshToken);
  }

  @Get('me')
  me(@CurrentOperator() operator: OperatorIdentity) {
    return operator;
  }

  // ------------------------------------------------------ tenant lifecycle

  @Post('tenants')
  @ApiOperation({ summary: 'Create a workspace with its first admin and default board columns' })
  createTenant(
    @CurrentOperator() operator: OperatorIdentity,
    @Body()
    body: {
      name: string;
      slug: string;
      timezone?: string;
      plan?: PlanTier;
      adminName: string;
      adminEmail: string;
    },
  ) {
    return this.tenants_.createTenant(operator, body);
  }

  @Patch('tenants/:organizationId')
  @ApiOperation({ summary: 'Rename, change plan, adjust seat limits or leave an operator note' })
  updateTenant(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Body()
    body: {
      name?: string;
      timezone?: string;
      plan?: PlanTier;
      maxAdmins?: number;
      maxUsers?: number | null;
      maxProjects?: number | null;
      operatorNotes?: string;
    },
  ) {
    return this.tenants_.updateTenant(operator, organizationId, body);
  }

  @Post('tenants/:organizationId/active')
  @HttpCode(200)
  @ApiOperation({ summary: 'Suspend or reactivate a workspace; suspension ends every session now' })
  setActive(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Body() body: { isActive: boolean; reason?: string },
  ) {
    return this.tenants_.setActive(operator, organizationId, body.isActive, body.reason);
  }

  // --------------------------------------------------------- tenant people

  @Get('tenants/:organizationId/users')
  @ApiOperation({ summary: 'Workspace users and seat usage against the plan' })
  users(@Param('organizationId') organizationId: string) {
    return this.tenants_.listUsers(organizationId);
  }

  @Post('tenants/:organizationId/users')
  @ApiOperation({ summary: 'Create a workspace user; admin seats are capped by the plan' })
  createUser(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Body() body: { name: string; email: string; role: UserRole; title?: string },
  ) {
    return this.tenants_.createUser(operator, organizationId, body);
  }

  @Post('tenants/:organizationId/users/:userId/reset-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reset a password and end that user’s sessions' })
  resetUserPassword(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Param('userId') userId: string,
  ) {
    return this.tenants_.resetPassword(operator, organizationId, userId);
  }

  @Post('tenants/:organizationId/users/:userId/active')
  @HttpCode(200)
  @ApiOperation({ summary: 'Activate or deactivate a workspace user' })
  setUserActive(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Param('userId') userId: string,
    @Body() body: { isActive: boolean },
  ) {
    return this.tenants_.setUserActive(operator, organizationId, userId, body.isActive);
  }

  @Post('tenants/:organizationId/projects')
  @ApiOperation({ summary: 'Create a project inside a workspace' })
  createProject(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Body() body: { key: string; name: string; description?: string; leadId?: string },
  ) {
    return this.tenants_.createProject(operator, organizationId, body);
  }

  @Post('tenants/:organizationId/support-access')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Open a 15-minute read-only session inside a workspace',
    description: 'Requires a reason, which is written to that customer’s own audit log.',
  })
  supportAccess(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Body() body: { reason: string },
  ) {
    return this.operators.supportAccess(operator, organizationId, body.reason);
  }

  // ------------------------------------------------------ operator accounts

  @Get('operators')
  @ApiOperation({ summary: 'Console accounts' })
  listOperators() {
    return this.operators.list();
  }

  @Post('operators')
  @ApiOperation({ summary: 'Create a console account (owners only)' })
  createOperator(
    @CurrentOperator() operator: OperatorIdentity,
    @Body() body: { name: string; email: string; isOwner?: boolean },
  ) {
    return this.operators.create(operator, body);
  }

  @Post('operators/:id/active')
  @HttpCode(200)
  @ApiOperation({ summary: 'Enable or disable a console account (owners only)' })
  setOperatorActive(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('id') id: string,
    @Body() body: { isActive: boolean },
  ) {
    return this.operators.setActive(operator, id, body.isActive);
  }

  @Post('operators/:id/reset-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reset another operator’s password (owners only)' })
  resetOperatorPassword(@CurrentOperator() operator: OperatorIdentity, @Param('id') id: string) {
    return this.operators.resetPassword(operator, id);
  }

  @Post('auth/change-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Change your own console password' })
  changePassword(
    @CurrentOperator() operator: OperatorIdentity,
    @Body() body: { currentPassword: string; newPassword: string },
  ) {
    return this.operators.changeOwnPassword(operator, body.currentPassword, body.newPassword);
  }

  @Get('tenants')
  @ApiOperation({ summary: 'Every workspace, with its client orgs and anything needing attention' })
  tenants() {
    return this.console.tenants();
  }

  @Get('tenants/:organizationId')
  @ApiOperation({ summary: 'One workspace: projects, storage and connections' })
  tenant(@Param('organizationId') organizationId: string) {
    return this.console.tenant(organizationId);
  }

  @Post('tenants/:organizationId/connections')
  @ApiOperation({ summary: 'Connect a client Salesforce org for this workspace' })
  createConnection(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Body()
    body: {
      name: string;
      provider: ConnectionProvider;
      config?: Record<string, unknown>;
      secrets?: Record<string, string>;
    },
  ) {
    return this.console.createConnection(operator, organizationId, body);
  }

  @Patch('tenants/:organizationId/connections/:id')
  @ApiOperation({ summary: 'Update endpoints or rotate credentials' })
  updateConnection(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      config?: Record<string, unknown>;
      secrets?: Record<string, string>;
      isDisabled?: boolean;
    },
  ) {
    return this.console.updateConnection(operator, organizationId, id, body);
  }

  @Delete('tenants/:organizationId/connections/:id')
  @ApiOperation({ summary: 'Remove a client org no project uses' })
  removeConnection(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
  ) {
    return this.console.removeConnection(operator, organizationId, id);
  }

  @Post('tenants/:organizationId/connections/:id/test')
  @HttpCode(200)
  @ApiOperation({ summary: 'Test one client org' })
  testConnection(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
  ) {
    return this.console.testConnection(operator, organizationId, id);
  }

  @Post('tenants/:organizationId/connections/:id/provision')
  @HttpCode(200)
  @ApiOperation({ summary: 'Create the Data Extensions in that client org' })
  provision(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
  ) {
    return this.console.provision(operator, organizationId, id);
  }

  @Get('tenants/:organizationId/connections/:id/ssjs')
  @ApiOperation({
    summary: 'Generate the SSJS CloudPage that reads this client’s Data Extensions',
    description:
      'Reads through the page do not spend the tenant’s REST API limit. The shared secret is ' +
      'returned once; the page stores only its hash.',
  })
  ssjs(@Param('organizationId') organizationId: string, @Param('id') id: string) {
    return this.console.ssjsEndpoint(organizationId, id);
  }

  @Patch('tenants/:organizationId/projects/:projectId/residency')
  @ApiOperation({
    summary: 'Decide where a project stores its data',
    description: 'SFMC, Sales Cloud, or Orbit’s own backend. Operator-only, by design.',
  })
  setResidency(
    @CurrentOperator() operator: OperatorIdentity,
    @Param('organizationId') organizationId: string,
    @Param('projectId') projectId: string,
    @Body() body: { dataResidency: DataResidency; connectionId?: string },
  ) {
    return this.console.setResidency(operator, organizationId, projectId, body);
  }

  @Post('health-sweep')
  @HttpCode(200)
  @ApiOperation({ summary: 'Test every client org across every workspace' })
  healthSweep() {
    return this.console.healthSweep();
  }

  @Get('audit')
  @ApiOperation({ summary: 'Audit across every workspace' })
  audit(
    @Query('organizationId') organizationId?: string,
    @Query('action') action?: string,
  ) {
    return this.console.audit({ organizationId, action });
  }
}
