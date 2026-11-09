/**
 * Creates the first console operator on a fresh deployment.
 *
 * Without this a production database has no way into /console at all: the demo
 * seed is the only other thing that creates an operator, and it replaces the
 * whole demo organisation, which is not something to run against real data. The
 * console's own create-operator endpoint needs an operator to already be signed
 * in, so it cannot make the first one.
 *
 *   node apps/api/prisma/bootstrap-operator.mjs
 *
 * Reads ORBIT_BOOTSTRAP_OPERATOR_EMAIL, _NAME and _PASSWORD from the
 * environment — passed in for one run rather than stored on the service, since
 * this is needed once and a standing env var holding a console password is a
 * standing risk.
 *
 * Refuses to run if any operator already exists. That is the important part:
 * this is reachable by anyone who can run a command against the container, so
 * it must never be a way to add a second, quieter owner to a live system.
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

/** Console passwords are held to 12 characters against the app's 8, because
 *  the credential reaches every client's Salesforce org. */
const MIN_LENGTH = 12;

async function main() {
  const email = (process.env.ORBIT_BOOTSTRAP_OPERATOR_EMAIL ?? '').toLowerCase().trim();
  const name = (process.env.ORBIT_BOOTSTRAP_OPERATOR_NAME ?? '').trim();
  const password = process.env.ORBIT_BOOTSTRAP_OPERATOR_PASSWORD ?? '';

  const missing = [
    !email && 'ORBIT_BOOTSTRAP_OPERATOR_EMAIL',
    !name && 'ORBIT_BOOTSTRAP_OPERATOR_NAME',
    !password && 'ORBIT_BOOTSTRAP_OPERATOR_PASSWORD',
  ].filter(Boolean);

  if (missing.length > 0) {
    console.error(`Set ${missing.join(', ')} and run this again.`);
    process.exitCode = 1;
    return;
  }

  if (password.length < MIN_LENGTH) {
    console.error(
      `The console password must be at least ${MIN_LENGTH} characters — it reaches every client's credentials.`,
    );
    process.exitCode = 1;
    return;
  }

  const existing = await prisma.platformOperator.count();
  if (existing > 0) {
    console.error(
      `Refusing: ${existing} operator account(s) already exist. ` +
        'Create further operators from the console, where the action is attributable and audited.',
    );
    process.exitCode = 1;
    return;
  }

  const created = await prisma.platformOperator.create({
    data: {
      email,
      name,
      // The first operator owns the console: without an owner nobody can ever
      // create a second one.
      isOwner: true,
      isActive: true,
      passwordHash: await bcrypt.hash(password, 10),
    },
    select: { id: true, email: true, name: true },
  });

  console.log(`Console owner created: ${created.name} <${created.email}>`);
  console.log('Sign in at /console. This script will refuse to run again.');
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
