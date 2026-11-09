import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../common/types/auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectScopeService } from '../projects/project-scope.service';

export interface SearchHit {
  type: 'TASK' | 'PROJECT' | 'CONTACT' | 'USER' | 'COMMUNICATION' | 'TEMPLATE' | 'COMMENT';
  id: string;
  title: string;
  subtitle?: string;
  href: string;
  badge?: string;
}

const FILTER_KEYS = ['project', 'status', 'assignee', 'type', 'priority', 'label', 'is'] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

interface ParsedQuery {
  text: string;
  filters: Partial<Record<FilterKey, string>>;
}

/**
 * One search box over everything, with Jira-style filters.
 *
 *   project:FNP status:IN_PROGRESS assignee:shubham bounce
 *
 * The filters are parsed out first and applied as real WHERE clauses; whatever
 * is left is the free-text part. A filter the parser does not recognise is left
 * in the text rather than silently dropped — a typo should return odd results,
 * not confidently wrong ones.
 */
@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ProjectScopeService,
  ) {}

  parse(raw: string): ParsedQuery {
    const filters: Partial<Record<FilterKey, string>> = {};
    const words: string[] = [];

    for (const token of raw.trim().split(/\s+/).filter(Boolean)) {
      const match = /^(\w+):(.+)$/.exec(token);
      if (match && (FILTER_KEYS as readonly string[]).includes(match[1].toLowerCase())) {
        filters[match[1].toLowerCase() as FilterKey] = match[2];
      } else {
        words.push(token);
      }
    }
    return { text: words.join(' '), filters };
  }

  async search(user: AuthUser, raw: string, limit = 8): Promise<{ hits: SearchHit[]; parsed: ParsedQuery }> {
    const parsed = this.parse(raw);
    if (!parsed.text && Object.keys(parsed.filters).length === 0) {
      return { hits: [], parsed };
    }

    const organizationId = user.organizationId;
    const text = parsed.text;
    const contains = { contains: text, mode: 'insensitive' as const };

    const assigneeId = parsed.filters.assignee
      ? await this.resolveUserId(organizationId, parsed.filters.assignee)
      : undefined;
    const projectId = parsed.filters.project
      ? await this.resolveProjectId(organizationId, parsed.filters.project)
      : undefined;

    // Without this, a restricted project's issue titles are one search away.
    const scope = await this.scope.filter(user);
    const nullableScope = await this.scope.filterNullable(user);
    const visibleIds = await this.scope.visibleProjectIds(user);

    const taskWhere: Prisma.TaskWhereInput = {
      organizationId,
      ...scope,
      ...(projectId ? { projectId } : {}),
      ...(assigneeId ? { assigneeId } : {}),
      ...(parsed.filters.status ? { status: { name: parsed.filters.status.replace(/_/g, ' ') } } : {}),
      ...(parsed.filters.type ? { type: parsed.filters.type.toUpperCase() as never } : {}),
      ...(parsed.filters.priority ? { priority: parsed.filters.priority.toUpperCase() as never } : {}),
      ...(parsed.filters.label ? { labels: { some: { label: { name: parsed.filters.label } } } } : {}),
      ...(parsed.filters.is === 'overdue'
        ? { dueDate: { lt: new Date() }, status: { category: { notIn: ['DONE', 'CANCELLED'] } } }
        : {}),
      ...(text
        ? { OR: [{ key: { contains: text.toUpperCase() } }, { title: contains }, { description: contains }] }
        : {}),
    };

    const canSeeContacts = user.permissions.includes('contacts.read');
    const canSeeComms = user.permissions.includes('comms.read');

    const [tasks, projects, contacts, people, comms, templates, comments] = await Promise.all([
      this.prisma.task.findMany({
        where: taskWhere,
        take: limit,
        orderBy: { updatedAt: 'desc' },
        include: { status: true, assignee: { select: { name: true } } },
      }),
      text
        ? this.prisma.project.findMany({
            where: {
              organizationId,
              ...(visibleIds === null ? {} : { id: { in: visibleIds } }),
              OR: [{ name: contains }, { key: { contains: text.toUpperCase() } }],
            },
            take: 5,
          })
        : [],
      text && canSeeContacts
        ? this.prisma.contact.findMany({
            where: {
              organizationId,
              ...nullableScope,
              OR: [
                { firstName: contains },
                { lastName: contains },
                { email: contains },
                { company: contains },
                { whatsappNumber: { contains: text } },
              ],
            },
            take: 5,
          })
        : [],
      text
        ? this.prisma.user.findMany({
            where: { organizationId, OR: [{ name: contains }, { email: contains }] },
            take: 4,
          })
        : [],
      text && canSeeComms
        ? this.prisma.communication.findMany({
            where: {
              organizationId,
              ...nullableScope,
              OR: [{ subject: contains }, { bodyPreview: contains }, { toAddress: contains }],
            },
            take: 5,
            orderBy: { createdAt: 'desc' },
          })
        : [],
      text
        ? this.prisma.template.findMany({
            where: { organizationId, OR: [{ name: contains }, { subject: contains }] },
            take: 4,
          })
        : [],
      text
        ? this.prisma.comment.findMany({
            where: {
              organizationId,
              body: contains,
              isInternal: false,
              ...(visibleIds === null ? {} : { task: { projectId: { in: visibleIds } } }),
            },
            take: 4,
            orderBy: { createdAt: 'desc' },
            include: { task: { select: { key: true, id: true } } },
          })
        : [],
    ]);

    const hits: SearchHit[] = [
      ...tasks.map((task) => ({
        type: 'TASK' as const,
        id: task.id,
        title: task.title,
        subtitle: `${task.key} · ${task.status.name}${task.assignee ? ` · ${task.assignee.name}` : ''}`,
        href: `/tasks/${task.key}`,
        badge: task.key,
      })),
      ...projects.map((project) => ({
        type: 'PROJECT' as const,
        id: project.id,
        title: project.name,
        subtitle: `${project.key} · ${project.status}`,
        href: `/projects/${project.id}`,
        badge: project.key,
      })),
      ...contacts.map((contact) => ({
        type: 'CONTACT' as const,
        id: contact.id,
        title: [contact.firstName, contact.lastName].filter(Boolean).join(' '),
        subtitle: [contact.email, contact.company].filter(Boolean).join(' · '),
        href: `/contacts?focus=${contact.id}`,
      })),
      ...people.map((person) => ({
        type: 'USER' as const,
        id: person.id,
        title: person.name,
        subtitle: `${person.email} · ${person.role.replace('_', ' ')}`,
        href: `/team?focus=${person.id}`,
      })),
      ...comms.map((comm) => ({
        type: 'COMMUNICATION' as const,
        id: comm.id,
        title: comm.subject ?? comm.bodyPreview ?? comm.toAddress,
        subtitle: `${comm.channel} · ${comm.status} · ${comm.toAddress}`,
        href: `/communications?focus=${comm.id}`,
      })),
      ...templates.map((template) => ({
        type: 'TEMPLATE' as const,
        id: template.id,
        title: template.name,
        subtitle: `${template.channel} template · ${template.status}`,
        href: `/templates?focus=${template.id}`,
      })),
      ...comments.map((comment) => ({
        type: 'COMMENT' as const,
        id: comment.id,
        title: comment.body.slice(0, 90),
        subtitle: `Comment on ${comment.task.key}`,
        href: `/tasks/${comment.task.key}`,
      })),
    ];

    return { hits, parsed };
  }

  private async resolveUserId(organizationId: string, handle: string): Promise<string | undefined> {
    if (handle.toLowerCase() === 'me') return undefined;
    const user = await this.prisma.user.findFirst({
      where: {
        organizationId,
        OR: [
          { email: handle.toLowerCase() },
          { email: { startsWith: `${handle.toLowerCase()}@` } },
          { name: { contains: handle, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
    });
    return user?.id;
  }

  private async resolveProjectId(organizationId: string, key: string): Promise<string | undefined> {
    const project = await this.prisma.project.findFirst({
      where: { organizationId, key: key.toUpperCase() },
      select: { id: true },
    });
    return project?.id;
  }
}
