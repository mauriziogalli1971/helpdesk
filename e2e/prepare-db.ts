// Resets the E2E database to a clean, migrated, seeded state.
// Run by the API webServer in playwright.config.ts, with cwd = apps/api.
import { execSync } from 'node:child_process';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');

// Guard: this wipes the database, so refuse anything not clearly a test DB.
const dbName = new URL(url).pathname.slice(1);
if (!dbName.endsWith('_test')) {
  throw new Error(`Refusing to reset "${dbName}": E2E database name must end with "_test"`);
}

const run = (cmd: string) => execSync(cmd, { stdio: 'inherit', env: process.env });

run('npx prisma migrate reset --force'); // creates the DB if missing; no auto-seed in Prisma 7
run('npx prisma db seed');
