import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Pool } from 'pg';

// Resolves to <project>/drizzle both from src/database (tests) and dist/database (the image).
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

// Any constant works, as long as every instance of the service uses the same one.
const MIGRATION_LOCK_KEY = 7_261_642;

/**
 * Applies pending migrations while holding a PostgreSQL advisory lock, so instances that start
 * at the same time apply them one after another instead of racing.
 */
export async function runMigrations(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    await migrate(drizzle({ client }), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    // Closing this connection ends its session, which releases the lock even if migrating failed.
    client.release(true);
  }
}
