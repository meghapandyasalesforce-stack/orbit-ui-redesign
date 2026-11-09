import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../common/types/auth-user';
import { ActivityService } from '../platform/activity.service';
import { AuditService } from '../platform/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@Injectable()
export class AttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly activity: ActivityService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, taskId: string) {
    const task = await this.requireTask(user, taskId);
    return this.prisma.attachment.findMany({
      where: { organizationId: user.organizationId, taskId: task.id },
      orderBy: { createdAt: 'desc' },
      include: { uploadedBy: { select: { id: true, name: true, avatarHue: true } } },
    });
  }

  async upload(user: AuthUser, taskId: string, file: UploadedFile) {
    if (!file) throw new BadRequestException('No file was uploaded');
    const task = await this.requireTask(user, taskId);

    const stored = await this.storage.upload({
      organizationId: user.organizationId,
      fileName: file.originalname,
      mimeType: file.mimetype,
      buffer: file.buffer,
    });

    const attachment = await this.prisma.attachment.create({
      data: {
        organizationId: user.organizationId,
        taskId: task.id,
        fileName: stored.fileName,
        mimeType: stored.mimeType,
        sizeBytes: stored.size,
        storageKey: stored.key,
        uploadedById: user.userId,
      },
      include: { uploadedBy: { select: { id: true, name: true, avatarHue: true } } },
    });

    await this.activity.record({
      organizationId: user.organizationId,
      taskId: task.id,
      projectId: task.projectId,
      actorId: user.userId,
      type: 'attachment.added',
      summary: `attached ${stored.fileName}`,
      metadata: { attachmentId: attachment.id, bytes: stored.size },
    });

    return attachment;
  }

  /**
   * Returns the bytes plus the headers the response needs.
   *
   * `Content-Disposition: attachment` is not cosmetic: it stops the browser
   * rendering an uploaded file in the workspace's own origin, which is the
   * difference between storing a file and hosting an attack.
   */
  async download(user: AuthUser, id: string) {
    const attachment = await this.prisma.attachment.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!attachment) throw new NotFoundException('Attachment not found');

    const buffer = await this.storage.download(attachment.storageKey);
    return {
      buffer,
      fileName: attachment.fileName,
      // Served as a download regardless of what was uploaded, so the declared
      // type cannot talk the browser into executing it.
      mimeType: 'application/octet-stream',
      declaredMimeType: attachment.mimeType,
    };
  }

  async remove(user: AuthUser, id: string) {
    const attachment = await this.prisma.attachment.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { task: { select: { id: true, projectId: true } } },
    });
    if (!attachment) throw new NotFoundException('Attachment not found');

    // Whoever uploaded it, or someone who can administer the workspace.
    const isAdmin = user.permissions.includes('settings.manage');
    if (attachment.uploadedById !== user.userId && !isAdmin) {
      throw new ForbiddenException('You can only remove files you uploaded');
    }

    // The row goes first. An orphaned object costs storage; a row pointing at
    // bytes that are gone is a broken link in the UI on every page load.
    await this.prisma.attachment.delete({ where: { id } });
    await this.storage.remove(attachment.storageKey);

    if (attachment.task) {
      await this.activity.record({
        organizationId: user.organizationId,
        taskId: attachment.task.id,
        projectId: attachment.task.projectId,
        actorId: user.userId,
        type: 'attachment.removed',
        summary: `removed ${attachment.fileName}`,
      });
    }

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'attachment.delete',
      entityType: 'ATTACHMENT',
      entityId: id,
      oldValue: { fileName: attachment.fileName, bytes: attachment.sizeBytes },
    });

    return { deleted: true };
  }

  limits() {
    return {
      maxBytes: this.storage.maxBytes,
      maxMb: Math.round(this.storage.maxBytes / 1024 / 1024),
      driver: this.storage.describe(),
    };
  }

  private async requireTask(user: AuthUser, taskId: string) {
    const task = await this.prisma.task.findFirst({
      where: {
        organizationId: user.organizationId,
        OR: [{ id: taskId }, { key: taskId.toUpperCase() }],
      },
      select: { id: true, projectId: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }
}
