/**
 * Demo data for Orbit: one organisation, a real team, three projects with a
 * populated board and backlog, contacts with mixed consent, templates on both
 * channels, and a communication trail hanging off the tasks that produced it.
 *
 * The data is deliberately uneven — overdue tasks, a blocked ticket, contacts
 * who refused WhatsApp, a bounced email — because a demo where everything is
 * green never shows whether the product handles the days that are not.
 *
 * Idempotent: re-running replaces the demo organisation and everything under it.
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Evenly spaced ranks, wide enough apart that a drag lands between two. */
function ranks(count) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const high = Math.floor(i / 30);
    const low = (i % 30) + 3;
    out.push(high === 0 ? ALPHABET[low] : `${ALPHABET[high + 9]}${ALPHABET[low]}`);
  }
  return out;
}

const day = 24 * 60 * 60 * 1000;
const now = Date.now();
const at = (days, hours = 10) => new Date(now + days * day + hours * 60 * 60 * 1000);

const STATUSES = [
  ['TO DO', 'TODO', '#79847f'],
  ['IN PROGRESS', 'IN_PROGRESS', '#2e5a86'],
  ['BLOCKED', 'IN_PROGRESS', '#a32b22'],
  ['IN REVIEW', 'IN_PROGRESS', '#5b4b8a'],
  ['DONE', 'DONE', '#1f5f4e'],
  ['CANCELLED', 'CANCELLED', '#79847f'],
];

