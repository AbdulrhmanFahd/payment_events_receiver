# 0003 Drizzle ORM, with migrations applied at startup under a lock

**Status:** Accepted

## Context

The brief allows any database library. The service runs two statements, one of which must be `INSERT ... ON CONFLICT DO NOTHING RETURNING`. The schema must be created and evolved the same way on a laptop, in CI and on Cloud SQL.

## Decision

- **Drizzle ORM** with the `pg` driver, registered through **`@nestjs/drizzle`**, NestJS's own integration. Tables are TypeScript, queries are typed SQL, and `onConflictDoNothing().returning()` expresses the idempotent insert directly.
- **Drizzle Kit** generates SQL migrations from `src/database/schema.ts` into `drizzle/`. They are committed and reviewed like code.
- **Migrations are applied when the service starts**, inside the factory that creates the database connection, while holding a PostgreSQL advisory lock. Nest opens the HTTP port only after that factory has resolved, and Cloud Run sends traffic to a revision only after its port opens, so a revision never serves requests against a schema it does not know.

## Consequences

- One artifact, one deploy step: no separate migration job to sequence with the rollout.
- Several instances starting together are safe: the advisory lock makes them apply migrations one at a time, and the later ones find nothing to do.
- Migrations must stay backward compatible with the previous revision, which keeps serving until the new one is ready. This is good practice anyway.
- The application's database user owns the schema. Acceptable for a single-service database.

## Alternatives considered

- **TypeORM.** Heavier, with decorator-based entities; its migration tooling is awkward with ESM.
- **Prisma.** Generated client and a schema language of its own, more machinery than two statements need.
- **Plain `pg` with handwritten SQL.** Fewer dependencies, but no typed queries and no migration tooling.
- **A separate migration step in the release pipeline (a job or `drizzle-kit migrate`).** The textbook answer for large teams; here it would add a deployable and an ordering dependency to protect against a race that the advisory lock already prevents.
