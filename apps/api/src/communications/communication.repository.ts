import { Injectable, Logger } from '@nestjs/common';
import { Communication, CommunicationStatus, Prisma } from '@prisma/client';
import { StorageRouter } from '../connections/storage-router.service';
import { SalesCloudCredentialResolver } from '../integrations/salescloud/salescloud-credentials';
import { SalesCloudRecordsService } from '../integrations/salescloud/salescloud-records.service';
import { SfmcCredentialResolver } from '../integrations/sfmc/sfmc-credentials';
import { SfmcDataExtensionService } from '../integrations/sfmc/sfmc-data-extension.service';
import { sfmcConfig } from '../integrations/sfmc/sfmc.config';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Where a message record lives.
 *
 * The local row is what the product reads; the Data Extension copy is what a
 * marketer segments on ("everyone we emailed about a dispatch delay last
 * month"). Both are written here so no caller has to remember to do both.
 *
 * Every state change also appends an event row. Storing only the latest status
 * would answer "what is it now?" and lose "when did it arrive?", which is the
 * question the timeline exists to answer.
 */
@Injectable()
export class CommunicationRepository {
  private readonly logger = new Logger(CommunicationRepository.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dataExtensions: SfmcDataExtensionService,
    private readonly credentials: SfmcCredentialResolver,
    private readonly router: StorageRouter,
    private readonly salesCloud: SalesCloudCredentialResolver,
    private readonly salesCloudRecords: SalesCloudRecordsService,
  ) {}

  /**
   * Takes ownership of the scheduled messages that are due.
   *
   * The in-process guard the scheduler used to rely on only stops one container
   * running the job twice. With two containers, both selected the same
   * SCHEDULED rows and both sent them — and the failure lands on the customer,
   * who gets the message twice, with no error anywhere to notice it by.
   *
   * `FOR UPDATE SKIP LOCKED` is the fix: each worker locks the rows it takes
   * and skips the ones another worker already holds, so two instances get
   * disjoint sets and neither waits. The status change to QUEUED commits with
   * the claim, so a row cannot be claimed twice even across a restart.
   *
   * Rows claimed by a process that then died would otherwise sit in QUEUED
   * forever, so anything left there beyond `staleAfterMs` without a sentAt is
   * taken again. That window trades a small chance of a duplicate — only if the
   * dead process actually sent before dying — against messages that never go at
   * all, which is the worse outcome for something a person scheduled.
   */
  async claimDue(now: Date, limit = 100, staleAfterMs = 10 * 60_000): Promise<Communication[]> {
    const staleBefore = new Date(now.getTime() - staleAfterMs);

    const claimed = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE communications
      SET status = 'QUEUED', "updatedAt" = NOW()
      WHERE id IN (
        SELECT id FROM communications
        WHERE "scheduledAt" <= ${now}
          AND "sentAt" IS NULL
          AND (
            status = 'SCHEDULED'
            OR (status = 'QUEUED' AND "updatedAt" < ${staleBefore})
          )
        ORDER BY "scheduledAt"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id
    `;

    if (claimed.length === 0) return [];

    return this.prisma.communication.findMany({
      where: { id: { in: claimed.map((row) => row.id) } },
      include: { sentBy: true },
    });
  }

  async create(data: Prisma.CommunicationUncheckedCreateInput): Promise<Communication> {
    const communication = await this.prisma.communication.create({ data });
    await this.appendEvent(communication.id, communication.status);
    await this.mirror(communication);
    return communication;
  }

  /**
   * Applies a state change.
   *
   * Late and out-of-order callbacks are the norm — an open event can arrive
   * before the delivery event it implies — so a status only moves forward
   * through the lifecycle, and timestamps are never overwritten once set.
   */
  async applyStatus(
    id: string,
    status: CommunicationStatus,
    options: {
      occurredAt?: Date;
      providerMessageId?: string;
      errorCode?: string;
      errorMessage?: string;
      payload?: Prisma.InputJsonValue;
    } = {},
  ): Promise<Communication | null> {
    const existing = await this.prisma.communication.findUnique({ where: { id } });
    if (!existing) return null;

    const occurredAt = options.occurredAt ?? new Date();
    const stamps: Prisma.CommunicationUpdateInput = {};

    switch (status) {
      case CommunicationStatus.SENT:
        stamps.sentAt = existing.sentAt ?? occurredAt;
        break;
      case CommunicationStatus.DELIVERED:
        stamps.deliveredAt = existing.deliveredAt ?? occurredAt;
        stamps.sentAt = existing.sentAt ?? occurredAt;
        break;
      case CommunicationStatus.OPENED:
        stamps.openedAt = existing.openedAt ?? occurredAt;
        break;
      case CommunicationStatus.CLICKED:
        stamps.clickedAt = existing.clickedAt ?? occurredAt;
        stamps.openedAt = existing.openedAt ?? occurredAt;
        break;
      case CommunicationStatus.READ:
        stamps.readAt = existing.readAt ?? occurredAt;
        stamps.deliveredAt = existing.deliveredAt ?? occurredAt;
        break;
      case CommunicationStatus.BOUNCED:
      case CommunicationStatus.FAILED:
        stamps.failedAt = existing.failedAt ?? occurredAt;
        break;
      default:
        break;
    }

    const communication = await this.prisma.communication.update({
      where: { id },
      data: {
        ...stamps,
        status: rank(status) > rank(existing.status) ? status : existing.status,
        providerMessageId: options.providerMessageId ?? existing.providerMessageId,
        errorCode: options.errorCode ?? existing.errorCode,
        errorMessage: options.errorMessage ?? existing.errorMessage,
        providerPayload: options.payload ?? (existing.providerPayload as Prisma.InputJsonValue),
      },
    });

    await this.appendEvent(id, status, occurredAt, options.payload);
    await this.mirror(communication);
    return communication;
  }

  async findByProviderMessageId(providerMessageId: string): Promise<Communication | null> {
    return this.prisma.communication.findFirst({ where: { providerMessageId } });
  }

  async appendEvent(
    communicationId: string,
    type: CommunicationStatus,
    occurredAt = new Date(),
    payload?: Prisma.InputJsonValue,
  ): Promise<void> {
    await this.prisma.communicationEvent.create({
      data: { communicationId, type, occurredAt, payload },
    });
  }

  private async mirror(communication: Communication): Promise<void> {
    if (!sfmcConfig().mirrorAppRecords) return;

    const task = communication.taskId
      ? await this.prisma.task.findUnique({
          where: { id: communication.taskId },
          select: { key: true },
        })
      : null;

    const target = await this.router.forProject(
      communication.organizationId,
      communication.projectId,
    );

    // In a Sales Cloud org the history belongs on the contact's activity
    // timeline, where their sales team already looks.
    if (SalesCloudCredentialResolver.isSalesCloud(target)) {
      const contact = communication.contactId
        ? await this.prisma.contact.findUnique({ where: { id: communication.contactId } })
        : null;

      const { recorded, reason } = await this.salesCloudRecords.recordActivity(
        this.salesCloud.fromTarget(target),
        communication,
        contact,
        task?.key,
      );
      if (!recorded) {
        this.logger.warn(`Message ${communication.id} was not written to Salesforce: ${reason}`);
      }
      return;
    }

    const credentials = this.credentials.fromTarget(target);

    await this.dataExtensions.upsert(
      credentials,
      'Communications',
      [
        {
          CommunicationId: communication.id,
          OrganizationId: communication.organizationId,
          Channel: communication.channel,
          Direction: communication.direction,
          Status: communication.status,
          ContactId: communication.contactId,
          TaskId: communication.taskId,
          TaskKey: task?.key,
          ProjectId: communication.projectId,
          CampaignId: communication.campaignId,
          TemplateId: communication.templateId,
          SentById: communication.sentById,
          ToAddress: communication.toAddress,
          Subject: communication.subject,
          BodyPreview: communication.bodyPreview,
          ProviderMessageId: communication.providerMessageId,
          SentDate: communication.sentAt,
          DeliveredDate: communication.deliveredAt,
          OpenedDate: communication.openedAt,
          ClickedDate: communication.clickedAt,
          ReadDate: communication.readAt,
          FailedDate: communication.failedAt,
          ErrorCode: communication.errorCode,
          ErrorMessage: communication.errorMessage,
          CreatedDate: communication.createdAt,
          ModifiedDate: communication.updatedAt,
        },
      ],
      { tolerant: true },
    );
  }
}

/**
 * How far through the lifecycle a status is. Used so a delivery callback
 * arriving after an open cannot walk the status backwards.
 */
function rank(status: CommunicationStatus): number {
  const order: Record<CommunicationStatus, number> = {
    DRAFT: 0,
    SCHEDULED: 1,
    QUEUED: 2,
    SENT: 3,
    DELIVERED: 4,
    READ: 5,
    OPENED: 5,
    CLICKED: 6,
    // Terminal failures outrank everything: a bounce after a "sent" is the
    // truth about that message.
    BOUNCED: 7,
    FAILED: 7,
    CANCELLED: 7,
  };
  return order[status];
}
