/**
 * Local dev database: real PostgreSQL via embedded-postgres — no Docker or
 * system install required. Data persists in apps/api/.pg-embedded/.
 * Port 5435 so it can run alongside SchoolOS (5433) and Sales OS (5434).
 * Usage: npm run db:dev   (keep it running; Ctrl+C to stop)
 */
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const databaseDir = join(root, '.pg-embedded');

const pg = new EmbeddedPostgres({
  databaseDir,
  user: 'postgres',
  password: 'postgres',
  port: 5435,
  persistent: true,
});

if (!existsSync(join(databaseDir, 'PG_VERSION'))) {
  console.log('Initialising embedded PostgreSQL cluster…');
  await pg.initialise();
}

await pg.start();

const client = pg.getPgClient();
await client.connect();
const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = 'orbit'");
if (rowCount === 0) {
  await client.query('CREATE DATABASE orbit');
  console.log('Created database "orbit"');
}
await client.end();

console.log('PostgreSQL ready on postgresql://postgres:postgres@localhost:5435/orbit');

const shutdown = async () => {
  console.log('\nStopping embedded PostgreSQL…');
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
