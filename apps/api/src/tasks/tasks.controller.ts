import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { BulkUpdateTasksDto } from './dto/bulk-update.dto';
import { CreateTaskDto } from './dto/create-task.dto';
import { ListTasksQuery } from './dto/list-tasks.dto';
import { MoveTaskDto } from './dto/move-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { TasksService } from './tasks.service';

@ApiTags('tasks')
@ApiBearerAuth()
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'List tasks with filters, search and paging' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListTasksQuery) {
    return this.tasks.list(user, query);
  }

  @Get('board')
  @RequirePermissions('tasks.read')
  @ApiQuery({ name: 'projectId', required: true })
  @ApiQuery({ name: 'sprintId', required: false })
  @ApiOperation({ summary: 'Kanban board for a project, grouped into its status columns' })
  board(
    @CurrentUser() user: AuthUser,
    @Query('projectId') projectId: string,
    @Query('sprintId') sprintId?: string,
  ) {
    return this.tasks.board(user, projectId, sprintId);
  }

  @Get(':idOrKey')
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'One task by id or issue key (FNP-102)' })
  get(@CurrentUser() user: AuthUser, @Param('idOrKey') idOrKey: string) {
    return this.tasks.get(user, idOrKey);
  }

  @Get(':idOrKey/activity')
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'Activity timeline for a task' })
  timeline(@CurrentUser() user: AuthUser, @Param('idOrKey') idOrKey: string) {
    return this.tasks.timeline(user, idOrKey);
  }

  @Post()
  @RequirePermissions('tasks.manage')
  @ApiOperation({ summary: 'Create a task or subtask' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTaskDto) {
    return this.tasks.create(user, dto);
  }

  @Patch('bulk')
  @RequirePermissions('tasks.manage')
  @ApiOperation({ summary: 'Update up to 200 tasks at once' })
  bulk(@CurrentUser() user: AuthUser, @Body() dto: BulkUpdateTasksDto) {
    return this.tasks.bulkUpdate(user, dto);
  }

  @Patch(':id')
  @RequirePermissions('tasks.manage')
  @ApiOperation({ summary: 'Update a task' })
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateTaskDto) {
    return this.tasks.update(user, id, dto);
  }

  @Patch(':id/move')
  @RequirePermissions('tasks.transition')
  @ApiOperation({ summary: 'Drag a task to a new column, sprint or position' })
  move(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: MoveTaskDto) {
    return this.tasks.move(user, id, dto);
  }

  @Delete(':id')
  @RequirePermissions('tasks.delete')
  @ApiOperation({ summary: 'Delete a task that has no sent messages against it' })
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.remove(user, id);
  }
}
