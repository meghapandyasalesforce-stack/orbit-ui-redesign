/**
 * The Data Extensions Orbit creates and writes to.
 *
 * Two questions are answered per entry, and they are independent.
 *
 * **Whose org does it belong in?** (`scope`) Only `CLIENT` extensions are
 * provisioned into a client's Salesforce org. Orbit's own operational data —
 * the workspace list, the user list, the audit trail, internal notes — is
 * `PLATFORM` and stays in Postgres. The control plane runs on Orbit's own
 * database; nothing an operator does in the console reaches a client's tenant.
 *
 * **Where is the system of record?** (`role`) Among the client-scoped ones:
 *
 *   MIRROR — a copy of application data (projects, tasks, users) so a marketer
 *   building a journey can filter on "tasks in project FNP" without Orbit being
 *   in the request path. Postgres remains the system of record; these are
 *   written after the fact and are safe to rebuild from it.
 *
 *   SOURCE — data whose home really is Marketing Cloud: the contact profile the
 *   sends are addressed to, and the send and tracking history. Orbit keeps a
 *   local copy for its own screens, but SFMC is where this belongs.
 *
 * Field lengths are deliberate. SFMC pads and truncates silently, so a Text
 * field that is too short does not error — it quietly stores half an email
 * address. Every text field below is sized against the Postgres column that
 * feeds it.
 */

export type DeFieldType = 'Text' | 'Number' | 'Date' | 'Boolean' | 'EmailAddress' | 'Phone' | 'Decimal';

export interface DeField {
  name: string;
  type: DeFieldType;
  length?: number;
  /** Decimal places. Only meaningful for Decimal, where SFMC requires it. */
  scale?: number;
  isPrimaryKey?: boolean;
  isRequired?: boolean;
  defaultValue?: string;
}

export interface DeDefinition {
  /** Name without the configured prefix; the prefix is applied at runtime. */
  key: string;
  description: string;
  role: 'MIRROR' | 'SOURCE';
  /**
   * Whose org this belongs in.
   *
   *   CLIENT   — the client's own data. Provisioned into their Salesforce org.
   *   PLATFORM — Orbit's own operational data. Never leaves Postgres.
   *
   * The distinction is a boundary, not a preference. `Organizations` is the
   * list of every workspace Paarsiv runs, `Users` is every account across all
   * of them, `AuditLogs` is the security trail and `Comments` includes notes
   * marked internal-only. A table for any of those sitting inside one client's
   * Marketing Cloud is a leak waiting for someone to write to it — and it was
   * being created there, empty, before this field existed.
   */
  scope: 'CLIENT' | 'PLATFORM';
  /** Sendable DEs can be the audience of an email send. */
  isSendable?: boolean;
  sendableField?: string;
  sendableSubscriberField?: 'Subscriber Key' | 'Email Address';
  fields: DeField[];
}

const AUDIT_FIELDS: DeField[] = [
  { name: 'CreatedDate', type: 'Date', isRequired: true },
  { name: 'ModifiedDate', type: 'Date', isRequired: true },
];

const TENANT: DeField = { name: 'OrganizationId', type: 'Text', length: 30, isRequired: true };

