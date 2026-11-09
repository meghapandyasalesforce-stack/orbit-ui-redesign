import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';
import { NotificationsService } from '../platform/notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'Your notifications, newest first' })
  list(@CurrentUser() user: AuthUser, @Query('unreadOnly') unreadOnly?: string) {
    return this.notifications.list(user.organizationId, user.userId, unreadOnly === 'true');
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Unread badge count' })
  async count(@CurrentUser() user: AuthUser) {
    return { unread: await this.notifications.unreadCount(user.organizationId, user.userId) };
  }

  @Post('read')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark some or all notifications read' })
  markRead(@CurrentUser() user: AuthUser, @Body('ids') ids?: string[]) {
    return this.notifications.markRead(user.organizationId, user.userId, ids);
  }
}
