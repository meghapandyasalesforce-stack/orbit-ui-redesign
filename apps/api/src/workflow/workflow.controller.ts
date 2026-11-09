import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { CreateCustomFieldDto } from './dto/custom-field.dto';
import { CreateLabelDto } from './dto/label.dto';
import { CreateStatusDto, UpdateStatusDto } from './dto/status.dto';
import { WorkflowService } from './workflow.service';

@ApiTags('workflow')
@ApiBearerAuth()
@Controller('workflow')
export class WorkflowController {
  constructor(private readonly workflow: WorkflowService) {}

  @Get('statuses')
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'Statuses for a project, falling back to the org defaults' })
  statuses(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string) {
    return this.workflow.listStatuses(user, projectId);
  }

  @Post('statuses')
  @RequirePermissions('workflow.manage')
  @ApiOperation({ summary: 'Add a status' })
  createStatus(@CurrentUser() user: AuthUser, @Body() dto: CreateStatusDto) {
    return this.workflow.createStatus(user, dto);
  }

  @Patch('statuses/reorder')
  @RequirePermissions('workflow.manage')
  @ApiOperation({ summary: 'Reorder the board columns' })
  reorder(@CurrentUser() user: AuthUser, @Body('orderedIds') orderedIds: string[]) {
    return this.workflow.reorderStatuses(user, orderedIds);
  }

  @Patch('statuses/:id')
  @RequirePermissions('workflow.manage')
  @ApiOperation({ summary: 'Rename or recolour a status' })
  updateStatus(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateStatusDto) {
    return this.workflow.updateStatus(user, id, dto);
  }

  @Delete('statuses/:id')
  @RequirePermissions('workflow.manage')
  @ApiOperation({ summary: 'Delete a status, moving any tasks on it elsewhere' })
  deleteStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('moveToStatusId') moveToStatusId?: string,
  ) {
    return this.workflow.deleteStatus(user, id, moveToStatusId);
  }

  @Get('labels')
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'Labels with usage counts' })
  labels(@CurrentUser() user: AuthUser) {
    return this.workflow.listLabels(user);
  }

  @Post('labels')
  @RequirePermissions('workflow.manage')
  @ApiOperation({ summary: 'Create a label' })
  createLabel(@CurrentUser() user: AuthUser, @Body() dto: CreateLabelDto) {
    return this.workflow.createLabel(user, dto);
  }

  @Delete('labels/:id')
  @RequirePermissions('workflow.manage')
  @ApiOperation({ summary: 'Delete a label' })
  deleteLabel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.workflow.deleteLabel(user, id);
  }

  @Get('custom-fields')
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'Custom field definitions' })
  customFields(@CurrentUser() user: AuthUser, @Query('entity') entity?: string) {
    return this.workflow.listCustomFields(user, entity);
  }

  @Post('custom-fields')
  @RequirePermissions('workflow.manage')
  @ApiOperation({ summary: 'Define a custom field' })
  createCustomField(@CurrentUser() user: AuthUser, @Body() dto: CreateCustomFieldDto) {
    return this.workflow.createCustomField(user, dto);
  }

  @Delete('custom-fields/:id')
  @RequirePermissions('workflow.manage')
  @ApiOperation({ summary: 'Remove a custom field definition' })
  deleteCustomField(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.workflow.deleteCustomField(user, id);
  }
}
