import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { join } from 'node:path';
import type { Db } from './client';

export async function runMigrations(db: Db, folder = join(process.cwd(), 'drizzle')) {
  await migrate(db, { migrationsFolder: folder });
}
