import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CampaignStatus, Channel } from '@prisma/client';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { CampaignsService } from './campaigns.service';
import { CreateCampaignDto, UpdateCampaignDto } from './dto/campaign.dto';

@ApiTags('campaigns')
@ApiBearerAuth()
@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get()
  @RequirePermissions('campaigns.read')
  @ApiOperation({ summary: 'Campaigns with their send statistics' })
  list(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: CampaignStatus,
    @Query('projectId') projectId?: string,
    @Query('channel') channel?: Channel,
  ) {
    return this.campaigns.list(user, { status, projectId, channel });
  }

  @Get(':id')
  @RequirePermissions('campaigns.read')
  @ApiOperation({ summary: 'One campaign with recent sends' })
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.campaigns.get(user, id);
  }

  @Get(':id/audience')
  @RequirePermissions('campaigns.read')
  @ApiOperation({
    summary: 'Who this campaign would reach, and why anyone would be dropped',
  })
  audience(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.campaigns.audience(user, id);
  }

  @Post()
  @RequirePermissions('campaigns.manage')
  @ApiOperation({ summary: 'Create a campaign' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCampaignDto) {
    return this.campaigns.create(user, dto);
  }

  @Patch(':id')
  @RequirePermissions('campaigns.manage')
  @ApiOperation({ summary: 'Edit a campaign that has not started' })
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateCampaignDto) {
    return this.campaigns.update(user, id, dto);
  }

  @Post(':id/send')
  @HttpCode(200)
  @RequirePermissions('comms.send.bulk')
  @ApiOperation({
    summary: 'Send the campaign',
    description:
      'confirmCount must equal the sendable audience the user was shown. If the audience has ' +
      'changed since, the send is refused rather than reaching people nobody approved.',
  })
  send(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body('confirmCount') confirmCount: number,
    @Body('limit') limit?: number,
  ) {
    return this.campaigns.send(user, id, { confirmCount, limit });
  }

  @Post(':id/pause')
  @HttpCode(200)
  @RequirePermissions('campaigns.manage')
  @ApiOperation({ summary: 'Pause a scheduled or running campaign' })
  pause(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.campaigns.pause(user, id);
  }

  @Delete(':id')
  @RequirePermissions('campaigns.manage')
  @ApiOperation({ summary: 'Delete a campaign that has never sent' })
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.campaigns.remove(user, id);
  }
}
