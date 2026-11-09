import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { DashboardService, RangeKey } from './dashboard.service';

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @RequirePermissions('reports.read')
  @ApiQuery({ name: 'range', required: false, enum: ['today', '7d', '30d', '90d', 'custom'] })
  @ApiOperation({ summary: 'Headline counters for work and both channels' })
  summary(
    @CurrentUser() user: AuthUser,
    @Query('range') range?: RangeKey,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('projectId') projectId?: string,
  ) {
    return this.dashboard.summary(user, { range, from, to, projectId });
  }

  @Get('trends')
  @RequirePermissions('reports.read')
  @ApiOperation({ summary: 'Daily series: tasks created and completed, messages per channel' })
  trends(
    @CurrentUser() user: AuthUser,
    @Query('range') range?: RangeKey,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('projectId') projectId?: string,
  ) {
    return this.dashboard.trends(user, { range, from, to, projectId });
  }

  @Get('breakdown')
  @RequirePermissions('reports.read')
  @ApiOperation({ summary: 'Where the work sits: by status, by project, by person' })
  breakdown(
    @CurrentUser() user: AuthUser,
    @Query('range') range?: RangeKey,
    @Query('projectId') projectId?: string,
  ) {
    return this.dashboard.breakdown(user, { range, projectId });
  }
}
