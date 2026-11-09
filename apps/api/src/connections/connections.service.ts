import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConnectionProvider, ConnectionStatus, DataResidency, Prisma } from '@prisma/client';
import { AuthUser } from '../common/types/auth-user';
import { AuditService } from '../platform/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CredentialVault } from './credential-vault.service';
import { CreateConnectionDto, UpdateConnectionDto } from './dto/connection.dto';

/** The secret fields each provider needs, and which are optional. */
export const SECRET_FIELDS: Record<ConnectionProvider, { required: string[]; optional: string[] }> = {
  SFMC: {
    required: ['clientId', 'clientSecret'],
    optional: ['accountId', 'webhookSecret'],
  },
  SALES_CLOUD: {
    // JWT bearer is the right flow for server-to-server against a customer org:
    // no refresh token to expire, and the customer can revoke the certificate.
    required: ['clientId', 'username', 'privateKey'],
    optional: ['clientSecret', 'password', 'securityToken'],
  },
};

/** Non-secret settings, with the defaults a new connection starts from. */
const CONFIG_DEFAULTS: Record<ConnectionProvider, Record<string, unknown>> = {
  SFMC: {
    authUrl: '',
    restBaseUrl: '',
    soapBaseUrl: '',
    emailDefinitionKey: 'orbit-transactional-email',
    dePrefix: 'APP_',
    // Creating a Data Extension over REST needs its folder id, and SFMC has no
    // REST endpoint that lists Data Extension folders. Blank means "try SOAP",
    // which only works if the client's installed package may read DataFolder.
    folderId: '',
  },
  SALES_CLOUD: {
    loginUrl: 'https://login.salesforce.com',
    apiVersion: 'v62.0',
    // Which objects Orbit writes to. Overridable because a customer may already
    // have a custom object they want the history in.
    contactObject: 'Contact',
    activityObject: 'Task',
  },
};

