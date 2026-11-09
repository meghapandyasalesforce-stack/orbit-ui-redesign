import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConnectionProvider, DataResidency, ProjectConnection } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CredentialVault } from './credential-vault.service';

export interface ResolvedTarget {
  projectId: string | null;
  projectKey: string | null;
  residency: DataResidency;
  connection: (ProjectConnection & { secrets: Record<string, string> }) | null;
  /** True when records are written to Orbit's database and nowhere else. */
  isNative: boolean;
  /** True when the client org is known to be unreachable right now. */
  isDegraded: boolean;
}

/**
 * Decides where one project's customer records go.
 *
 * This is the single place that answers "FNP or Cobb Italy?". Every repository
 * asks it, so adding a third kind of backend — or moving one client from Sales
 * Cloud to Marketing Cloud — is a configuration change rather than a code
 * change in a dozen services.
 *
 * Resolution is cached for the life of a request. A bulk send to two hundred
 * contacts in one project must not decrypt the same credentials two hundred
 * times, and the cache is deliberately short-lived so a credential rotation
 * takes effect on the next request rather than after a restart.
 */
@Injectable()
export class StorageRouter {
  private readonly logger = new Logger(StorageRouter.name);
  private readonly cache = new Map<string, { target: ResolvedTarget; expiresAt: number }>();
  private static readonly TTL_MS = 30_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: CredentialVault,
  ) {}

  async forProject(organizationId: string, projectId: string | null | undefined): Promise<ResolvedTarget> {
    // No project means the shared, Orbit-native book — a contact who does not
    // belong to any client's org.
    if (!projectId) {
      return {
        projectId: null,
        projectKey: null,
        residency: DataResidency.NATIVE,
        connection: null,
        isNative: true,
        isDegraded: false,
      };
    }

    const cacheKey = `${organizationId}:${projectId}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.target;

    const project = await this.prisma.project.findFirst({
      where: { id: projectId, organizationId },
      select: {
        id: true,
        key: true,
        dataResidency: true,
        connection: true,
      },
    });
    if (!project) throw new BadRequestException('Project not found');

    let target: ResolvedTarget;

    if (project.dataResidency === DataResidency.NATIVE || !project.connection) {
      // A project set to a client org but with no connection attached is a
      // misconfiguration, not a reason to quietly write somewhere else.
      if (project.dataResidency !== DataResidency.NATIVE) {
        throw new BadRequestException(
          `${project.key} is set to store data in ${project.dataResidency} but has no connection attached. Fix it in Admin → Connections.`,
        );
      }
      target = {
        projectId: project.id,
        projectKey: project.key,
        residency: DataResidency.NATIVE,
        connection: null,
        isNative: true,
        isDegraded: false,
      };
    } else {
      target = {
        projectId: project.id,
        projectKey: project.key,
        residency: project.dataResidency,
        connection: {
          ...project.connection,
          secrets: this.vault.open(project.connection),
        },
        isNative: false,
        isDegraded: project.connection.isDegraded,
      };
    }

    this.cache.set(cacheKey, { target, expiresAt: Date.now() + StorageRouter.TTL_MS });
    return target;
  }

  /**
   * Groups a set of projects by where they write, so a job touching several
   * clients opens each org once instead of per record.
   */
  async groupByTarget(
    organizationId: string,
    projectIds: (string | null)[],
  ): Promise<Map<string, { target: ResolvedTarget; projectIds: (string | null)[] }>> {
    const groups = new Map<string, { target: ResolvedTarget; projectIds: (string | null)[] }>();

    for (const projectId of new Set(projectIds)) {
      const target = await this.forProject(organizationId, projectId);
      const key = target.connection?.id ?? 'native';
      const group = groups.get(key) ?? { target, projectIds: [] };
      group.projectIds.push(projectId);
      groups.set(key, group);
    }
    return groups;
  }

  /** Dropped after a credential change so the next call re-reads them. */
  invalidate(organizationId: string, projectId?: string): void {
    if (projectId) {
      this.cache.delete(`${organizationId}:${projectId}`);
      return;
    }
    for (const key of this.cache.keys()) {
      if (key.startsWith(`${organizationId}:`)) this.cache.delete(key);
    }
  }

  /** Human-readable, for the admin screen and for error messages. */
  describe(target: ResolvedTarget): string {
    if (target.isNative) return 'Orbit storage';
    const provider =
      target.connection?.provider === ConnectionProvider.SFMC ? 'Marketing Cloud' : 'Sales Cloud';
    return `${target.connection?.name} (${provider})`;
  }
}
