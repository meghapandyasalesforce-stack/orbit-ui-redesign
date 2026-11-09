import { Controller, Get, Header, Param, Query, Res } from '@nestjs/common';
import { Channel } from '@prisma/client';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { RangeKey } from '../dashboard/dashboard.service';
import { ReportsService } from './reports.service';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('project-progress')
  @RequirePermissions('reports.read')
  @ApiOperation({ summary: 'Completion, overdue count and points per project' })
  projects(@CurrentUser() user: AuthUser) {
    return this.reports.projectProgress(user);
  }

  @Get('task-performance')
  @RequirePermissions('reports.read')
  @ApiOperation({ summary: 'Cycle time for the tasks completed in this window' })
  tasks(
    @CurrentUser() user: AuthUser,
    @Query('range') range?: RangeKey,
    @Query('projectId') projectId?: string,
  ) {
    return this.reports.taskPerformance(user, { range, projectId });
  }

  @Get('team-performance')
  @RequirePermissions('reports.read')
  @ApiOperation({ summary: 'Workload, completions and messages sent per person' })
  team(@CurrentUser() user: AuthUser, @Query('range') range?: RangeKey) {
    return this.reports.teamPerformance(user, { range });
  }

  @Get('channel/:channel')
  @RequirePermissions('reports.read')
  @ApiOperation({ summary: 'Delivery and engagement for one channel, broken down by template' })
  channel(
    @CurrentUser() user: AuthUser,
    @Param('channel') channel: Channel,
    @Query('range') range?: RangeKey,
    @Query('projectId') projectId?: string,
  ) {
    return this.reports.channelPerformance(user, channel, { range, projectId });
  }

  @Get('campaigns')
  @RequirePermissions('reports.read')
  @ApiOperation({ summary: 'Per-campaign delivery and engagement' })
  campaigns(@CurrentUser() user: AuthUser, @Query('range') range?: RangeKey) {
    return this.reports.campaignPerformance(user, { range });
  }

  @Get('export/:report')
  @RequirePermissions('reports.export')
  @Header('Content-Type', 'text/csv')
  @ApiOperation({
    summary: 'Export a report as CSV',
    description: 'report is one of: project-progress, task-performance, team-performance, campaigns, email, whatsapp',
  })
  async export(
    @CurrentUser() user: AuthUser,
    @Param('report') report: string,
    @Res({ passthrough: true }) response: Response,
    @Query('range') range?: RangeKey,
    @Query('projectId') projectId?: string,
  ) {
    const rows = await this.rowsFor(user, report, { range, projectId });
    response.setHeader('Content-Disposition', `attachment; filename="${report}.csv"`);
    return this.reports.toCsv(rows);
  }

  private async rowsFor(
    user: AuthUser,
    report: string,
    input: { range?: RangeKey; projectId?: string },
  ): Promise<Record<string, unknown>[]> {
    switch (report) {
      case 'project-progress':
        return this.reports.projectProgress(user);
      case 'task-performance':
        return (await this.reports.taskPerformance(user, input)).rows;
      case 'team-performance':
        return this.reports.teamPerformance(user, input);
      case 'campaigns':
        return this.reports.campaignPerformance(user, input);
      case 'email':
        return (await this.reports.channelPerformance(user, Channel.EMAIL, input)).byTemplate;
      case 'whatsapp':
        return (await this.reports.channelPerformance(user, Channel.WHATSAPP, input)).byTemplate;
      default:
        return [];
    }
  }
}
