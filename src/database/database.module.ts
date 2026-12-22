import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { Env } from '../config/env.js';
import { runMigrations } from './migrate.js';
import * as schema from './schema.js';

export type Database = NodePgDatabase<typeof schema>;

// During a rollout two revisions can each run 3 instances: up to 18 connections, below the 22
// that db-f1-micro leaves for applications. Migrations borrow one of the pool's connections.
const POOL_SIZE = 3;

@Module({
  imports: [
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: async (config: ConfigService<Env, true>) => {
        const pool = new Pool({
          connectionString: config.get('DATABASE_URL', { infer: true }),
          max: POOL_SIZE,
          // A request that cannot get a connection within 5 s fails (500) and the provider
          // retries it later, instead of queueing ever more work behind a saturated database.
          connectionTimeoutMillis: 5_000,
          // The server cancels a statement after 10 s, so a stuck query cannot hold a
          // connection forever.
          statement_timeout: 10_000,
          keepAlive: true,
        });

        // The factory resolves before Nest opens the HTTP port, so no request ever meets an
        // unmigrated schema.
        await runMigrations(pool);
        return { db: drizzle({ client: pool, schema }) };
      },
    }),
  ],
})
export class DatabaseModule {}
