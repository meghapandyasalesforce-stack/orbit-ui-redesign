import { Injectable } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import { PaginationQuery } from '../common/lib/pagination';
import { AuthUser } from '../common/types/auth-user';
import { ContactRepository } from '../contacts/contact.repository';
import { ConnectionsService } from '../connections/connections.service';
import { CredentialVault } from '../connections/credential-vault.service';
import { DATA_EXTENSIONS } from '../integrations/sfmc/data-extensions.catalog';
import { SfmcCredentialResolver } from '../integrations/sfmc/sfmc-credentials';
import { SfmcConnectionService } from '../integrations/sfmc/sfmc-connection.service';
import { SfmcDataExtensionService } from '../integrations/sfmc/sfmc-data-extension.service';
import { SfmcEmailService } from '../integrations/sfmc/sfmc-email.service';
import { deKey, sfmcConfig } from '../integrations/sfmc/sfmc.config';
import { WhatsAppProvider } from '../integrations/whatsapp/whatsapp.provider';
import { AuditService } from '../platform/audit.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sfmcConnection: SfmcConnectionService,
    private readonly dataExtensions: SfmcDataExtensionService,
    private readonly sfmcEmail: SfmcEmailService,
    private readonly whatsapp: WhatsAppProvider,
    private readonly contacts: ContactRepository,
    private readonly audit: AuditService,
    private readonly credentials: SfmcCredentialResolver,
    private readonly connections: ConnectionsService,
    private readonly vault: CredentialVault,
  ) {}

  async organization(user: AuthUser) {
    const organization = await this.prisma.organization.findUniqueOrThrow({
      where: { id: user.organizationId },
      include: {
        _count: {
          select: { users: true, projects: true, tasks: true, contacts: true, communications: true },
        },
      },
    });
    return organization;
  }

  async updateOrganization(user: AuthUser, data: { name?: string; timezone?: string; setupStep?: number }) {
    const organization = await this.prisma.organization.update({
      where: { id: user.organizationId },
      data,
    });
    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'organization.update',
      entityType: 'ORGANIZATION',
      entityId: organization.id,
      newValue: data,
    });
    return organization;
  }

  /**
   * Integration settings visible to an admin.
   *
   * Only non-secret configuration is stored per tenant and returned here. The
   * client id and secret live in the backend environment and are reported as
   * "configured or not" — never echoed. An admin screen that can display a
   * secret is a screen that can leak one.
   */
  async integrations(user: AuthUser) {
    const stored = await this.prisma.integrationConfig.findMany({
      where: { organizationId: user.organizationId },
    });
    const sfmc = sfmcConfig();

    return {
      sfmc: {
        ...(stored.find((row) => row.provider === IntegrationProvider.SFMC) ?? {}),
        environment: {
          mock: sfmc.mock,
          mirrorAppRecords: sfmc.mirrorAppRecords,
          dePrefix: sfmc.dePrefix,
          emailDefinitionKey: sfmc.emailDefinitionKey,
          authHost: safeHost(sfmc.authUrl),
          restHost: safeHost(sfmc.restBaseUrl),
          accountId: sfmc.accountId ? 'configured' : 'not set',
          clientId: sfmc.clientId ? 'configured' : 'not set',
          clientSecret: sfmc.clientSecret ? 'configured' : 'not set',
        },
      },
      whatsapp: {
        ...(stored.find((row) => row.provider === IntegrationProvider.META_WHATSAPP) ?? {}),
        environment: {
          mock: process.env.MOCK_WHATSAPP === 'true',
          apiVersion: process.env.WHATSAPP_API_VERSION ?? 'v21.0',
          phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ? 'configured' : 'not set',
          businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ? 'configured' : 'not set',
          accessToken: process.env.WHATSAPP_ACCESS_TOKEN ? 'configured' : 'not set',
          appSecret: process.env.WHATSAPP_APP_SECRET ? 'configured' : 'not set',
        },
      },
      // The whole catalogue, each row saying whether it goes to Salesforce at
      // all. An admin asking "what of ours ends up in the client's org?"
      // deserves the answer on the screen, not a list that implies everything.
      dataExtensions: DATA_EXTENSIONS.map((definition) => ({
        key: deKey(definition.key),
        role: definition.role,
        scope: definition.scope,
        storedIn: definition.scope === 'CLIENT' ? 'Client Salesforce org' : 'Orbit database only',
        description: definition.description,
        fields: definition.fields.length,
      })),
    };
  }

  async updateIntegration(
    user: AuthUser,
    provider: IntegrationProvider,
    data: { config?: Record<string, unknown>; isEnabled?: boolean; mockMode?: boolean },
  ) {
    const saved = await this.prisma.integrationConfig.upsert({
      where: { organizationId_provider: { organizationId: user.organizationId, provider } },
      create: {
        organizationId: user.organizationId,
        provider,
        config: (data.config ?? {}) as never,
        isEnabled: data.isEnabled ?? false,
        mockMode: data.mockMode ?? true,
      },
      update: {
        ...(data.config ? { config: data.config as never } : {}),
        ...(data.isEnabled === undefined ? {} : { isEnabled: data.isEnabled }),
        ...(data.mockMode === undefined ? {} : { mockMode: data.mockMode }),
      },
    });

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'integration.update',
      entityType: 'INTEGRATION',
      entityId: saved.id,
      newValue: { provider, isEnabled: saved.isEnabled, mockMode: saved.mockMode },
    });
    return saved;
  }

  /**
   * Tests the workspace credentials, and every client connection alongside
   * them. An agency needs to know which client org is broken, not that "SFMC"
   * is — the answer is almost always one tenant out of five.
   */
  async testSfmc(user: AuthUser, connectionId?: string) {
    if (connectionId) {
      const connection = await this.connections.get(user, connectionId);
      const credentials = await this.credentialsForConnection(user, connectionId);
      const result = await this.sfmcConnection.test(credentials);
      await this.connections.recordHealth(connectionId, result.ok, result);
      return { ...result, connectionId, connectionName: connection.name };
    }

    const result = await this.sfmcConnection.test(this.credentials.fromEnvironment());
    await this.recordTest(user, IntegrationProvider.SFMC, result);
    return result;
  }

  /** Every client org at once, so a failure names the client. */
  async testAllConnections(user: AuthUser) {
    const connections = await this.connections.list(user);
    const results = [];

    for (const connection of connections.filter((row) => row.provider === 'SFMC')) {
      const credentials = await this.credentialsForConnection(user, connection.id);
      const result = await this.sfmcConnection.test(credentials);
      await this.connections.recordHealth(connection.id, result.ok, result);
      results.push({ connectionId: connection.id, connectionName: connection.name, ...result });
    }
    return results;
  }

  async testWhatsApp(user: AuthUser) {
    const result = await this.whatsapp.testConnection();
    await this.recordTest(user, IntegrationProvider.META_WHATSAPP, result);
    return result;
  }

  async provisionDataExtensions(user: AuthUser, connectionId?: string) {
    const credentials = connectionId
      ? await this.credentialsForConnection(user, connectionId)
      : this.credentials.fromEnvironment();

    const result = await this.dataExtensions.provision(credentials);
    // The tables and the send definition are one setup step, not two.
    const sendDefinition = await this.sfmcEmail.ensureSendDefinition(credentials);
    const outcome = { ...result, sendDefinition, connection: credentials.label };

    await this.audit.record({
      organizationId: user.organizationId,
      actorId: user.userId,
      action: 'sfmc.provision',
      entityType: 'INTEGRATION',
      entityId: connectionId ?? 'SFMC',
      newValue: outcome,
    });
    return outcome;
  }

  /** Re-pushes every contact to Marketing Cloud after a failed mirror window. */
  async resyncContacts(user: AuthUser) {
    return this.contacts.resyncAll(user.organizationId);
  }

  async auditLog(
    user: AuthUser,
    filters: { entityType?: string; entityId?: string; actorId?: string; action?: string },
    pagination: PaginationQuery,
  ) {
    return this.audit.list(user.organizationId, filters, pagination);
  }

  /** Everything the first-run wizard needs to know about what is already done. */
  async setupState(user: AuthUser) {
    const [organization, users, projects, contacts, templates, integrations] = await Promise.all([
      this.prisma.organization.findUniqueOrThrow({ where: { id: user.organizationId } }),
      this.prisma.user.count({ where: { organizationId: user.organizationId, isActive: true } }),
      this.prisma.project.count({ where: { organizationId: user.organizationId } }),
      this.prisma.contact.count({ where: { organizationId: user.organizationId } }),
      this.prisma.template.count({ where: { organizationId: user.organizationId } }),
      this.prisma.integrationConfig.findMany({ where: { organizationId: user.organizationId } }),
    ]);

    return {
      setupStep: organization.setupStep,
      organization: { name: organization.name, timezone: organization.timezone },
      completed: {
        organization: Boolean(organization.name),
        team: users > 1,
        sfmc: integrations.some((row) => row.provider === IntegrationProvider.SFMC && row.isEnabled),
        whatsapp: integrations.some(
          (row) => row.provider === IntegrationProvider.META_WHATSAPP && row.isEnabled,
        ),
        project: projects > 0,
        contacts: contacts > 0,
        templates: templates > 0,
      },
    };
  }

  /** Resolves one connection's credentials through a project that uses it. */
  private async credentialsForConnection(user: AuthUser, connectionId: string) {
    const project = await this.prisma.project.findFirst({
      where: { organizationId: user.organizationId, connectionId },
      select: { id: true },
    });

    // A connection with no project attached yet is still testable: the router
    // is asked for it directly rather than through a project.
    if (project) return this.credentials.forProject(user.organizationId, project.id);

    const connection = await this.prisma.projectConnection.findFirstOrThrow({
      where: { id: connectionId, organizationId: user.organizationId },
    });
    return this.credentials.fromTarget({
      projectId: null,
      projectKey: null,
      residency: 'SFMC',
      connection: { ...connection, secrets: this.vault.open(connection) },
      isNative: false,
      isDegraded: connection.isDegraded,
    });
  }

  private async recordTest(
    user: AuthUser,
    provider: IntegrationProvider,
    result: { ok: boolean; mock: boolean; checks: unknown },
  ): Promise<void> {
    await this.prisma.integrationConfig.upsert({
      where: { organizationId_provider: { organizationId: user.organizationId, provider } },
      create: {
        organizationId: user.organizationId,
        provider,
        isEnabled: result.ok,
        mockMode: result.mock,
        lastTestedAt: new Date(),
        lastTestResult: result as never,
      },
      update: { lastTestedAt: new Date(), lastTestResult: result as never },
    });
  }
}

/** Hostname only — the full URL can carry a tenant subdomain worth not logging. */
function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'not set';
  }
}
