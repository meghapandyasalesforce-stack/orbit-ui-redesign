export type UserRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'PROJECT_MANAGER'
  | 'TEAM_LEAD'
  | 'DEVELOPER'
  | 'MARKETING'
  | 'AGENT'
  | 'VIEWER';

export type Priority = 'LOWEST' | 'LOW' | 'MEDIUM' | 'HIGH' | 'HIGHEST';
export type StatusCategory = 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
export type IssueType = 'EPIC' | 'STORY' | 'TASK' | 'BUG' | 'SUBTASK' | 'CAMPAIGN' | 'COMMUNICATION';
export type Channel = 'EMAIL' | 'WHATSAPP';
export type CommunicationStatus =
  | 'DRAFT'
  | 'SCHEDULED'
  | 'QUEUED'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'OPENED'
  | 'CLICKED'
  | 'BOUNCED'
  | 'FAILED'
  | 'CANCELLED';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  title: string | null;
  avatarHue: number;
  permissions: string[];
  organization: {
    id: string;
    name: string;
    slug: string;
    timezone: string;
    setupStep: number;
  };
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface PersonRef {
  id: string;
  name: string;
  email?: string;
  avatarHue: number;
}

export interface WorkflowStatus {
  id: string;
  name: string;
  category: StatusCategory;
  color: string;
  position: number;
  isDefault: boolean;
  projectId: string | null;
}

export interface Label {
  id: string;
  name: string;
  color: string;
  _count?: { tasks: number };
}

export interface Project {
  id: string;
  key: string;
  dataResidency?: DataResidency;
  connectionId?: string | null;
  connection?: { id: string; name: string; provider: ConnectionProvider } | null;
  isRestricted?: boolean;
  name: string;
  description: string | null;
  status: 'PLANNING' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'ARCHIVED';
  priority: Priority;
  startDate: string | null;
  endDate: string | null;
  lead: PersonRef | null;
  team: { id: string; name: string } | null;
  taskCounts?: { open: number; done: number };
  sprints?: Sprint[];
  _count?: { tasks: number };
}

export interface Task {
  id: string;
  key: string;
  title: string;
  description: string | null;
  type: IssueType;
  priority: Priority;
  storyPoints: number | null;
  startDate: string | null;
  dueDate: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  customFields: Record<string, unknown>;
  status: { id: string; name: string; category: StatusCategory; color: string };
  assignee: PersonRef | null;
  reporter: PersonRef | null;
  project: { id: string; key: string; name: string };
  sprint: { id: string; name: string; state: string } | null;
  parent?: { id: string; key: string; title: string } | null;
  children?: Task[];
  labels: Label[];
  attachments?: Attachment[];
  _count?: { comments: number; attachments: number; children: number; communications: number };
}

export interface Attachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  uploadedBy: { id: string; name: string };
}

export interface BoardColumn {
  status: WorkflowStatus;
  tasks: Task[];
  count: number;
  points: number;
}

export interface Board {
  project: { id: string; key: string; name: string };
  columns: BoardColumn[];
}

export interface Sprint {
  id: string;
  name: string;
  goal: string | null;
  state: 'PLANNED' | 'ACTIVE' | 'COMPLETED';
  startDate: string | null;
  endDate: string | null;
  committedPoints: number | null;
  project?: { id: string; key: string; name: string };
  taskCount?: number;
  totalPoints?: number;
  completedPoints?: number;
  remainingPoints?: number;
}

export interface Comment {
  id: string;
  body: string;
  isInternal: boolean;
  createdAt: string;
  editedAt: string | null;
  author: PersonRef;
}

export interface ActivityEvent {
  id: string;
  type: string;
  summary: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  createdAt: string;
  actor: PersonRef | null;
}

export interface Contact {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  mobile: string | null;
  whatsappNumber: string | null;
  company: string | null;
  country: string | null;
  state: string | null;
  city: string | null;
  contactType: 'CUSTOMER' | 'PROSPECT' | 'PARTNER' | 'VENDOR' | 'INTERNAL';
  emailConsent: boolean;
  whatsappConsent: boolean;
  marketingConsent: boolean;
  tags: string[];
  createdAt: string;
}

export interface ContactList {
  id: string;
  name: string;
  description: string | null;
  _count?: { members: number };
}

