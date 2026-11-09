import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { AddDependencyDto, CreatePlanItemDto, UpdatePlanItemDto } from './dto/plan.dto';
import { PlanService } from './plan.service';

@ApiTags('flight-plan')
@ApiBearerAuth()
@Controller('plan')
export class PlanController {
  constructor(private readonly plan: PlanService) {}

  @Get(':projectId')
  @RequirePermissions('tasks.read')
  @ApiOperation({
    summary: 'The flight plan for a project',
    description:
      'Every task with its schedule, baseline, duration, dependencies and slippage, plus the ' +
      'window the chart should draw. Tasks appear here automatically — a plan row is a task.',
  })
  get(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Query('includeDone') includeDone?: string,
  ) {
    return this.plan.forProject(user, projectId, { includeDone: includeDone !== 'false' });
  }

  @Post('items')
  @RequirePermissions('tasks.manage')
  @ApiOperation({
    summary: 'Add a row to the plan',
    description: 'Creates a real task, so it is on the board and in the backlog immediately.',
  })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreatePlanItemDto) {
    return this.plan.createItem(user, dto);
  }

  @Patch('items/:id')
  @RequirePermissions('tasks.manage')
  @ApiOperation({ summary: 'Reschedule a row, optionally pushing everything downstream' })
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdatePlanItemDto) {
    return this.plan.updateItem(user, id, dto);
  }

  @Post('dependencies')
  @RequirePermissions('tasks.manage')
  @ApiOperation({ summary: 'Make one task wait for another; cycles are refused' })
  addDependency(@CurrentUser() user: AuthUser, @Body() dto: AddDependencyDto) {
    return this.plan.addDependency(user, dto);
  }

  @Delete('dependencies/:id')
  @RequirePermissions('tasks.manage')
  @ApiOperation({ summary: 'Remove a dependency' })
  removeDependency(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.plan.removeDependency(user, id);
  }
}
