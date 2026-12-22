import { z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z
    .string()
    .trim()
    .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// or postgresql:// connection URL'),
  WEBHOOK_SECRET: z
    .string()
    .min(16, 'must be at least 16 characters')
    // A secret stored with a trailing newline (echo secret | gcloud secrets create ...)
    // would make every signature fail; refusing to start makes that mistake visible.
    .refine((secret) => secret === secret.trim(), 'must not start or end with whitespace'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
  // Overload protection (ADR 0007): requests processed at once, requests waiting, and how long.
  MAX_CONCURRENT_REQUESTS: z.coerce.number().int().min(1).default(32),
  MAX_QUEUED_REQUESTS: z.coerce.number().int().min(0).default(1000),
  MAX_QUEUE_WAIT_MS: z.coerce.number().int().min(1).default(3000),
});

export type Env = z.infer<typeof envSchema>;

/** Given to ConfigModule: the process refuses to start with a missing or malformed variable. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
