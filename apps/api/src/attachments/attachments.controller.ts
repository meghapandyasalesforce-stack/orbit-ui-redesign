import {
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Res,
  UploadedFile as UploadedFileParam,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { AttachmentsService, UploadedFile } from './attachments.service';

@ApiTags('attachments')
@ApiBearerAuth()
@Controller()
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Get('attachments/limits')
  @ApiOperation({ summary: 'Upload limit and which storage driver is in use' })
  limits() {
    return this.attachments.limits();
  }

  @Get('tasks/:taskId/attachments')
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'Files attached to a task' })
  list(@CurrentUser() user: AuthUser, @Param('taskId') taskId: string) {
    return this.attachments.list(user, taskId);
  }

  @Post('tasks/:taskId/attachments')
  @RequirePermissions('attachments.write')
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @ApiOperation({ summary: 'Attach a file to a task' })
  // Held in memory rather than written to a temp directory: the size cap is
  // small, and a temp file is one more thing to leak on a failed request.
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 100 * 1024 * 1024 } }))
  upload(
    @CurrentUser() user: AuthUser,
    @Param('taskId') taskId: string,
    @UploadedFileParam() file: UploadedFile,
  ) {
    return this.attachments.upload(user, taskId, file);
  }

  @Get('attachments/:id/download')
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'Download an attachment' })
  async download(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.attachments.download(user, id);

    response.setHeader('Content-Type', file.mimeType);
    response.setHeader('X-Declared-Content-Type', file.declaredMimeType);
    // The filename is quoted and escaped: an unescaped quote in a name would
    // let the header be split.
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.fileName.replace(/"/g, '')}"`,
    );
    // Belt and braces against a browser guessing the type and rendering it.
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.send(file.buffer);
  }

  @Delete('attachments/:id')
  @RequirePermissions('attachments.write')
  @ApiOperation({ summary: 'Remove a file you uploaded' })
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.attachments.remove(user, id);
  }
}
