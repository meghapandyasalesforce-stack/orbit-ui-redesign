import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { ProjectRole } from '@prisma/client';
import { ProjectScopeService } from './project-scope.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { ListProjectsQuery } from './dto/list-projects.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { ProjectsService } from './projects.service';

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly scope: ProjectScopeService,
  ) {}

  @Get()
  @RequirePermissions('projects.read')
  @ApiOperation({ summary: 'List projects with open and done task counts' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListProjectsQuery) {
    return this.projects.list(user, query);
  }

  @Get(':id')
  @RequirePermissions('projects.read')
  @ApiOperation({ summary: 'One project with its sprints' })
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.projects.get(user, id);
  }

  @Post()
  @RequirePermissions('projects.manage')
  @ApiOperation({ summary: 'Create a project' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateProjectDto) {
    return this.projects.create(user, dto);
  }

  @Patch(':id')
  @RequirePermissions('projects.manage')
  @ApiOperation({ summary: 'Update a project' })
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateProjectDto) {
    return this.projects.update(user, id, dto);
  }

  @Get(':id/members')
  @RequirePermissions('projects.read')
  @ApiOperation({ summary: 'Who can see this project' })
  members(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.scope.listMembers(user, id);
  }

  @Patch(':id/members')
  @RequirePermissions('projects.manage')
  @ApiOperation({ summary: 'Replace the membership list' })
  setMembers(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body('members') members: { userId: string; role?: ProjectRole }[],
  ) {
    return this.scope.setMembers(user, id, members);
  }

  @Patch(':id/restricted')
  @RequirePermissions('projects.manage')
  @ApiOperation({
    summary: 'Restrict a project to its members',
    description:
      'Once restricted, people who are not members cannot see its tasks, contacts, messages or ' +
      'reports — including through search. Turning it on with no members adds you as lead.',
  })
  setRestricted(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body('isRestricted') isRestricted: boolean,
  ) {
    return this.scope.setRestricted(user, id, isRestricted);
  }

  @Delete(':id')
  @RequirePermissions('projects.delete')
  @ApiOperation({ summary: 'Archive a project, or delete it if it has no tasks' })
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.projects.remove(user, id);
  }
}