export interface Template {
  id: string;
  channel: Channel;
  scope: 'SYSTEM' | 'ORGANIZATION' | 'PROJECT' | 'PERSONAL';
  name: string;
  description: string | null;
  subject: string | null;
  html: string | null;
  text: string | null;
  language: string | null;
  category: string | null;
  headerText: string | null;
  bodyText: string | null;
  footerText: string | null;
  buttons: { type: string; text: string }[] | null;
  variables: string[];
  status: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'ARCHIVED';
  externalId: string | null;
  project?: { id: string; key: string } | null;
}

export interface Communication {
  id: string;
  channel: Channel;
  direction: 'OUTBOUND' | 'INBOUND';
  status: CommunicationStatus;
  toAddress: string;
  subject: string | null;
  /// Full body. Returned on the thread and detail endpoints, not on list views.
  body?: string | null;
  bodyPreview: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  scheduledAt: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  readAt: string | null;
  failedAt: string | null;
  createdAt: string;
  contact: { id: string; firstName: string; lastName: string | null; email: string | null } | null;
  task: { id: string; key: string; title: string } | null;
  project: { id: string; key: string } | null;
  campaign: { id: string; code: string; name: string } | null;
  template: { id: string; name: string } | null;
  sentBy: PersonRef | null;
  events?: { id: string; type: CommunicationStatus; occurredAt: string }[];
}

export interface Campaign {
  id: string;
  code: string;
  name: string;
  description: string | null;
  channel: Channel;
  status: 'DRAFT' | 'SCHEDULED' | 'RUNNING' | 'COMPLETED' | 'PAUSED' | 'FAILED';
  scheduledAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  owner: PersonRef | null;
  project: { id: string; key: string; name: string } | null;
  template: { id: string; name: string } | null;
  contactList: { id: string; name: string } | null;
  stats?: Record<string, number>;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface TeamMemberSummary {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  title: string | null;
  avatarHue: number;
  isActive: boolean;
  lastLoginAt: string | null;
  openTasks?: number;
}

export interface PlanDependency {
  id: string;
  type: 'FINISH_TO_START' | 'START_TO_START' | 'FINISH_TO_FINISH';
  lagDays: number;
  predecessor: { id: string; key: string; title: string; dueDate: string | null };
  /** True when this row is scheduled to start before its predecessor finishes. */
  breached: boolean;
}

export interface PlanRow {
  id: string;
  key: string;
  title: string;
  type: IssueType;
  priority: Priority;
  status: { id: string; name: string; category: StatusCategory; color: string };
  assignee: PersonRef | null;
  parentKey: string | null;
  labels: Label[];
  storyPoints: number | null;
  startDate: string | null;
  dueDate: string | null;
  baselineDueDate: string | null;
  durationDays: number | null;
  completedAt: string | null;
  slipDays: number;
  isLate: boolean;
  isUnscheduled: boolean;
  dependsOn: PlanDependency[];
}

export interface FlightPlan {
  project: { id: string; key: string; name: string; startDate: string | null; endDate: string | null };
  window: { start: string; end: string };
  summary: {
    total: number;
    scheduled: number;
    unscheduled: number;
    late: number;
    slipped: number;
    breachedDependencies: number;
  };
  rows: PlanRow[];
}

export type ConnectionProvider = 'SFMC' | 'SALES_CLOUD';
export type ConnectionStatus = 'UNTESTED' | 'CONNECTED' | 'FAILED' | 'DISABLED';
export type DataResidency = 'NATIVE' | 'SFMC' | 'SALES_CLOUD';

export interface ConnectionCheck {
  name: string;
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  detail: string;
  durationMs?: number;
}

export interface ConnectionTestResult {
  ok: boolean;
  mock: boolean;
  connection?: string;
  connectionName?: string;
  checks: ConnectionCheck[];
}

export interface ProjectConnection {
  id: string;
  name: string;
  provider: ConnectionProvider;
  config: Record<string, string>;
  status: ConnectionStatus;
  isDegraded: boolean;
  lastTestedAt: string | null;
  lastTestResult: ConnectionTestResult | null;
  /** Each credential reported as "not set" or "set · <fingerprint>". Never the value. */
  credentials: Record<string, string>;
  requiredCredentials: string[];
  optionalCredentials: string[];
  projects?: { id: string; key: string; name: string }[];
}

export interface ProjectMember {
  projectId: string;
  userId: string;
  role: 'LEAD' | 'MEMBER' | 'VIEWER';
  user: PersonRef & { email: string; role: UserRole };
}
