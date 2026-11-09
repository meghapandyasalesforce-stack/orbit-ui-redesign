import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Campaign, CampaignStatus, Channel, Contact, Prisma } from '@prisma/client';
import { AuthUser } from '../common/types/auth-user';
import { CommunicationsService } from '../communications/communications.service';
import { AuditService } from '../platform/audit.service';
import { NotificationsService } from '../platform/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { TemplatesService } from '../templates/templates.service';
import { CreateCampaignDto, UpdateCampaignDto } from './dto/campaign.dto';

export interface AudienceBreakdown {
  total: number;
  sendable: number;
  noConsent: number;
  noAddress: number;
  inactive: number;
  alreadySent: number;
  samples: { id: string; name: string; address: string | null; reason: string }[];
}

const INCLUDE = {
  owner: { select: { id: true, name: true, avatarHue: true } },
  project: { select: { id: true, key: true, name: true } },
  template: { select: { id: true, name: true, channel: true, status: true, variables: true } },
  contactList: { select: { id: true, name: true, _count: { select: { members: true } } } },
} satisfies Prisma.CampaignInclude;

@Injectable()
export class CampaignsService {
  private readonly logger = new Logger(CampaignsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly communications: CommunicationsService,
    private readonly templates: TemplatesService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, filters: { status?: CampaignStatus; projectId?: string; channel?: Channel }) {
    const campaigns = await this.prisma.campaign.findMany({
      where: {
        organizationId: user.organizationId,
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.projectId ? { projectId: filters.projectId } : {}),
        ...(filters.channel ? { channel: filters.channel } : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: INCLUDE,
    });

    // One grouped query for the whole page rather than a stats call per card.
    const stats = await this.prisma.communication.groupBy({
      by: ['campaignId', 'status'],
      where: { campaignId: { in: campaigns.map((campaign) => campaign.id) } },
      _count: { _all: true },
    });

    return campaigns.map((campaign) => ({
      ...campaign,
      stats: Object.fromEntries(
        stats
          .filter((row) => row.campaignId === campaign.id)
          .map((row) => [row.status, row._count._all]),
      ),
    }));
  }

  async get(user: AuthUser, id: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId: user.organizationId },
      include: INCLUDE,
    });
    if (!campaign) throw new NotFoundException('Campaign not found');

    const [stats, recent] = await Promise.all([
      this.prisma.communication.groupBy({
        by: ['status'],
        where: { campaignId: id },
        _count: { _all: true },
      }),
      this.prisma.communication.findMany({
        where: { campaignId: id },
        orderBy: { createdAt: 'desc' },
        take: 25,
        include: { contact: { select: { id: true, firstName: true, lastName: true, email: true } } },
      }),
    ]);

    return {
      ...campaign,
      stats: Object.fromEntries(stats.map((row) => [row.status, row._count._all])),
      recent,
    };
  }

  async create(user: AuthUser, dto: CreateCampaignDto) {
    const campaign = await this.prisma.campaign.create({
      data: {
        organizationId: user.organizationId,
        code: dto.code.toUpperCase(),
        name: dto.name,
        description: dto.description,
        projectId: dto.projectId,
        ownerId: dto.ownerId ?? user.userId,
        channel: dto.channel,
        templateId: dto.templateId,
        contactListId: dto.contactListId,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        status: dto.scheduledAt ? CampaignStatus.SCHEDULED : CampaignStatus.DRAFT,
      },
      include: INCLUDE,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'campaign.create',
      entityType: 'CAMPAIGN',
      entityId: campaign.id,
      newValue: { code: campaign.code, channel: campaign.channel },
    });
    return campaign;
  }

  async update(user: AuthUser, id: string, dto: UpdateCampaignDto) {
    const campaign = await this.requireCampaign(user, id);
    if (campaign.status === CampaignStatus.RUNNING || campaign.status === CampaignStatus.COMPLETED) {
      throw new BadRequestException('A campaign that has started cannot be edited');
    }

    return this.prisma.campaign.update({
      where: { id },
      data: {
        name: dto.name,
        description: dto.description,
        projectId: dto.projectId,
        ownerId: dto.ownerId,
        templateId: dto.templateId,
        contactListId: dto.contactListId,
        scheduledAt: dto.scheduledAt === undefined ? undefined : new Date(dto.scheduledAt),
        status: dto.status,
      },
      include: INCLUDE,
    });
  }

  /**
   * What the audience actually looks like before anyone commits to sending.
   *
   * Every count here answers a question a marketer would otherwise ask after
   * the send: how many were dropped for consent, how many have no address on
   * this channel, and how many already received this campaign. Showing a single
   * "4,520 recipients" and hiding the rest is how a list gets mailed twice.
   */
  async audience(user: AuthUser, id: string): Promise<AudienceBreakdown> {
    const campaign = await this.requireCampaign(user, id);
    if (!campaign.contactListId) throw new BadRequestException('This campaign has no contact list');

    const members = await this.prisma.contactListMember.findMany({
      where: { listId: campaign.contactListId },
      include: { contact: true },
    });

    const alreadySentIds = new Set(
      (
        await this.prisma.communication.findMany({
          where: { campaignId: id, contactId: { not: null } },
          select: { contactId: true },
        })
      ).map((row) => row.contactId as string),
    );

    const breakdown: AudienceBreakdown = {
      total: members.length,
      sendable: 0,
      noConsent: 0,
      noAddress: 0,
      inactive: 0,
      alreadySent: 0,
      samples: [],
    };

    for (const { contact } of members) {
      const reason = this.rejectionReason(contact, campaign.channel, alreadySentIds);
      if (!reason) {
        breakdown.sendable += 1;
        continue;
      }

      if (reason === 'inactive') breakdown.inactive += 1;
      else if (reason === 'no address') breakdown.noAddress += 1;
      else if (reason === 'already sent') breakdown.alreadySent += 1;
      else breakdown.noConsent += 1;

      if (breakdown.samples.length < 20) {
        breakdown.samples.push({
          id: contact.id,
          name: [contact.firstName, contact.lastName].filter(Boolean).join(' '),
          address: campaign.channel === Channel.EMAIL ? contact.email : contact.whatsappNumber,
          reason,
        });
      }
    }

    return breakdown;
  }

  /**
   * Runs the campaign.
   *
   * Recipients are processed one at a time and each result is written before
   * the next send. It is slower than firing them in parallel, and that is the
   * trade being made: if the process dies halfway, the record shows exactly who
   * was reached, and a resend skips them rather than mailing them twice.
   */
  async send(user: AuthUser, id: string, options: { confirmCount: number; limit?: number }) {
    const campaign = await this.requireCampaign(user, id);

    // Cheap checks first, for a message that names what is actually wrong. The
    // guard that matters is the claim further down — these two only catch the
    // unhurried case.
    if (campaign.status === CampaignStatus.RUNNING) {
      throw new BadRequestException('This campaign is already sending');
    }
    if (campaign.status === CampaignStatus.COMPLETED) {
      throw new BadRequestException('This campaign has already been sent');
    }
    if (!campaign.templateId) throw new BadRequestException('Choose a template first');
    if (!campaign.contactListId) throw new BadRequestException('Choose a contact list first');

    await this.templates.requireSendable(user.organizationId, campaign.templateId, campaign.channel);

    const breakdown = await this.audience(user, id);

    // The client sends back the number it showed the user. A mismatch means the
    // audience changed between the confirmation dialog and the click, so the
    // send stops rather than reaching people nobody agreed to.
    if (options.confirmCount !== breakdown.sendable) {
      throw new BadRequestException(
        `The audience changed: it was ${options.confirmCount} when you confirmed and is now ${breakdown.sendable}. Review it and send again.`,
      );
    }
    if (breakdown.sendable === 0) {
      throw new BadRequestException('Nobody in this list can be sent to on this channel');
    }

    // Claim the campaign, and only send if this request is the one that won.
    //
    // The status check at the top of this method is read-then-write: two
    // requests a few milliseconds apart both saw DRAFT, both passed it, and
    // both sent the whole list. Measured, not theorised — six contacts,
    // eleven messages, five of them mailed twice. A double-click on Send is
    // enough, and `allowDuplicate: true` below means the per-message dedupe
    // guard does not catch it either.
    //
    // `updateMany` with the status in the WHERE is atomic: the second request's
    // filter no longer matches once the first commits, so it claims nothing and
    // stops here rather than at the customer's inbox.
    const claimed = await this.prisma.campaign.updateMany({
      where: {
        id,
        organizationId: user.organizationId,
        status: { notIn: [CampaignStatus.RUNNING, CampaignStatus.COMPLETED] },
      },
      data: { status: CampaignStatus.RUNNING, startedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw new BadRequestException('This campaign is already sending');
    }

    const members = await this.prisma.contactListMember.findMany({
      where: { listId: campaign.contactListId },
      include: { contact: true },
      take: options.limit,
    });

    const alreadySentIds = new Set(
      (
        await this.prisma.communication.findMany({
          where: { campaignId: id, contactId: { not: null } },
          select: { contactId: true },
        })
      ).map((row) => row.contactId as string),
    );

    let sent = 0;
    let failed = 0;
    let skipped = 0;

    for (const { contact } of members) {
      if (this.rejectionReason(contact, campaign.channel, alreadySentIds)) {
        skipped += 1;
        continue;
      }

      try {
        const outcome =
          campaign.channel === Channel.EMAIL
            ? await this.communications.sendEmail(user, {
                contactId: contact.id,
                templateId: campaign.templateId,
                campaignId: campaign.id,
                projectId: campaign.projectId ?? undefined,
                allowDuplicate: true,
              })
            : await this.communications.sendWhatsApp(user, {
                contactId: contact.id,
                templateId: campaign.templateId,
                campaignId: campaign.id,
                projectId: campaign.projectId ?? undefined,
                allowDuplicate: true,
              });

        outcome.accepted ? (sent += 1) : (failed += 1);
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `Campaign ${campaign.code} could not send to ${contact.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const completed = await this.prisma.campaign.update({
      where: { id },
      data: {
        status: failed > 0 && sent === 0 ? CampaignStatus.FAILED : CampaignStatus.COMPLETED,
        completedAt: new Date(),
      },
      include: INCLUDE,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'campaign.send',
      entityType: 'CAMPAIGN',
      entityId: id,
      newValue: { sent, failed, skipped, audience: breakdown.sendable },
    });

    if (campaign.ownerId && campaign.ownerId !== user.userId) {
      await this.notifications.notify([
        {
          organizationId: user.organizationId,
          userId: campaign.ownerId,
          type: 'campaign.completed',
          title: `${campaign.name} finished sending`,
          body: `${sent} sent, ${failed} failed, ${skipped} skipped`,
          entityType: 'CAMPAIGN',
          entityId: id,
        },
      ]);
    }

    return { campaign: completed, sent, failed, skipped };
  }

  async pause(user: AuthUser, id: string) {
    const campaign = await this.requireCampaign(user, id);
    if (campaign.status !== CampaignStatus.SCHEDULED && campaign.status !== CampaignStatus.RUNNING) {
      throw new BadRequestException('Only a scheduled or running campaign can be paused');
    }
    return this.prisma.campaign.update({
      where: { id },
      data: { status: CampaignStatus.PAUSED },
      include: INCLUDE,
    });
  }

  async remove(user: AuthUser, id: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { _count: { select: { communications: true } } },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign._count.communications > 0) {
      throw new BadRequestException(
        'This campaign has sent messages against it and cannot be deleted',
      );
    }
    await this.prisma.campaign.delete({ where: { id } });
    return { deleted: true };
  }

  /** Why a contact cannot be sent to, or null when they can. */
  private rejectionReason(
    contact: Contact,
    channel: Channel,
    alreadySent: Set<string>,
  ): string | null {
    if (!contact.isActive) return 'inactive';
    if (alreadySent.has(contact.id)) return 'already sent';

    if (channel === Channel.EMAIL) {
      if (!contact.email) return 'no address';
      if (!contact.emailConsent) return 'no email consent';
      // A bulk campaign is marketing; a one-to-one send from a task is not.
      if (!contact.marketingConsent) return 'no marketing consent';
    } else {
      if (!contact.whatsappNumber) return 'no address';
      if (!contact.whatsappConsent) return 'no WhatsApp opt-in';
    }
    return null;
  }

  private async requireCampaign(user: AuthUser, id: string): Promise<Campaign> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    return campaign;
  }
}
