import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';
import { SearchService } from './search.service';

@ApiTags('search')
@ApiBearerAuth()
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  @ApiQuery({ name: 'q', example: 'project:FNP status:IN_PROGRESS bounce' })
  @ApiOperation({
    summary: 'Search tasks, projects, contacts, people, messages, templates and comments',
  })
  query(@CurrentUser() user: AuthUser, @Query('q') q = '', @Query('limit') limit?: number) {
    return this.search.search(user, q, limit ? Number(limit) : 8);
  }
}
