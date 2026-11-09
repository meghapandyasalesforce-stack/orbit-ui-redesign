import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { CreateTeamDto, InviteUserDto, UpdateUserDto } from './dto/team.dto';
import { TeamService } from './team.service';

@ApiTags('team')
@ApiBearerAuth()
@Controller()
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @Get('team')
  @RequirePermissions('team.read')
  @ApiOperation({ summary: 'People in the workspace with their open workload' })
  members(@CurrentUser() user: AuthUser, @Query('includeInactive') includeInactive?: string) {
    return this.team.listMembers(user, includeInactive === 'true');
  }

  @Get('team/roles')
  @RequirePermissions('team.read')
  @ApiOperation({ summary: 'Every role and the permissions it holds' })
  roles() {
    return this.team.rolesCatalog();
  }

  @Get('teams')
  @RequirePermissions('team.read')
  @ApiOperation({ summary: 'Teams and their membership' })
  teams(@CurrentUser() user: AuthUser) {
    return this.team.listTeams(user);
  }

  @Post('team/invite')
  @RequirePermissions('users.manage')
  @ApiOperation({ summary: 'Create an account and return a one-time password to hand over' })
  invite(@CurrentUser() user: AuthUser, @Body() dto: InviteUserDto) {
    return this.team.invite(user, dto);
  }

  @Patch('team/:id')
  @RequirePermissions('users.manage')
  @ApiOperation({ summary: 'Change a role, title or active state' })
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateUserDto) {
    return this.team.updateMember(user, id, dto);
  }

  @Post('teams')
  @RequirePermissions('teams.manage')
  @ApiOperation({ summary: 'Create a team' })
  createTeam(@CurrentUser() user: AuthUser, @Body() dto: CreateTeamDto) {
    return this.team.createTeam(user, dto);
  }

  @Patch('teams/:id/members')
  @RequirePermissions('teams.manage')
  @ApiOperation({ summary: 'Replace a team membership list' })
  setMembers(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body('memberIds') memberIds: string[],
  ) {
    return this.team.setTeamMembers(user, id, memberIds);
  }

  @Delete('teams/:id')
  @RequirePermissions('teams.manage')
  @ApiOperation({ summary: 'Delete a team that owns no projects' })
  deleteTeam(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.team.deleteTeam(user, id);
  }
}
