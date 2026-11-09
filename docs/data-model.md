# Data model

The authoritative definition is [`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma).
This page explains the choices behind it and lists the Data Extension
definitions.

## Tenancy

Every tenant-scoped table carries `organizationId`, and every composite index
leads with it — `@@index([organizationId, assigneeId, statusId])`, not the other
way round — because every query filters on the tenant first.

Isolation is enforced in the service layer: the id comes from the access token,
never from the request. The standard lookup is `findFirst({ where: { id,
organizationId } })`, so a valid id belonging to another tenant returns 404
rather than a record.

## Entities

| Entity | Notes |
|---|---|
| `Organization` | Tenant root. Cascades to everything below it. |
| `User` | Email unique globally, so a person belongs to one workspace. Role drives permissions. |
| `RefreshToken` | Only the SHA-256 is stored. `familyId` groups a login; reuse revokes the family. |
| `Team` / `TeamMember` | Grouping for projects and reporting. |
| `Project` | `(organizationId, key)` unique. `issueCounter` is bumped inside the create transaction. |
| `WorkflowStatus` | Per-org, optionally per-project. `category` is what reports use; `name` is free text. |
| `Task` | `(organizationId, key)` and `(projectId, number)` unique. `rank` is a lexicographic sort key. `customFields` is JSON validated against `CustomFieldDef`. |
| `Label` / `TaskLabel` | Many-to-many. |
| `Sprint` | `committedPoints` frozen at start — the burndown baseline. |
| `Comment` | `isInternal` hides it from viewers and agents. `mentionedIds` resolved at write time. |
| `Attachment` | Metadata only; bytes live in object storage, never in a Data Extension. |
| `Contact` | `(organizationId, email)` unique. Three consent flags, one timestamp. |
| `ContactList` / `ContactListMember` | Campaign audiences. |
| `Template` | `(organizationId, channel, name)` unique. Email and WhatsApp fields on one table with a channel discriminator. |
| `Campaign` | `(organizationId, code)` unique. |
| `Communication` | The send record. `dedupeKey` is uniquely indexed — that index *is* the duplicate protection. |
| `CommunicationEvent` | One row per state change; the timeline. |
| `WebhookEvent` | `(provider, externalId)` unique — that index *is* the idempotency. |
| `ActivityEvent` | Product-facing history on a task. |
| `AuditLog` | Compliance record for the tenant, including actions with no task. |
| `CustomFieldDef` | Field definitions; values live on the task. |
| `IntegrationConfig` | Non-secret per-tenant settings only. Credentials stay in the environment. |

## Decisions worth naming

**Two histories, not one.** `ActivityEvent` is a feature — what a user reads on a
task. `AuditLog` is a compliance record — who changed a role, who overrode
consent, who edited an integration. They have different retention needs, different
audiences and different write paths, so merging them would compromise both.

**Uniqueness does the enforcing.** Duplicate sends and replayed webhooks are
prevented by unique indexes rather than by application checks, because a check
races and an index does not.

**Deletes are refused where the record is evidence.** A task with sent messages
cannot be deleted; a contact is deactivated rather than removed; a template that
has been sent is archived. What reached a customer stays on the record.

**Custom field values live in JSON on the task.** Validated on write against
their definitions. Deleting a definition leaves the values behind — losing the
rendering should not destroy the data.

## Data Extensions

Defined in
[`data-extensions.catalog.ts`](../apps/api/src/integrations/sfmc/data-extensions.catalog.ts),
created by Admin → Provision. `SOURCE` means Marketing Cloud is where the data
belongs; `MIRROR` means it is a copy of a Postgres record, kept so journeys can
filter on it.

Every extension carries `OrganizationId`, `CreatedDate` and `ModifiedDate`.
Text lengths are sized against the Postgres columns that feed them, because SFMC
truncates over-length text silently — a `Text(50)` holding an email address
stores half of one and fails at send time.

| Data Extension | Role | Primary key | Sendable |
|---|---|---|---|
| `APP_Organizations` | Mirror | `OrganizationId` | |
| `APP_Users` | Mirror | `UserId` | |
| `APP_Projects` | Mirror | `ProjectId` | |
| `APP_Tasks` | Mirror | `TaskId` | |
| `APP_Sprints` | Mirror | `SprintId` | |
| `APP_Comments` | Mirror | `CommentId` | |
| `APP_Contacts` | **Source** | `ContactKey` | Yes, on Subscriber Key |
| `APP_Communications` | **Source** | `CommunicationId` | |
| `APP_CommunicationEvents` | **Source** | `EventId` | |
| `APP_Campaigns` | **Source** | `CampaignId` | |
| `APP_Templates` | **Source** | `TemplateId` | |
| `APP_Notifications` | Mirror | `NotificationId` | |
| `APP_AuditLogs` | Mirror | `AuditId` | |

### `APP_Tasks`

| Field | Type | Length | Key |
|---|---|---|---|
| `TaskId` | Text | 30 | PK |
| `OrganizationId` | Text | 30 | required |
| `ProjectId` | Text | 30 | required |
| `ParentTaskId` | Text | 30 | |
| `TaskKey` | Text | 20 | required |
| `Title` | Text | 200 | required |
| `Description` | Text | 4000 | |
| `IssueType` | Text | 20 | |
| `Status` | Text | 40 | |
| `StatusCategory` | Text | 20 | |
| `Priority` | Text | 10 | |
| `AssigneeId` | Text | 30 | |
| `ReporterId` | Text | 30 | |
| `SprintId` | Text | 30 | |
| `StoryPoints` | Number | | |
| `DueDate` | Date | | |
| `CompletedDate` | Date | | |
| `CreatedDate` / `ModifiedDate` | Date | | required |

### `APP_Contacts` (sendable)

| Field | Type | Length | Key |
|---|---|---|---|
| `ContactKey` | Text | 50 | PK, sendable field |
| `OrganizationId` | Text | 30 | required |
| `ContactId` | Text | 30 | required |
| `FirstName` | Text | 60 | required |
| `LastName` | Text | 60 | |
| `EmailAddress` | EmailAddress | | |
| `Mobile` / `WhatsAppNumber` | Phone | | |
| `Company` | Text | 120 | |
| `Country` / `State` / `City` | Text | 60 | |
| `ContactType` | Text | 20 | |
| `EmailConsent` / `WhatsAppConsent` / `MarketingConsent` | Boolean | | default false |
| `ConsentUpdatedDate` | Date | | |
| `Tags` | Text | 500 | pipe separated |

`ContactKey` is `<last 8 of organizationId>:<contactId>`, so two tenants with the
same customer cannot collide in a shared business unit.

### `APP_Communications`

| Field | Type | Length | Key |
|---|---|---|---|
| `CommunicationId` | Text | 30 | PK |
| `OrganizationId` | Text | 30 | required |
| `Channel` | Text | 10 | required |
| `Direction` / `Status` | Text | 10 / 20 | |
| `ContactId` / `ContactKey` | Text | 30 / 50 | |
| `TaskId` / `TaskKey` | Text | 30 / 20 | |
| `ProjectId` / `CampaignId` / `TemplateId` / `SentById` | Text | 30 | |
| `ToAddress` | Text | 254 | required |
| `Subject` | Text | 300 | |
| `BodyPreview` | Text | 500 | |
| `ProviderMessageId` | Text | 120 | |
| `SentDate` / `DeliveredDate` / `OpenedDate` / `ClickedDate` / `ReadDate` / `FailedDate` | Date | | |
| `ErrorCode` | Text | 60 | |
| `ErrorMessage` | Text | 500 | |

The remaining definitions follow the same pattern; the catalogue file is the
single source and the admin screen lists them with field counts.
