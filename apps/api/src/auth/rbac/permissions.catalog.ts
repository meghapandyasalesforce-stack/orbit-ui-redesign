import { UserRole } from '@prisma/client';

/**
 * Every permission the API enforces, with the label the admin screen shows.
 *
 * Two rules shaped this list. First, sending a message is a separate permission
 * from seeing one — a developer reads the communication trail on their task but
 * cannot mail a customer. Second, anything that spends money or reaches an
 * audience (bulk send, campaign launch, integration credentials) is held by
 * fewer roles than the thing it acts on.
 */
export const PERMISSIONS = {
  'projects.read': 'See projects',
  'projects.read.all': 'See every project, including restricted ones',
  'projects.manage': 'Create and edit projects',
  'projects.delete': 'Archive and delete projects',

  'tasks.read': 'See tasks',
  'tasks.manage': 'Create, edit and assign tasks',
  'tasks.delete': 'Delete tasks',
  'tasks.transition': 'Move a task between statuses',

  'sprints.read': 'See sprints and the backlog',
  'sprints.manage': 'Create sprints, start and complete them',

  'comments.write': 'Comment on tasks',
  'comments.internal': 'See and write internal comments',

  'attachments.write': 'Upload and remove attachments',

  'contacts.read': 'See contacts',
  'contacts.manage': 'Create and edit contacts and lists',
  'contacts.import': 'Import and export contacts',

  'templates.read': 'See message templates',
  'templates.manage': 'Create and edit message templates',

  'comms.read': 'See the communication history',
  'comms.send.email': 'Send email',
  'comms.send.whatsapp': 'Send WhatsApp messages',
  'comms.send.bulk': 'Send to a whole list or audience',

  'campaigns.read': 'See campaigns',
  'campaigns.manage': 'Create campaigns and schedule sends',

  'reports.read': 'See reports and dashboards',
  'reports.export': 'Export report data',

  'team.read': 'See team members',
  'users.manage': 'Invite, edit and deactivate users',
  'teams.manage': 'Create teams and change membership',

  'workflow.manage': 'Change statuses, priorities, labels and custom fields',
  'integrations.manage': 'Configure SFMC, email and WhatsApp',
  'settings.manage': 'Change organisation settings',
  'audit.read': 'Read the audit log',
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;

const ALL = Object.keys(PERMISSIONS) as PermissionKey[];

/** Read-only across the workspace. The floor every other role builds on. */
const VIEWER: PermissionKey[] = [
  'projects.read',
  'tasks.read',
  'sprints.read',
  'reports.read',
  'team.read',
];

/** Does the work: owns tasks, comments, attaches files. Cannot message anyone. */
const DEVELOPER: PermissionKey[] = [
  ...VIEWER,
  'tasks.manage',
  'tasks.transition',
  'comments.write',
  'comments.internal',
  'attachments.write',
  'comms.read',
];

/**
 * A support agent talks to customers one at a time. They get the contact book
 * and both send channels, but not bulk — an agent should never be one click
 * away from mailing the whole list.
 */
const AGENT: PermissionKey[] = [
  ...DEVELOPER,
  'contacts.read',
  'contacts.manage',
  'templates.read',
  'comms.send.email',
  'comms.send.whatsapp',
  'campaigns.read',
];

/** Owns the audience and the message. Bulk send lives here. */
const MARKETING: PermissionKey[] = [
  ...AGENT,
  'contacts.import',
  'templates.manage',
  'comms.send.bulk',
  'campaigns.manage',
  'reports.export',
];

/** Runs a squad: shapes the board and the sprint, but not the org. */
const TEAM_LEAD: PermissionKey[] = [
  ...DEVELOPER,
  'sprints.manage',
  'tasks.delete',
  'contacts.read',
  'templates.read',
  'comms.send.email',
  'campaigns.read',
];

const PROJECT_MANAGER: PermissionKey[] = [
  ...TEAM_LEAD,
  'projects.manage',
  // A project manager runs the client list, so they see every project. A team
  // lead or developer sees only the ones they are on.
  'projects.read.all',
  'contacts.manage',
  'templates.manage',
  'comms.send.whatsapp',
  'campaigns.manage',
  'reports.export',
  'teams.manage',
];

/** Everything inside one organisation. */
const ADMIN: PermissionKey[] = ALL;

export const ROLE_PERMISSIONS: Record<UserRole, PermissionKey[]> = {
  VIEWER,
  DEVELOPER,
  AGENT,
  MARKETING,
  TEAM_LEAD,
  PROJECT_MANAGER,
  ADMIN,
  // Same permission set as ADMIN; the difference is cross-tenant reach, which
  // is checked separately in TenantScope rather than by a permission string.
  SUPER_ADMIN: ALL,
};

export function permissionsFor(role: UserRole): string[] {
  return [...new Set(ROLE_PERMISSIONS[role])];
}
