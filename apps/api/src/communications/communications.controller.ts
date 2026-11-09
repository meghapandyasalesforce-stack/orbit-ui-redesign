import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { CommunicationsService } from './communications.service';
import { ListCommunicationsQuery } from './dto/list-communications.dto';
import { SendEmailDto } from './dto/send-email.dto';
import { SendWhatsAppDto } from './dto/send-whatsapp.dto';

@ApiTags('communications')
@ApiBearerAuth()
@Controller()
export class CommunicationsController {
  constructor(private readonly communications: CommunicationsService) {}

  @Get('communications')
  @RequirePermissions('comms.read')
  @ApiOperation({ summary: 'The communication hub: every message, filtered' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListCommunicationsQuery) {
    return this.communications.list(user, query);
  }

  @Get('communications/:id')
  @RequirePermissions('comms.read')
  @ApiOperation({ summary: 'One message with its full tracking timeline' })
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.communications.get(user, id);
  }

  @Post('email/send')
  @HttpCode(200)
  @RequirePermissions('comms.send.email')
  @ApiOperation({
    summary: 'Send an email through Marketing Cloud, optionally linked to a task',
    description:
      'Validates consent, renders the template, refuses an accidental duplicate, and records ' +
      'the send on the task timeline.',
  })
  sendEmail(@CurrentUser() user: AuthUser, @Body() dto: SendEmailDto) {
    return this.communications.sendEmail(user, dto);
  }

  @Post('email/test')
  @HttpCode(200)
  @RequirePermissions('comms.send.email')
  @ApiOperation({ summary: 'Send the composed email to yourself' })
  sendTest(@CurrentUser() user: AuthUser, @Body() dto: SendEmailDto) {
    return this.communications.sendTest(user, dto);
  }

  @Post('whatsapp/send')
  @HttpCode(200)
  @RequirePermissions('comms.send.whatsapp')
  @ApiOperation({ summary: 'Send an approved WhatsApp template through the Meta Cloud API' })
  sendWhatsApp(@CurrentUser() user: AuthUser, @Body() dto: SendWhatsAppDto) {
    return this.communications.sendWhatsApp(user, dto);
  }

  @Post('communications/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('comms.send.email')
  @ApiOperation({ summary: 'Cancel a scheduled message before it goes' })
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.communications.cancelScheduled(user, id);
  }
}
