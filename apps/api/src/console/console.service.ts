import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConnectionProvider, ConnectionStatus, DataResidency, Prisma } from '@prisma/client';
import { ConnectionsService, SECRET_FIELDS } from '../connections/connections.service';
import { CredentialVault } from '../connections/credential-vault.service';
import { StorageRouter } from '../connections/storage-router.service';
import { SfmcConnectionService } from '../integrations/sfmc/sfmc-connection.service';
import { SfmcCredentialResolver } from '../integrations/sfmc/sfmc-credentials';
import { SalesCloudCredentialResolver } from '../integrations/salescloud/salescloud-credentials';
import { SalesCloudRecordsService } from '../integrations/salescloud/salescloud-records.service';
import { SfmcDataExtensionService } from '../integrations/sfmc/sfmc-data-extension.service';
import { SfmcEmailService } from '../integrations/sfmc/sfmc-email.service';
import { SsjsEndpointGenerator } from '../integrations/sfmc/ssjs-endpoint.generator';
import { PrismaService } from '../prisma/prisma.service';
import { OperatorIdentity } from './console-auth.service';

/**
 * The control plane: what Paarsiv operates, across every client.
 *
 * Nothing here is reachable with a workspace token. The operator picks the
 * tenant explicitly on every call rather than carrying one in a session, which
 * keeps "which client am I changing?" an answered question in the request and
 * in the audit line, instead of a piece of hidden state on the screen.
 */
