import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { ConversationsService } from './conversations.service';

@ApiTags('whatsapp')
@ApiBearerAuth()
@Controller('whatsapp')
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get('conversations')
  @RequirePermissions('comms.read')
  @ApiOperation({
    summary: 'WhatsApp conversations, one per contact',
    description:
      'Each row reports whether the 24-hour service window is open, and whether the customer ' +
      'is waiting on a reply.',
  })
  list(@CurrentUser() user: AuthUser, @Query('unansweredOnly') unansweredOnly?: string) {
    return this.conversations.list(user, { unansweredOnly: unansweredOnly === 'true' });
  }

  @Get('conversations/:contactId')
  @RequirePermissions('comms.read')
  @ApiOperation({ summary: 'The full thread with one contact' })
  thread(@CurrentUser() user: AuthUser, @Param('contactId') contactId: string) {
    return this.conversations.thread(user, contactId);
  }

  @Post('conversations/:contactId/reply')
  @HttpCode(200)
  @RequirePermissions('comms.send.whatsapp')
  @ApiOperation({
    summary: 'Reply with free text',
    description:
      'Only permitted while the service window is open. Outside it, WhatsApp requires an ' +
      'approved template, and this endpoint refuses rather than letting Meta reject the send.',
  })
  reply(
    @CurrentUser() user: AuthUser,
    @Param('contactId') contactId: string,
    @Body('text') text: string,
    @Body('taskId') taskId?: string,
  ) {
    return this.conversations.reply(user, contactId, text, taskId);
  }
}
