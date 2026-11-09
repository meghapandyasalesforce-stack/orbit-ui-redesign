import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { SprintState } from '@prisma/client';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { CreateSprintDto } from './dto/create-sprint.dto';
import { UpdateSprintDto } from './dto/update-sprint.dto';
import { SprintsService } from './sprints.service';

@ApiTags('sprints')
@ApiBearerAuth()
@Controller('sprints')
export class SprintsController {
  constructor(private readonly sprints: SprintsService) {}

  @Get()
  @RequirePermissions('sprints.read')
  @ApiOperation({ summary: 'List sprints with points committed, completed and remaining' })
  list(
    @CurrentUser() user: AuthUser,
    @Query('projectId') projectId?: string,
    @Query('state') state?: SprintState,
  ) {
    return this.sprints.list(user, projectId, state);
  }

  @Get(':id')
  @RequirePermissions('sprints.read')
  @ApiOperation({ summary: 'One sprint with its progress' })
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.sprints.get(user, id);
  }

  @Get(':id/burndown')
  @RequirePermissions('sprints.read')
  @ApiOperation({ summary: 'Burndown series: ideal line and actual remaining points' })
  burndown(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.sprints.burndown(user, id);
  }

  @Post()
  @RequirePermissions('sprints.manage')
  @ApiOperation({ summary: 'Create a sprint' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateSprintDto) {
    return this.sprints.create(user, dto);
  }

  @Patch(':id')
  @RequirePermissions('sprints.manage')
  @ApiOperation({ summary: 'Rename a sprint or change its goal and dates' })
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateSprintDto) {
    return this.sprints.update(user, id, dto);
  }

  @Post(':id/start')
  @RequirePermissions('sprints.manage')
  @ApiOperation({ summary: 'Start the sprint and freeze its commitment' })
  start(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.sprints.start(user, id);
  }

  @Post(':id/complete')
  @RequirePermissions('sprints.manage')
  @ApiOperation({ summary: 'Complete the sprint, moving unfinished work on' })
  complete(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body('moveToSprintId') moveToSprintId?: string,
  ) {
    return this.sprints.complete(user, id, moveToSprintId);
  }

  @Delete(':id')
  @RequirePermissions('sprints.manage')
  @ApiOperation({ summary: 'Delete a sprint and return its issues to the backlog' })
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.sprints.remove(user, id);
  }
}
