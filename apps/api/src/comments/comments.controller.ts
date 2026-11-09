import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { CommentsService } from './comments.service';
import { CreateCommentDto } from './dto/create-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';

@ApiTags('comments')
@ApiBearerAuth()
@Controller()
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Get('tasks/:taskId/comments')
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'Comments on a task' })
  list(@CurrentUser() user: AuthUser, @Param('taskId') taskId: string) {
    return this.comments.list(user, taskId);
  }

  @Post('tasks/:taskId/comments')
  @RequirePermissions('comments.write')
  @ApiOperation({ summary: 'Add a comment, notifying watchers and anyone mentioned' })
  create(
    @CurrentUser() user: AuthUser,
    @Param('taskId') taskId: string,
    @Body() dto: CreateCommentDto,
  ) {
    return this.comments.create(user, taskId, dto);
  }

  @Patch('comments/:id')
  @RequirePermissions('comments.write')
  @ApiOperation({ summary: 'Edit your own comment' })
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateCommentDto) {
    return this.comments.update(user, id, dto);
  }

  @Delete('comments/:id')
  @RequirePermissions('comments.write')
  @ApiOperation({ summary: 'Delete your own comment' })
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.comments.remove(user, id);
  }
}