@Injectable()
export class ConsoleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
    private readonly vault: CredentialVault,
    private readonly router: StorageRouter,
    private readonly sfmcTest: SfmcConnectionService,
    private readonly sfmcCredentials: SfmcCredentialResolver,
    private readonly dataExtensions: SfmcDataExtensionService,
    private readonly sfmcEmail: SfmcEmailService,
    private readonly ssjs: SsjsEndpointGenerator,
    private readonly salesCloud: SalesCloudCredentialResolver,
    private readonly salesCloudRecords: SalesCloudRecordsService,
  ) {}

  /** Every workspace, with enough to see which need attention. */
  async tenants() {
    const organizations = await this.prisma.organization.findMany({
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { users: true, projects: true, contacts: true, communications: true } },
        connections: {
          select: { id: true, name: true, provider: true, status: true, isDegraded: true },
        },
        projects: {
          select: { id: true, key: true, name: true, dataResidency: true, connectionId: true },
          orderBy: { key: 'asc' },
        },
      },
    });

    return organizations.map((organization) => ({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      isActive: organization.isActive,
      createdAt: organization.createdAt,
      counts: organization._count,
      connections: organization.connections,
      projects: organization.projects,
      // What an operator scans for: a project told to use a client org that is
      // not configured, or a connection that failed its last test.
      warnings: [
        ...organization.projects
          .filter((project) => project.dataResidency !== DataResidency.NATIVE && !project.connectionId)
          .map((project) => `${project.key} has no client org attached`),
        ...organization.connections
          .filter((connection) => connection.status === ConnectionStatus.FAILED)
          .map((connection) => `${connection.name} failed its last test`),
      ],
    }));
  }

  async tenant(organizationId: string) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        projects: {
          orderBy: { key: 'asc' },
          include: {
            connection: { select: { id: true, name: true, provider: true, status: true } },
            _count: { select: { tasks: true, contacts: true } },
          },
        },
        _count: { select: { users: true, projects: true, contacts: true, communications: true } },
      },
    });
    if (!organization) throw new NotFoundException('Workspace not found');

    const connections = await this.prisma.projectConnection.findMany({
      where: { organizationId },
      orderBy: { name: 'asc' },
      include: { project: { select: { id: true, key: true, name: true } } },
    });

    return {
      ...organization,
      connections: connections.map((connection) => ({
        id: connection.id,
        name: connection.name,
        provider: connection.provider,
        config: connection.config,
        status: connection.status,
        isDegraded: connection.isDegraded,
        lastTestedAt: connection.lastTestedAt,
        lastTestResult: connection.lastTestResult,
        // One client org, one project — null until it is assigned.
        project: connection.project,
        credentials: this.vault.describe(connection, [
          ...SECRET_FIELDS[connection.provider].required,
          ...SECRET_FIELDS[connection.provider].optional,
        ]),
        requiredCredentials: SECRET_FIELDS[connection.provider].required,
        optionalCredentials: SECRET_FIELDS[connection.provider].optional,
      })),
    };
  }

  /**
   * Console calls reuse the tenant services by presenting a synthetic identity
   * carrying the permissions those services check. The operator's real name is
   * what lands in the audit log, so a change is always attributable to a person
   * rather than to "the system".
   */
  private asTenantActor(operator: OperatorIdentity, organizationId: string) {
    return {
      userId: `operator:${operator.name} <${operator.email}>`,
      organizationId,
      name: `${operator.name} (Paarsiv)`,
      email: operator.email,
      role: 'SUPER_ADMIN' as const,
      permissions: ['integrations.manage', 'projects.manage', 'projects.read.all', 'settings.manage'],
    };
  }

  async listConnections(operator: OperatorIdentity, organizationId: string) {
    return this.connections.list(this.asTenantActor(operator, organizationId));
  }

  async createConnection(
    operator: OperatorIdentity,
    organizationId: string,
    dto: { name: string; provider: ConnectionProvider; config?: Record<string, unknown>; secrets?: Record<string, string> },
  ) {
    await this.requireTenant(organizationId);
    return this.connections.create(this.asTenantActor(operator, organizationId), dto);
  }

  async updateConnection(
    operator: OperatorIdentity,
    organizationId: string,
    id: string,
    dto: { name?: string; config?: Record<string, unknown>; secrets?: Record<string, string>; isDisabled?: boolean },
  ) {
    const result = await this.connections.update(
      this.asTenantActor(operator, organizationId),
      id,
      dto,
    );
    // Credentials may have changed, so the cached resolution must not survive.
    this.router.invalidate(organizationId);
    return result;
  }

  async removeConnection(operator: OperatorIdentity, organizationId: string, id: string) {
    const result = await this.connections.remove(this.asTenantActor(operator, organizationId), id);
    this.router.invalidate(organizationId);
    return result;
  }

  async setResidency(
    operator: OperatorIdentity,
    organizationId: string,
    projectId: string,
    input: { dataResidency: DataResidency; connectionId?: string },
  ) {
    const result = await this.connections.assignToProject(
      this.asTenantActor(operator, organizationId),
      projectId,
      input,
    );
    this.router.invalidate(organizationId, projectId);
    return result;
  }

  async testConnection(operator: OperatorIdentity, organizationId: string, connectionId: string) {
    const connection = await this.prisma.projectConnection.findFirst({
      where: { id: connectionId, organizationId },
    });
    if (!connection) throw new NotFoundException('Connection not found in that workspace');

    const target = {
      projectId: null,
      projectKey: null,
      residency:
        connection.provider === ConnectionProvider.SFMC
          ? DataResidency.SFMC
          : DataResidency.SALES_CLOUD,
      connection: { ...connection, secrets: this.vault.open(connection) },
      isNative: false,
      isDegraded: connection.isDegraded,
    };

    const result =
      connection.provider === ConnectionProvider.SALES_CLOUD
        ? await this.salesCloudRecords.test(this.salesCloud.fromTarget(target))
        : await this.sfmcTest.test(this.sfmcCredentials.fromTarget(target));

    await this.connections.recordHealth(connectionId, result.ok, result);
    return result;
  }

  async provision(operator: OperatorIdentity, organizationId: string, connectionId: string) {
    const credentials = await this.credentialsFor(organizationId, connectionId);
    const result = await this.dataExtensions.provision(credentials);
    // The tables and the thing that sends through them are one setup step, not
    // two: a connection with all thirteen extensions and no send definition
    // provisions "successfully" and then fails its own test.
    const sendDefinition = await this.sfmcEmail.ensureSendDefinition(credentials);
    return { ...result, sendDefinition, connection: credentials.label };
  }

  /**
   * The SSJS page for a client's own Marketing Cloud.
   *
   * Generated per connection because the Data Extension prefix differs — FNP's
   * page must not be able to read Cobb Italy's rows even if the URL leaks.
   */
  async ssjsEndpoint(organizationId: string, connectionId: string) {
    const credentials = await this.credentialsFor(organizationId, connectionId);
    return this.ssjs.generate(credentials);
  }

  /** Every connection across every tenant, tested in one pass. */
  async healthSweep() {
    const connections = await this.prisma.projectConnection.findMany({
      where: { provider: ConnectionProvider.SFMC, status: { not: ConnectionStatus.DISABLED } },
      include: { organization: { select: { id: true, name: true } } },
    });

    const results = [];
    for (const connection of connections) {
      try {
        const credentials = await this.credentialsFor(connection.organizationId, connection.id);
        const result = await this.sfmcTest.test(credentials);
        await this.connections.recordHealth(connection.id, result.ok, result);
        results.push({
          tenant: connection.organization.name,
          connection: connection.name,
          ok: result.ok,
          mock: result.mock,
          checks: result.checks,
        });
      } catch (error) {
        results.push({
          tenant: connection.organization.name,
          connection: connection.name,
          ok: false,
          mock: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return results;
  }

  /** Audit across every tenant — the operator view of who changed what. */
  async audit(filters: { organizationId?: string; action?: string }, take = 100) {
    const where: Prisma.AuditLogWhereInput = {
      ...(filters.organizationId ? { organizationId: filters.organizationId } : {}),
      ...(filters.action ? { action: { contains: filters.action, mode: 'insensitive' } } : {}),
    };

    return this.prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      include: {
        organization: { select: { id: true, name: true } },
        actor: { select: { id: true, name: true, email: true } },
      },
    });
  }

  /** SFMC credentials for a connection — used by provisioning and the SSJS page. */
  private async credentialsFor(organizationId: string, connectionId: string) {
    const connection = await this.prisma.projectConnection.findFirst({
      where: { id: connectionId, organizationId },
    });
    if (!connection) throw new NotFoundException('Connection not found in that workspace');
    if (connection.provider !== ConnectionProvider.SFMC) {
      throw new BadRequestException(
        'Data Extensions and the SSJS page are Marketing Cloud only. A Sales Cloud org needs its External ID field created instead — the connection test names it.',
      );
    }

    return this.sfmcCredentials.fromTarget({
      projectId: null,
      projectKey: null,
      residency: DataResidency.SFMC,
      connection: { ...connection, secrets: this.vault.open(connection) },
      isNative: false,
      isDegraded: connection.isDegraded,
    });
  }

  private async requireTenant(organizationId: string) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!organization) throw new NotFoundException('Workspace not found');
  }
}