@Injectable()
export class ConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: CredentialVault,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser) {
    const connections = await this.prisma.projectConnection.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: 'asc' },
      include: { project: { select: { id: true, key: true, name: true } } },
    });

    // `project` is singular now: one client org holds one project. The API
    // still answers with a list so a caller does not have to branch on null.
    return connections.map((connection) => ({
      ...this.public(connection),
      project: connection.project,
      projects: connection.project ? [connection.project] : [],
    }));
  }

  async get(user: AuthUser, id: string) {
    const connection = await this.require(user, id);
    return this.public(connection);
  }

  async create(user: AuthUser, dto: CreateConnectionDto) {
    this.assertSecrets(dto.provider, dto.secrets ?? {}, true);

    const connection = await this.prisma.projectConnection.create({
      data: {
        organizationId: user.organizationId,
        name: dto.name,
        provider: dto.provider,
        config: { ...CONFIG_DEFAULTS[dto.provider], ...(dto.config ?? {}) } as Prisma.InputJsonValue,
        ...this.vault.seal(dto.secrets ?? {}),
      },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'connection.create',
      entityType: 'PROJECT_CONNECTION',
      entityId: connection.id,
      // The names of the fields supplied, never their values.
      newValue: {
        name: connection.name,
        provider: connection.provider,
        secretsProvided: Object.keys(dto.secrets ?? {}),
      },
    });

    return this.public(connection);
  }

  async update(user: AuthUser, id: string, dto: UpdateConnectionDto) {
    const existing = await this.require(user, id);

    // Secrets are merged, not replaced: rotating the client secret should not
    // silently wipe the webhook secret next to it.
    let sealed = {};
    if (dto.secrets && Object.keys(dto.secrets).length > 0) {
      const current = this.vault.open(existing);
      const merged = { ...current, ...dto.secrets };
      this.assertSecrets(existing.provider, merged, false);
      sealed = this.vault.seal(merged);
    }

    const connection = await this.prisma.projectConnection.update({
      where: { id },
      data: {
        name: dto.name,
        config: dto.config
          ? ({ ...(existing.config as object), ...dto.config } as Prisma.InputJsonValue)
          : undefined,
        ...sealed,
        // Any credential or endpoint change invalidates the last test result.
        ...(dto.secrets || dto.config
          ? { status: ConnectionStatus.UNTESTED, lastTestResult: Prisma.DbNull }
          : {}),
        ...(dto.isDisabled === undefined
          ? {}
          : { status: dto.isDisabled ? ConnectionStatus.DISABLED : ConnectionStatus.UNTESTED }),
      },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'connection.update',
      entityType: 'PROJECT_CONNECTION',
      entityId: id,
      newValue: {
        name: connection.name,
        configChanged: Boolean(dto.config),
        secretsRotated: Object.keys(dto.secrets ?? {}),
      },
    });

    return this.public(connection);
  }

  async remove(user: AuthUser, id: string) {
    const connection = await this.prisma.projectConnection.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { project: { select: { key: true, name: true } } },
    });
    if (!connection) throw new NotFoundException('Connection not found');

    // Deleting a connection out from under a live project would leave its
    // contacts pointing at an org Orbit can no longer reach.
    if (connection.project) {
      throw new BadRequestException(
        `${connection.project.key} — ${connection.project.name} still stores its data here. ` +
          'Move it to another client org, or back to Orbit storage, first.',
      );
    }

    await this.prisma.projectConnection.delete({ where: { id } });
    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'connection.delete',
      entityType: 'PROJECT_CONNECTION',
      entityId: id,
      oldValue: { name: connection.name, provider: connection.provider },
    });
    return { deleted: true };
  }

  /** Points a project at a client org, or back at Orbit's own storage. */
  async assignToProject(
    user: AuthUser,
    projectId: string,
    input: { dataResidency: DataResidency; connectionId?: string | null },
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, organizationId: user.organizationId },
      include: { _count: { select: { contacts: true } } },
    });
    if (!project) throw new NotFoundException('Project not found');

    if (input.dataResidency === DataResidency.NATIVE) {
      if (project.dataResidency !== DataResidency.NATIVE && project._count.contacts > 0) {
        throw new BadRequestException(
          'This project already stores contacts in a client org. Moving it back to Orbit storage would strand those records — export them first.',
        );
      }
    } else {
      if (!input.connectionId) {
        throw new BadRequestException('Choose the client org this project writes to');
      }
      const connection = await this.require(user, input.connectionId);

      const expected =
        input.dataResidency === DataResidency.SFMC
          ? ConnectionProvider.SFMC
          : ConnectionProvider.SALES_CLOUD;
      if (connection.provider !== expected) {
        throw new BadRequestException(
          `That connection is ${connection.provider}, but the project is set to store data in ${input.dataResidency}`,
        );
      }
      if (connection.status === ConnectionStatus.DISABLED) {
        throw new BadRequestException('That connection is disabled');
      }

      // One client org, one project. The unique index is what actually
      // enforces it — two operators assigning at once would both pass this
      // read — but a named message beats a constraint violation, and it can
      // say *which* project is already there.
      const taken = await this.prisma.project.findFirst({
        where: { connectionId: input.connectionId, id: { not: projectId } },
        select: { key: true, name: true },
      });
      if (taken) {
        throw new BadRequestException(
          `"${connection.name}" already stores ${taken.key} — ${taken.name}. ` +
            'A client org holds one project; connect another org for this one.',
        );
      }
    }

    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: {
        dataResidency: input.dataResidency,
        connectionId: input.dataResidency === DataResidency.NATIVE ? null : input.connectionId,
      },
      include: { connection: { select: { id: true, name: true, provider: true } } },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'project.residency',
      entityType: 'PROJECT',
      entityId: projectId,
      oldValue: { dataResidency: project.dataResidency, connectionId: project.connectionId },
      newValue: { dataResidency: updated.dataResidency, connectionId: updated.connectionId },
    });

    return updated;
  }

  /** Marks a connection healthy or not after a test or a failed call. */
  async recordHealth(id: string, ok: boolean, result: unknown) {
    await this.prisma.projectConnection.update({
      where: { id },
      data: {
        status: ok ? ConnectionStatus.CONNECTED : ConnectionStatus.FAILED,
        isDegraded: !ok,
        lastTestedAt: new Date(),
        lastTestResult: result as Prisma.InputJsonValue,
      },
    });
  }

  private async require(user: AuthUser, id: string) {
    const connection = await this.prisma.projectConnection.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!connection) throw new NotFoundException('Connection not found');
    return connection;
  }

  private assertSecrets(
    provider: ConnectionProvider,
    secrets: Record<string, string>,
    isCreate: boolean,
  ): void {
    const { required, optional } = SECRET_FIELDS[provider];

    const unknown = Object.keys(secrets).filter(
      (field) => !required.includes(field) && !optional.includes(field),
    );
    if (unknown.length > 0) {
      throw new BadRequestException(`${provider} has no credential called ${unknown.join(', ')}`);
    }

    if (isCreate) {
      const missing = required.filter((field) => !secrets[field]);
      if (missing.length > 0) {
        throw new BadRequestException(`${provider} needs ${missing.join(', ')}`);
      }
    }
  }

  /** The API-safe shape: configuration and which secrets exist, never values. */
  private public(connection: {
    id: string;
    name: string;
    provider: ConnectionProvider;
    config: unknown;
    status: ConnectionStatus;
    isDegraded: boolean;
    lastTestedAt: Date | null;
    lastTestResult: unknown;
    secretCipher: string | null;
    secretIv: string | null;
    secretTag: string | null;
  }) {
    const fields = SECRET_FIELDS[connection.provider];
    return {
      id: connection.id,
      name: connection.name,
      provider: connection.provider,
      config: connection.config,
      status: connection.status,
      isDegraded: connection.isDegraded,
      lastTestedAt: connection.lastTestedAt,
      lastTestResult: connection.lastTestResult,
      credentials: this.vault.describe(connection, [...fields.required, ...fields.optional]),
      requiredCredentials: fields.required,
      optionalCredentials: fields.optional,
    };
  }
}
