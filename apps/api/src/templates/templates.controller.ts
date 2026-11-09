import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Channel } from '@prisma/client';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { CreateTemplateDto, PreviewTemplateDto, UpdateTemplateDto } from './dto/template.dto';
import { TemplatesService } from './templates.service';

@ApiTags('templates')
@ApiBearerAuth()
@Controller('templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @RequirePermissions('templates.read')
  @ApiOperation({ summary: 'Templates visible to you, on either channel' })
  list(
    @CurrentUser() user: AuthUser,
    @Query('channel') channel?: Channel,
    @Query('projectId') projectId?: string,
    @Query('status') status?: string,
  ) {
    return this.templates.list(user, { channel, projectId, status });
  }

  @Get(':id')
  @RequirePermissions('templates.read')
  @ApiOperation({ summary: 'One template' })
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.templates.get(user, id);
  }

  @Post()
  @RequirePermissions('templates.manage')
  @ApiOperation({ summary: 'Create a template; variables are read out of the body' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTemplateDto) {
    return this.templates.create(user, dto);
  }

  @Patch(':id')
  @RequirePermissions('templates.manage')
  @ApiOperation({ summary: 'Update a template' })
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateTemplateDto) {
    return this.templates.update(user, id, dto);
  }

  @Delete(':id')
  @RequirePermissions('templates.manage')
  @ApiOperation({ summary: 'Delete a template, or archive it if it has been sent' })
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.templates.remove(user, id);
  }

  @Post(':id/preview')
  @RequirePermissions('templates.read')
  @ApiOperation({ summary: 'Render a template, reporting any unfilled variables' })
  preview(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: PreviewTemplateDto) {
    return this.templates.preview(user, id, dto.values ?? {});
  }

  @Post(':id/publish')
  @RequirePermissions('templates.manage')
  @ApiOperation({ summary: 'Publish an email template into Content Builder' })
  publish(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.templates.publishToSfmc(user, id);
  }

  @Post('whatsapp/sync')
  @RequirePermissions('templates.manage')
  @ApiOperation({ summary: 'Reconcile WhatsApp templates with the approvals held at Meta' })
  sync(@CurrentUser() user: AuthUser) {
    return this.templates.syncWhatsAppTemplates(user);
  }
}