async function main() {
  // --- Platform operators --------------------------------------------------
  // Paarsiv staff, not workspace users. They sign in at /console with their own
  // token audience and never appear in any customer's team list.
  const operatorHash = await bcrypt.hash('Operator!23', 10);
  for (const [email, name, isOwner] of [
    ['ops@paarsiv.com', 'Paarsiv Platform Ops', true],
    ['shubham.ops@paarsiv.com', 'Shubham Tiwari (Ops)', true],
    ['support@paarsiv.com', 'Paarsiv Support', false],
  ]) {
    await prisma.platformOperator.upsert({
      where: { email },
      create: { email, name, isOwner, passwordHash: operatorHash },
      update: { name, isOwner, passwordHash: operatorHash, isActive: true },
    });
  }

  const slug = 'paarsiv';
  const existing = await prisma.organization.findUnique({ where: { slug } });
  if (existing) {
    await prisma.organization.delete({ where: { id: existing.id } });
    console.log('Removed the previous demo organisation');
  }

  const org = await prisma.organization.create({
    data: { name: 'Paarsiv Technologies', slug, timezone: 'Asia/Kolkata', setupStep: 7 },
  });

  // --- People -------------------------------------------------------------
  const passwordHash = await bcrypt.hash('Passw0rd!', 10);
  const people = [
    ['shubham@paarsiv.com', 'Shubham Tiwari', 'ADMIN', 'Head of Delivery', 210],
    ['neha@paarsiv.com', 'Neha Kulkarni', 'PROJECT_MANAGER', 'Project Manager', 145],
    ['arjun@paarsiv.com', 'Arjun Menon', 'TEAM_LEAD', 'Tech Lead', 30],
    ['priya@paarsiv.com', 'Priya Raghavan', 'DEVELOPER', 'Senior Engineer', 265],
    ['imran@paarsiv.com', 'Imran Sheikh', 'DEVELOPER', 'Engineer', 190],
    ['tanvi@paarsiv.com', 'Tanvi Desai', 'MARKETING', 'Marketing Manager', 320],
    ['ritu@paarsiv.com', 'Ritu Bansal', 'AGENT', 'Support Lead', 95],
    ['vikram@paarsiv.com', 'Vikram Rao', 'VIEWER', 'Client Stakeholder', 15],
  ];
  const u = {};
  for (const [email, name, role, title, avatarHue] of people) {
    const user = await prisma.user.create({
      data: { organizationId: org.id, email, name, role, title, avatarHue, passwordHash },
    });
    u[email.split('@')[0]] = user;
  }

  const delivery = await prisma.team.create({
    data: {
      organizationId: org.id,
      name: 'Delivery',
      description: 'Builds and ships client work',
      members: {
        create: [u.arjun, u.priya, u.imran, u.neha].map((m) => ({ userId: m.id })),
      },
    },
  });
  await prisma.team.create({
    data: {
      organizationId: org.id,
      name: 'Growth',
      description: 'Campaigns, lifecycle messaging and support',
      members: { create: [u.tanvi, u.ritu].map((m) => ({ userId: m.id })) },
    },
  });

  // --- Workflow -----------------------------------------------------------
  const status = {};
  for (const [index, [name, category, color]] of STATUSES.entries()) {
    status[name] = await prisma.workflowStatus.create({
      data: {
        organizationId: org.id,
        name,
        category,
        color,
        position: index,
        isDefault: name === 'TO DO',
      },
    });
  }

  const labelNames = [
    ['integration', '#2e5a86'],
    ['sfmc', '#1f5f4e'],
    ['whatsapp', '#5b4b8a'],
    ['frontend', '#8a5b08'],
    ['urgent', '#a32b22'],
    ['data', '#79847f'],
  ];
  const labels = {};
  for (const [name, color] of labelNames) {
    labels[name] = await prisma.label.create({
      data: { organizationId: org.id, name, color },
    });
  }

  await prisma.customFieldDef.createMany({
    data: [
      {
        organizationId: org.id,
        entity: 'TASK',
        key: 'clientRef',
        label: 'Client reference',
        type: 'TEXT',
        position: 0,
      },
      {
        organizationId: org.id,
        entity: 'TASK',
        key: 'billable',
        label: 'Billable',
        type: 'CHECKBOX',
        position: 1,
      },
      {
        organizationId: org.id,
        entity: 'TASK',
        key: 'environment',
        label: 'Environment',
        type: 'DROPDOWN',
        options: ['Sandbox', 'Staging', 'Production'],
        position: 2,
      },
    ],
  });

  // --- Projects -----------------------------------------------------------
  const fnp = await prisma.project.create({
    data: {
      organizationId: org.id,
      key: 'FNP',
      name: 'FNP Campaign Automation',
      description:
        'Lifecycle and festive campaigns for Ferns N Petals, built on SFMC journeys with WhatsApp fallback.',
      leadId: u.neha.id,
      teamId: delivery.id,
      startDate: at(-45),
      endDate: at(40),
      priority: 'HIGH',
      status: 'ACTIVE',
    },
  });
  const mc = await prisma.project.create({
    data: {
      organizationId: org.id,
      key: 'MC',
      name: 'Monte Carlo Loyalty',
      description: 'Loyalty tier migration and win-back messaging.',
      leadId: u.arjun.id,
      teamId: delivery.id,
      startDate: at(-20),
      endDate: at(60),
      priority: 'MEDIUM',
      status: 'ACTIVE',
    },
  });
  const lk = await prisma.project.create({
    data: {
      organizationId: org.id,
      key: 'LK',
      name: 'Lenskart Onboarding',
      description: 'New-account onboarding: data extensions, consent capture, welcome series.',
      leadId: u.shubham.id,
      priority: 'MEDIUM',
      status: 'PLANNING',
      startDate: at(-5),
    },
  });

  const sprint = await prisma.sprint.create({
    data: {
      organizationId: org.id,
      projectId: fnp.id,
      name: 'FNP Sprint 7',
      goal: 'Festive send path working end to end, WhatsApp fallback behind a flag.',
      startDate: at(-6),
      endDate: at(8),
      state: 'ACTIVE',
      committedPoints: 34,
      startedAt: at(-6),
    },
  });
  const nextSprint = await prisma.sprint.create({
    data: {
      organizationId: org.id,
      projectId: fnp.id,
      name: 'FNP Sprint 8',
      goal: 'Reporting and consent audit.',
      startDate: at(9),
      endDate: at(23),
      state: 'PLANNED',
    },
  });

  // --- Tasks --------------------------------------------------------------
  // [title, type, status, priority, assignee, points, dueInDays, sprint, labels, description]
  const fnpTasks = [
    ['Map festive audience segments to Data Extensions', 'STORY', 'DONE', 'HIGH', 'priya', 5, -4, 'current', ['sfmc', 'data'], 'Segment definitions agreed with the client; APP_Contacts mirrors the fields the journey filters on.'],
    ['Build transactional send definition for order updates', 'STORY', 'DONE', 'HIGH', 'imran', 5, -2, 'current', ['sfmc', 'integration'], null],
    ['Email campaign integration', 'STORY', 'IN PROGRESS', 'HIGHEST', 'priya', 8, 2, 'current', ['sfmc', 'integration'], 'Wire the composer to the Transactional Messaging API, including per-recipient personalisation and a preview that renders the real template.'],
    ['WhatsApp template approval for order dispatch', 'TASK', 'BLOCKED', 'HIGH', 'tanvi', 3, -1, 'current', ['whatsapp'], 'Meta rejected v1 for a variable in the header. Rewritten copy is with the client for sign-off.'],
    ['Consent capture on the festive landing page', 'STORY', 'IN REVIEW', 'MEDIUM', 'imran', 5, 3, 'current', ['frontend'], null],
    ['Bounce handling for the festive list', 'BUG', 'IN PROGRESS', 'HIGH', 'arjun', 3, 1, 'current', ['sfmc', 'urgent'], 'Hard bounces are not flowing back to the contact record, so a bad address gets retried every send.'],
    ['Follow up with customer on dispatch delay', 'COMMUNICATION', 'TO DO', 'HIGH', 'ritu', 2, 0, 'current', [], 'Customer asked for an update after the courier missed the promised window.'],
    ['Festive creative QA across clients', 'TASK', 'TO DO', 'MEDIUM', 'tanvi', 3, 5, 'current', [], null],
    ['Suppression list sync from the client CRM', 'STORY', 'TO DO', 'HIGH', null, 8, null, 'next', ['data', 'integration'], null],
    ['Delivery and open reporting by campaign', 'STORY', 'TO DO', 'MEDIUM', null, 5, null, 'next', [], null],
    ['Retry policy for 429s from the REST API', 'TASK', 'TO DO', 'MEDIUM', null, 3, null, null, ['integration'], null],
    ['Archive last year festive data extensions', 'TASK', 'TO DO', 'LOW', null, 2, null, null, ['data'], null],
    ['Duplicate contact merge rules', 'STORY', 'TO DO', 'MEDIUM', null, 5, null, null, ['data'], null],
    ['Old journey exit criteria are wrong', 'BUG', 'CANCELLED', 'LOW', 'arjun', 2, -10, null, [], 'Superseded — the journey was replaced.'],
  ];

  const mcTasks = [
    ['Tier recalculation job', 'STORY', 'IN PROGRESS', 'HIGH', 'arjun', 8, 4, null, ['data'], null],
    ['Win-back email series', 'STORY', 'TO DO', 'MEDIUM', 'tanvi', 5, 9, null, ['sfmc'], null],
    ['Points expiry reminder on WhatsApp', 'TASK', 'TO DO', 'MEDIUM', null, 3, null, null, ['whatsapp'], null],
    ['Loyalty dashboard for the client', 'EPIC', 'TO DO', 'MEDIUM', 'neha', 13, 30, null, [], null],
  ];

  const lkTasks = [
    ['Provision data extensions', 'TASK', 'TO DO', 'HIGH', 'priya', 3, 6, null, ['sfmc'], null],
    ['Welcome series copy', 'STORY', 'TO DO', 'MEDIUM', 'tanvi', 5, 12, null, [], null],
    ['Consent capture requirements', 'STORY', 'IN PROGRESS', 'HIGH', 'neha', 3, 2, null, [], null],
  ];

  async function createTasks(project, rows) {
    const rankList = ranks(rows.length);
    const created = [];
    for (const [index, row] of rows.entries()) {
      const [title, type, statusName, priority, assignee, points, dueInDays, sprintKey, taskLabels, description] =
        row;
      const number = 101 + index;
      const isDone = statusName === 'DONE';
      const task = await prisma.task.create({
        data: {
          organizationId: org.id,
          projectId: project.id,
          key: `${project.key}-${number}`,
          number,
          title,
          description,
          type,
          statusId: status[statusName].id,
          priority,
          assigneeId: assignee ? u[assignee].id : null,
          reporterId: u.neha.id,
          sprintId: sprintKey === 'current' ? sprint.id : sprintKey === 'next' ? nextSprint.id : null,
          storyPoints: points,
          dueDate: dueInDays === null ? null : at(dueInDays, 18),
          rank: rankList[index],
          completedAt: isDone ? at(-3) : null,
          customFields:
            project.key === 'FNP' ? { clientRef: 'FNP-2026-FESTIVE', billable: true } : {},
          labels: { create: taskLabels.map((name) => ({ labelId: labels[name].id })) },
        },
      });
      created.push(task);
    }
    await prisma.project.update({
      where: { id: project.id },
      data: { issueCounter: 100 + rows.length },
    });
    return created;
  }

  const fnpCreated = await createTasks(fnp, fnpTasks);
  await createTasks(mc, mcTasks);
  await createTasks(lk, lkTasks);

  const byKey = Object.fromEntries(fnpCreated.map((t) => [t.key, t]));
  const followUp = byKey['FNP-107'];
  const integration = byKey['FNP-103'];

  // Subtasks under the integration story.
  const subtaskRanks = ranks(3);
  for (const [index, title] of [
    'Token cache with refresh',
    'Personalisation variable validation',
    'Composer preview endpoint',
  ].entries()) {
    await prisma.task.create({
      data: {
        organizationId: org.id,
        projectId: fnp.id,
        key: `FNP-${120 + index}`,
        number: 120 + index,
        title,
        type: 'SUBTASK',
        statusId: status[index === 0 ? 'DONE' : 'TO DO'].id,
        priority: 'MEDIUM',
        assigneeId: u.priya.id,
        reporterId: u.priya.id,
        parentId: integration.id,
        sprintId: sprint.id,
        storyPoints: 2,
        rank: subtaskRanks[index],
        completedAt: index === 0 ? at(-2) : null,
      },
    });
  }
  await prisma.project.update({ where: { id: fnp.id }, data: { issueCounter: 122 } });

  // --- Flight Plan ---------------------------------------------------------
  // Dates and dependencies on the FNP work so the plan opens with a real
  // schedule: one chain that has slipped, one that has not.
  const planned = [
    ['FNP-101', -30, 5, null],
    ['FNP-102', -24, 5, 'FNP-101'],
    ['FNP-103', -18, 12, 'FNP-102'],
    ['FNP-104', -10, 6, 'FNP-102'],
    ['FNP-105', -6, 8, 'FNP-103'],
    ['FNP-106', -3, 4, null],
    ['FNP-107', 0, 2, null],
    ['FNP-108', 2, 5, 'FNP-105'],
    ['FNP-109', 6, 10, 'FNP-105'],
    ['FNP-110', 12, 6, 'FNP-109'],
  ];

  const planTasks = await prisma.task.findMany({
    where: { projectId: fnp.id, key: { in: planned.map(([key]) => key) } },
  });
  const taskByKey = Object.fromEntries(planTasks.map((task) => [task.key, task]));

  for (const [key, startOffset, days, dependsOn] of planned) {
    const task = taskByKey[key];
    if (!task) continue;

    const startDate = at(startOffset, 9);
    const dueDate = at(startOffset + days, 18);
    // Two of them shipped later than first promised, so the baseline and the
    // slip column have something honest to show.
    const slipped = key === 'FNP-103' || key === 'FNP-105';

    await prisma.task.update({
      where: { id: task.id },
      data: {
        startDate,
        dueDate,
        durationDays: days,
        baselineDueDate: slipped ? at(startOffset + days - 4, 18) : dueDate,
      },
    });

    if (dependsOn && taskByKey[dependsOn]) {
      await prisma.taskDependency.create({
        data: {
          organizationId: org.id,
          predecessorId: taskByKey[dependsOn].id,
          successorId: task.id,
        },
      });
    }
  }

  // --- Conversation and history ------------------------------------------
  await prisma.comment.createMany({
    data: [
      {
        organizationId: org.id,
        taskId: integration.id,
        authorId: u.arjun.id,
        body: 'Personalisation needs to fail loudly when a variable is missing. Sending "Hello ," to a customer is worse than not sending.',
        createdAt: at(-3, 11),
      },
      {
        organizationId: org.id,
        taskId: integration.id,
        authorId: u.priya.id,
        body: 'Agreed — validation now rejects the send before it reaches the provider.',
        createdAt: at(-2, 15),
      },
      {
        organizationId: org.id,
        taskId: byKey['FNP-104'].id,
        authorId: u.tanvi.id,
        body: 'Client sign-off expected Thursday. Holding the dispatch flow until then.',
        isInternal: true,
        createdAt: at(-1, 9),
      },
    ],
  });

  await prisma.activityEvent.createMany({
    data: [
      {
        organizationId: org.id,
        taskId: integration.id,
        projectId: fnp.id,
        actorId: u.neha.id,
        type: 'task.created',
        summary: 'created this task',
        createdAt: at(-8, 10),
      },
      {
        organizationId: org.id,
        taskId: integration.id,
        projectId: fnp.id,
        actorId: u.neha.id,
        type: 'task.assigned',
        summary: 'assigned this to Priya Raghavan',
        field: 'assigneeId',
        createdAt: at(-8, 10),
      },
      {
        organizationId: org.id,
        taskId: integration.id,
        projectId: fnp.id,
        actorId: u.priya.id,
        type: 'task.status',
        summary: 'moved this from TO DO to IN PROGRESS',
        field: 'statusId',
        oldValue: 'TO DO',
        newValue: 'IN PROGRESS',
        createdAt: at(-6, 12),
      },
    ],
  });

  // --- Contacts -----------------------------------------------------------
  const contactRows = [
    ['Ananya', 'Iyer', 'ananya.iyer@example.com', '+919820011223', true, true, 'Ferns N Petals', 'CUSTOMER', ['festive', 'vip']],
    ['Rahul', 'Verma', 'rahul.verma@example.com', '+919845567788', true, false, 'Ferns N Petals', 'CUSTOMER', ['festive']],
    ['Meera', 'Nair', 'meera.nair@example.com', '+919900112233', true, true, 'Monte Carlo', 'CUSTOMER', ['loyalty']],
    ['Sahil', 'Kapoor', 'sahil.kapoor@example.com', null, false, false, 'Monte Carlo', 'PROSPECT', []],
    ['Divya', 'Menon', 'divya.menon@example.com', '+919812345678', true, true, 'Lenskart', 'CUSTOMER', ['onboarding']],
    ['Karan', 'Malhotra', 'karan.malhotra@example.com', '+919701234567', false, true, 'Lenskart', 'PROSPECT', ['onboarding']],
    ['Pooja', 'Shetty', 'pooja.shetty@example.com', '+919867001122', true, false, 'Ferns N Petals', 'CUSTOMER', ['festive']],
    ['Nikhil', 'Joshi', 'nikhil.joshi@example.com', null, true, false, 'Paarsiv', 'PARTNER', []],
  ];
  const contacts = [];
  for (const [firstName, lastName, email, whatsapp, emailConsent, whatsappConsent, company, contactType, tags] of contactRows) {
    contacts.push(
      await prisma.contact.create({
        data: {
          organizationId: org.id,
          firstName,
          lastName,
          email,
          mobile: whatsapp,
          whatsappNumber: whatsapp,
          company,
          country: 'India',
          state: 'Maharashtra',
          city: 'Mumbai',
          contactType,
          emailConsent,
          whatsappConsent,
          marketingConsent: emailConsent,
          consentUpdatedAt: at(-30),
          tags,
        },
      }),
    );
  }

  const festiveList = await prisma.contactList.create({
    data: {
      organizationId: org.id,
      name: 'FNP Festive 2026',
      description: 'Customers who bought during last year festive window.',
      members: {
        create: contacts
          .filter((c) => c.company === 'Ferns N Petals')
          .map((c) => ({ contactId: c.id })),
      },
    },
  });
  await prisma.contactList.create({
    data: {
      organizationId: org.id,
      name: 'Lenskart Onboarding',
      members: {
        create: contacts.filter((c) => c.company === 'Lenskart').map((c) => ({ contactId: c.id })),
      },
    },
  });

  // --- Templates ----------------------------------------------------------
  const followUpTemplate = await prisma.template.create({
    data: {
      organizationId: org.id,
      channel: 'EMAIL',
      scope: 'ORGANIZATION',
      name: 'Customer Follow-up',
      description: 'Short follow-up sent from a task when a customer is waiting on us.',
      subject: 'An update on your order, {{FirstName}}',
      html:
        '<p>Hi {{FirstName}},</p>' +
        '<p>Thanks for your patience. {{Assignee}} from our team is looking after this ' +
        'personally and will come back to you with a firm date.</p>' +
        '<p>Reference: {{TaskId}} — {{TaskTitle}}</p>' +
        '<p>— Team Paarsiv</p>',
      text:
        'Hi {{FirstName}},\n\nThanks for your patience. {{Assignee}} is looking after this ' +
        'and will come back with a firm date.\n\nReference: {{TaskId}} — {{TaskTitle}}',
      variables: ['FirstName', 'Assignee', 'TaskId', 'TaskTitle'],
      status: 'APPROVED',
    },
  });
  await prisma.template.create({
    data: {
      organizationId: org.id,
      channel: 'EMAIL',
      scope: 'PROJECT',
      projectId: fnp.id,
      name: 'Festive Offer Announcement',
      subject: '{{FirstName}}, your festive picks are ready',
      html: '<p>Hi {{FirstName}},</p><p>Handpicked festive gifting from {{Company}}.</p>',
      variables: ['FirstName', 'Company'],
      status: 'APPROVED',
    },
  });
  const dispatchTemplate = await prisma.template.create({
    data: {
      organizationId: org.id,
      channel: 'WHATSAPP',
      scope: 'ORGANIZATION',
      name: 'order_dispatch_update',
      language: 'en',
      category: 'UTILITY',
      headerText: 'Order update',
      bodyText: 'Hello {{1}}, your order {{2}} has been dispatched and arrives by {{3}}.',
      footerText: 'Reply STOP to opt out',
      buttons: [{ type: 'QUICK_REPLY', text: 'Track order' }],
      variables: ['1', '2', '3'],
      status: 'APPROVED',
      externalId: 'order_dispatch_update',
    },
  });
  await prisma.template.create({
    data: {
      organizationId: org.id,
      channel: 'WHATSAPP',
      scope: 'ORGANIZATION',
      name: 'task_update_notice',
      language: 'en',
      category: 'UTILITY',
      bodyText: 'Hello {{1}}, your task {{2}} has been updated.',
      variables: ['1', '2'],
      status: 'PENDING_APPROVAL',
    },
  });

  // --- Campaign and the communication trail -------------------------------
  const campaign = await prisma.campaign.create({
    data: {
      organizationId: org.id,
      projectId: fnp.id,
      code: 'FNP-FESTIVE-26',
      name: 'FNP Festive 2026 — Wave 1',
      ownerId: u.tanvi.id,
      channel: 'EMAIL',
      templateId: followUpTemplate.id,
      contactListId: festiveList.id,
      scheduledAt: at(3, 10),
      status: 'SCHEDULED',
    },
  });

  const trail = [
    [contacts[0], 'DELIVERED', -2],
    [contacts[1], 'OPENED', -2],
    [contacts[6], 'BOUNCED', -1],
  ];
  for (const [contact, state, days] of trail) {
    const sentAt = at(days, 10);
    const communication = await prisma.communication.create({
      data: {
        organizationId: org.id,
        channel: 'EMAIL',
        status: state,
        taskId: followUp.id,
        projectId: fnp.id,
        campaignId: campaign.id,
        contactId: contact.id,
        templateId: followUpTemplate.id,
        sentById: u.ritu.id,
        toAddress: contact.email,
        subject: `An update on your order, ${contact.firstName}`,
        bodyPreview: 'Thanks for your patience. Ritu Bansal from our team is looking after this…',
        variables: { FirstName: contact.firstName, TaskId: followUp.key },
        providerMessageId: `mock-${contact.id.slice(-8)}`,
        sentAt,
        deliveredAt: state === 'BOUNCED' ? null : new Date(sentAt.getTime() + 90_000),
        openedAt: state === 'OPENED' ? new Date(sentAt.getTime() + 2_400_000) : null,
        failedAt: state === 'BOUNCED' ? new Date(sentAt.getTime() + 120_000) : null,
        errorCode: state === 'BOUNCED' ? 'HARD_BOUNCE' : null,
        errorMessage: state === 'BOUNCED' ? 'Recipient address does not exist' : null,
      },
    });
    const events = [['SENT', 0]];
    if (state !== 'BOUNCED') events.push(['DELIVERED', 90_000]);
    if (state === 'OPENED') events.push(['OPENED', 2_400_000]);
    if (state === 'BOUNCED') events.push(['BOUNCED', 120_000]);
    await prisma.communicationEvent.createMany({
      data: events.map(([type, offset]) => ({
        communicationId: communication.id,
        type,
        occurredAt: new Date(sentAt.getTime() + offset),
      })),
    });
  }

  const whatsappSend = await prisma.communication.create({
    data: {
      organizationId: org.id,
      channel: 'WHATSAPP',
      status: 'READ',
      taskId: followUp.id,
      projectId: fnp.id,
      contactId: contacts[0].id,
      templateId: dispatchTemplate.id,
      sentById: u.ritu.id,
      toAddress: contacts[0].whatsappNumber,
      bodyPreview: 'Hello Ananya, your order FNP-88213 has been dispatched and arrives by Friday.',
      variables: { 1: 'Ananya', 2: 'FNP-88213', 3: 'Friday' },
      providerMessageId: 'wamid.mock-0001',
      sentAt: at(-1, 12),
      deliveredAt: at(-1, 12.05),
      readAt: at(-1, 13),
    },
  });
  await prisma.communicationEvent.createMany({
    data: [
      { communicationId: whatsappSend.id, type: 'SENT', occurredAt: at(-1, 12) },
      { communicationId: whatsappSend.id, type: 'DELIVERED', occurredAt: at(-1, 12.05) },
      { communicationId: whatsappSend.id, type: 'READ', occurredAt: at(-1, 13) },
    ],
  });

  // An inbound reply, recent enough that the 24-hour service window is open —
  // the inbox needs a conversation someone can actually answer.
  const inbound = await prisma.communication.create({
    data: {
      organizationId: org.id,
      channel: 'WHATSAPP',
      direction: 'INBOUND',
      status: 'DELIVERED',
      contactId: contacts[0].id,
      taskId: followUp.id,
      projectId: fnp.id,
      toAddress: contacts[0].whatsappNumber,
      body: 'Thanks! Any chance it arrives before Thursday? I need it for a gift.',
      bodyPreview: 'Thanks! Any chance it arrives before Thursday? I need it for a gift.',
      providerMessageId: 'wamid.mock-inbound-0001',
      sentAt: new Date(now - 90 * 60 * 1000),
      deliveredAt: new Date(now - 90 * 60 * 1000),
    },
  });
  await prisma.communicationEvent.create({
    data: {
      communicationId: inbound.id,
      type: 'DELIVERED',
      occurredAt: new Date(now - 90 * 60 * 1000),
    },
  });

  // A second conversation whose window has closed, so the inbox shows both
  // states and the template-only path is visible without waiting a day.
  const staleInbound = await prisma.communication.create({
    data: {
      organizationId: org.id,
      channel: 'WHATSAPP',
      direction: 'INBOUND',
      status: 'DELIVERED',
      contactId: contacts[4].id,
      toAddress: contacts[4].whatsappNumber,
      body: 'Do you ship to Pune?',
      bodyPreview: 'Do you ship to Pune?',
      providerMessageId: 'wamid.mock-inbound-0002',
      sentAt: at(-3, 9),
      deliveredAt: at(-3, 9),
    },
  });
  await prisma.communicationEvent.create({
    data: { communicationId: staleInbound.id, type: 'DELIVERED', occurredAt: at(-3, 9) },
  });

  await prisma.integrationConfig.createMany({
    data: [
      {
        organizationId: org.id,
        provider: 'SFMC',
        isEnabled: true,
        mockMode: true,
        config: {
          dePrefix: 'APP_',
          emailDefinitionKey: 'orbit-transactional-email',
          mirrorAppRecords: true,
        },
      },
      {
        organizationId: org.id,
        provider: 'META_WHATSAPP',
        isEnabled: true,
        mockMode: true,
        config: { apiVersion: 'v21.0', displayName: 'Paarsiv Support' },
      },
    ],
  });

  await prisma.notification.createMany({
    data: [
      {
        organizationId: org.id,
        userId: u.priya.id,
        type: 'task.assigned',
        title: 'FNP-103 assigned to you',
        body: 'Email campaign integration',
        entityType: 'TASK',
        entityId: integration.id,
        createdAt: at(-8, 10),
      },
      {
        organizationId: org.id,
        userId: u.tanvi.id,
        type: 'comms.failed',
        title: 'An email bounced',
        body: 'pooja.shetty@example.com — hard bounce',
        entityType: 'COMMUNICATION',
        entityId: whatsappSend.id,
        createdAt: at(-1, 10),
      },
    ],
  });

  const counts = {
    users: people.length,
    projects: 3,
    tasks: fnpTasks.length + mcTasks.length + lkTasks.length + 3,
    contacts: contacts.length,
    templates: 4,
  };
  console.log('Seeded Paarsiv Technologies:', counts);
  console.log('App:     shubham@paarsiv.com / Passw0rd!   → http://localhost:3200');
  console.log('Console: ops@paarsiv.com / Operator!23     → http://localhost:3200/console');
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