export const DATA_EXTENSIONS: DeDefinition[] = [
  {
    key: 'Organizations',
    scope: 'PLATFORM',
    description: 'Tenants using Orbit',
    role: 'MIRROR',
    fields: [
      { name: 'OrganizationId', type: 'Text', length: 30, isPrimaryKey: true, isRequired: true },
      { name: 'Name', type: 'Text', length: 120, isRequired: true },
      { name: 'Slug', type: 'Text', length: 60 },
      { name: 'Timezone', type: 'Text', length: 40 },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'Users',
    scope: 'PLATFORM',
    description: 'People who can act inside Orbit',
    role: 'MIRROR',
    fields: [
      { name: 'UserId', type: 'Text', length: 30, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'Name', type: 'Text', length: 80, isRequired: true },
      { name: 'Email', type: 'EmailAddress', isRequired: true },
      { name: 'Role', type: 'Text', length: 20 },
      { name: 'Title', type: 'Text', length: 60 },
      { name: 'IsActive', type: 'Boolean', defaultValue: 'true' },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'Projects',
    scope: 'CLIENT',
    description: 'Projects, so a journey can be filtered by client work',
    role: 'MIRROR',
    fields: [
      { name: 'ProjectId', type: 'Text', length: 30, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'ProjectKey', type: 'Text', length: 10, isRequired: true },
      { name: 'Name', type: 'Text', length: 120, isRequired: true },
      { name: 'Description', type: 'Text', length: 2000 },
      { name: 'Status', type: 'Text', length: 20 },
      { name: 'Priority', type: 'Text', length: 10 },
      { name: 'LeadUserId', type: 'Text', length: 30 },
      { name: 'StartDate', type: 'Date' },
      { name: 'EndDate', type: 'Date' },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'Tasks',
    scope: 'CLIENT',
    description: 'Work items, including the ones a message was sent from',
    role: 'MIRROR',
    fields: [
      { name: 'TaskId', type: 'Text', length: 30, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'ProjectId', type: 'Text', length: 30, isRequired: true },
      { name: 'ParentTaskId', type: 'Text', length: 30 },
      { name: 'TaskKey', type: 'Text', length: 20, isRequired: true },
      { name: 'Title', type: 'Text', length: 200, isRequired: true },
      { name: 'Description', type: 'Text', length: 4000 },
      { name: 'IssueType', type: 'Text', length: 20 },
      { name: 'Status', type: 'Text', length: 40 },
      { name: 'StatusCategory', type: 'Text', length: 20 },
      { name: 'Priority', type: 'Text', length: 10 },
      { name: 'AssigneeId', type: 'Text', length: 30 },
      { name: 'ReporterId', type: 'Text', length: 30 },
      { name: 'SprintId', type: 'Text', length: 30 },
      { name: 'StoryPoints', type: 'Number' },
      { name: 'DueDate', type: 'Date' },
      { name: 'CompletedDate', type: 'Date' },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'Sprints',
    scope: 'CLIENT',
    description: 'Sprint windows',
    role: 'MIRROR',
    fields: [
      { name: 'SprintId', type: 'Text', length: 30, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'ProjectId', type: 'Text', length: 30, isRequired: true },
      { name: 'Name', type: 'Text', length: 80, isRequired: true },
      { name: 'Goal', type: 'Text', length: 500 },
      { name: 'State', type: 'Text', length: 20 },
      { name: 'StartDate', type: 'Date' },
      { name: 'EndDate', type: 'Date' },
      { name: 'CommittedPoints', type: 'Number' },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'Comments',
    scope: 'PLATFORM',
    description: 'Public task comments; internal notes are never mirrored',
    role: 'MIRROR',
    fields: [
      { name: 'CommentId', type: 'Text', length: 30, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'TaskId', type: 'Text', length: 30, isRequired: true },
      { name: 'AuthorId', type: 'Text', length: 30 },
      { name: 'Body', type: 'Text', length: 4000 },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'Contacts',
    scope: 'CLIENT',
    description: 'The people Orbit messages, with per-channel consent',
    role: 'SOURCE',
    isSendable: true,
    sendableField: 'ContactKey',
    sendableSubscriberField: 'Subscriber Key',
    fields: [
      { name: 'ContactKey', type: 'Text', length: 50, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'ContactId', type: 'Text', length: 30, isRequired: true },
      { name: 'FirstName', type: 'Text', length: 60, isRequired: true },
      { name: 'LastName', type: 'Text', length: 60 },
      { name: 'EmailAddress', type: 'EmailAddress' },
      { name: 'Mobile', type: 'Phone' },
      { name: 'WhatsAppNumber', type: 'Phone' },
      { name: 'Company', type: 'Text', length: 120 },
      { name: 'Country', type: 'Text', length: 60 },
      { name: 'State', type: 'Text', length: 60 },
      { name: 'City', type: 'Text', length: 60 },
      { name: 'ContactType', type: 'Text', length: 20 },
      { name: 'EmailConsent', type: 'Boolean', defaultValue: 'false' },
      { name: 'WhatsAppConsent', type: 'Boolean', defaultValue: 'false' },
      { name: 'MarketingConsent', type: 'Boolean', defaultValue: 'false' },
      { name: 'ConsentUpdatedDate', type: 'Date' },
      { name: 'Tags', type: 'Text', length: 500 },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'Communications',
    scope: 'CLIENT',
    description: 'Every message sent, and what it was about',
    role: 'SOURCE',
    fields: [
      { name: 'CommunicationId', type: 'Text', length: 30, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'Channel', type: 'Text', length: 10, isRequired: true },
      { name: 'Direction', type: 'Text', length: 10 },
      { name: 'Status', type: 'Text', length: 20 },
      { name: 'ContactId', type: 'Text', length: 30 },
      { name: 'ContactKey', type: 'Text', length: 50 },
      { name: 'TaskId', type: 'Text', length: 30 },
      { name: 'TaskKey', type: 'Text', length: 20 },
      { name: 'ProjectId', type: 'Text', length: 30 },
      { name: 'CampaignId', type: 'Text', length: 30 },
      { name: 'TemplateId', type: 'Text', length: 30 },
      { name: 'SentById', type: 'Text', length: 30 },
      { name: 'ToAddress', type: 'Text', length: 254, isRequired: true },
      { name: 'Subject', type: 'Text', length: 300 },
      { name: 'BodyPreview', type: 'Text', length: 500 },
      { name: 'ProviderMessageId', type: 'Text', length: 120 },
      { name: 'SentDate', type: 'Date' },
      { name: 'DeliveredDate', type: 'Date' },
      { name: 'OpenedDate', type: 'Date' },
      { name: 'ClickedDate', type: 'Date' },
      { name: 'ReadDate', type: 'Date' },
      { name: 'FailedDate', type: 'Date' },
      { name: 'ErrorCode', type: 'Text', length: 60 },
      { name: 'ErrorMessage', type: 'Text', length: 500 },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'CommunicationEvents',
    scope: 'CLIENT',
    description: 'Tracking events, one row per state change',
    role: 'SOURCE',
    fields: [
      { name: 'EventId', type: 'Text', length: 40, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'CommunicationId', type: 'Text', length: 30, isRequired: true },
      { name: 'EventType', type: 'Text', length: 20, isRequired: true },
      { name: 'OccurredDate', type: 'Date', isRequired: true },
      { name: 'Detail', type: 'Text', length: 1000 },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'Campaigns',
    scope: 'CLIENT',
    description: 'Campaign definitions the sends roll up to',
    role: 'SOURCE',
    fields: [
      { name: 'CampaignId', type: 'Text', length: 30, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'CampaignCode', type: 'Text', length: 40, isRequired: true },
      { name: 'Name', type: 'Text', length: 120, isRequired: true },
      { name: 'ProjectId', type: 'Text', length: 30 },
      { name: 'OwnerId', type: 'Text', length: 30 },
      { name: 'Channel', type: 'Text', length: 10 },
      { name: 'TemplateId', type: 'Text', length: 30 },
      { name: 'Status', type: 'Text', length: 20 },
      { name: 'ScheduledDate', type: 'Date' },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'Templates',
    scope: 'CLIENT',
    description: 'Message templates for both channels',
    role: 'SOURCE',
    fields: [
      { name: 'TemplateId', type: 'Text', length: 30, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'Channel', type: 'Text', length: 10, isRequired: true },
      { name: 'Name', type: 'Text', length: 120, isRequired: true },
      { name: 'Scope', type: 'Text', length: 20 },
      { name: 'Subject', type: 'Text', length: 300 },
      { name: 'Language', type: 'Text', length: 10 },
      { name: 'Category', type: 'Text', length: 30 },
      { name: 'Variables', type: 'Text', length: 500 },
      { name: 'Status', type: 'Text', length: 20 },
      { name: 'ExternalId', type: 'Text', length: 120 },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'Notifications',
    scope: 'PLATFORM',
    description: 'In-app notifications, mirrored for cross-channel follow-up',
    role: 'MIRROR',
    fields: [
      { name: 'NotificationId', type: 'Text', length: 30, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'UserId', type: 'Text', length: 30, isRequired: true },
      { name: 'NotificationType', type: 'Text', length: 40 },
      { name: 'Title', type: 'Text', length: 200 },
      { name: 'Body', type: 'Text', length: 1000 },
      { name: 'EntityType', type: 'Text', length: 30 },
      { name: 'EntityId', type: 'Text', length: 30 },
      { name: 'ReadDate', type: 'Date' },
      ...AUDIT_FIELDS,
    ],
  },
  {
    key: 'AuditLogs',
    scope: 'PLATFORM',
    description: 'Who changed what, mirrored for retention outside the app database',
    role: 'MIRROR',
    fields: [
      { name: 'AuditId', type: 'Text', length: 30, isPrimaryKey: true, isRequired: true },
      TENANT,
      { name: 'ActorId', type: 'Text', length: 30 },
      { name: 'Action', type: 'Text', length: 60, isRequired: true },
      { name: 'EntityType', type: 'Text', length: 30 },
      { name: 'EntityId', type: 'Text', length: 60 },
      { name: 'OldValue', type: 'Text', length: 4000 },
      { name: 'NewValue', type: 'Text', length: 4000 },
      { name: 'IpAddress', type: 'Text', length: 45 },
      ...AUDIT_FIELDS,
    ],
  },
];

/**
 * The extensions that go into a client's Salesforce org.
 *
 * Provisioning, the connection test and the generated SSJS page all work from
 * this list rather than the full catalogue, so a client's tenant only ever
 * contains tables about that client.
 */
export const CLIENT_DATA_EXTENSIONS: DeDefinition[] = DATA_EXTENSIONS.filter(
  (definition) => definition.scope === 'CLIENT',
);

export function definitionFor(key: string): DeDefinition | undefined {
  return DATA_EXTENSIONS.find((definition) => definition.key === key);
}
