import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../common/types/auth-user';
import { ActivityService } from '../platform/activity.service';
import { NotificationsService } from '../platform/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCommentDto } from './dto/create-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';

const AUTHOR = { select: { id: true, name: true, email: true, avatarHue: true } };

@Injectable()
export class CommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(user: AuthUser, taskId: string) {
    const task = await this.requireTask(user, taskId);
    return this.prisma.comment.findMany({
      where: {
        taskId: task.id,
        // Internal notes are for the people who can act on them.
        ...(user.permissions.includes('comments.internal') ? {} : { isInternal: false }),
      },
      orderBy: { createdAt: 'asc' },
      include: { author: AUTHOR, attachments: true },
    });
  }

  async create(user: AuthUser, taskId: string, dto: CreateCommentDto) {
    const task = await this.requireTask(user, taskId);
    const mentionedIds = await this.resolveMentions(user.organizationId, dto.body);

    const comment = await this.prisma.comment.create({
      data: {
        organizationId: user.organizationId,
        taskId: task.id,
        authorId: user.userId,
        body: dto.body,
        isInternal: dto.isInternal ?? false,
        mentionedIds,
      },
      include: { author: AUTHOR, attachments: true },
    });

    await this.activity.record({
      organizationId: user.organizationId,
      taskId: task.id,
      projectId: task.projectId,
      actorId: user.userId,
      type: 'comment.added',
      summary: 'commented',
      metadata: { commentId: comment.id },
    });

    // Everyone who should hear about it, each told once.
    const recipients = new Set(
      [task.assigneeId, task.reporterId, ...mentionedIds].filter((id): id is string => Boolean(id)),
    );
    await this.notifications.notify(
      [...recipients].map((userId) => ({
        organizationId: user.organizationId,
        userId,
        type: mentionedIds.includes(userId) ? 'comment.mention' : 'comment.added',
        title: mentionedIds.includes(userId)
          ? `${user.name} mentioned you on ${task.key}`
          : `${user.name} commented on ${task.key}`,
        body: dto.body.slice(0, 180),
        entityType: 'TASK',
        entityId: task.id,
      })),
      user.userId,
    );

    return comment;
  }

  async update(user: AuthUser, id: string, dto: UpdateCommentDto) {
    const comment = await this.prisma.comment.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!comment) throw new NotFoundException('Comment not found');
    if (comment.authorId !== user.userId) {
      throw new ForbiddenException('You can only edit your own comments');
    }

    return this.prisma.comment.update({
      where: { id },
      data: {
        body: dto.body,
        isInternal: dto.isInternal,
        mentionedIds: dto.body
          ? await this.resolveMentions(user.organizationId, dto.body)
          : undefined,
        editedAt: new Date(),
      },
      include: { author: AUTHOR, attachments: true },
    });
  }

  async remove(user: AuthUser, id: string) {
    const comment = await this.prisma.comment.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!comment) throw new NotFoundException('Comment not found');

    const isAdmin = user.permissions.includes('settings.manage');
    if (comment.authorId !== user.userId && !isAdmin) {
      throw new ForbiddenException('You can only delete your own comments');
    }

    await this.prisma.comment.delete({ where: { id } });
    return { deleted: true };
  }

  /** Turns "@priya@paarsiv.com" and "@Priya Raghavan" into user ids. */
  private async resolveMentions(organizationId: string, body: string): Promise<string[]> {
    const handles = [...body.matchAll(/@([\w.+-]+@[\w.-]+\.\w+|[\w][\w'-]*(?: [\w][\w'-]*)?)/g)].map(
      (match) => match[1].trim(),
    );
    if (handles.length === 0) return [];

    const users = await this.prisma.user.findMany({
      where: {
        organizationId,
        isActive: true,
        OR: [
          { email: { in: handles.map((h) => h.toLowerCase()) } },
          { name: { in: handles, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  private async requireTask(user: AuthUser, taskId: string) {
    const task = await this.prisma.task.findFirst({
      where: {
        organizationId: user.organizationId,
        OR: [{ id: taskId }, { key: taskId.toUpperCase() }],
      },
      select: { id: true, key: true, projectId: true, assigneeId: true, reporterId: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }
}
