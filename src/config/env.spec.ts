import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.js';

const valid = {
  DATABASE_URL: 'postgresql://payments:payments@localhost:5432/payments',
  WEBHOOK_SECRET: 'whsec_wathba_task',
};

describe('validateEnv', () => {
  it('accepts a complete environment and defaults the rest', () => {
    expect(validateEnv(valid)).toEqual({
      ...valid,
      PORT: 8080,
      MAX_CONCURRENT_REQUESTS: 32,
      MAX_QUEUED_REQUESTS: 1000,
      MAX_QUEUE_WAIT_MS: 3000,
    });
  });

  it('reads the overload limits from their string form', () => {
    const env = validateEnv({
      ...valid,
      MAX_CONCURRENT_REQUESTS: '8',
      MAX_QUEUED_REQUESTS: '0',
      MAX_QUEUE_WAIT_MS: '500',
    });
    expect(env).toMatchObject({
      MAX_CONCURRENT_REQUESTS: 8,
      MAX_QUEUED_REQUESTS: 0,
      MAX_QUEUE_WAIT_MS: 500,
    });
  });

  it('refuses to run with no request at a time', () => {
    expect(() => validateEnv({ ...valid, MAX_CONCURRENT_REQUESTS: '0' })).toThrow(
      'MAX_CONCURRENT_REQUESTS',
    );
  });

  it('reads PORT from its string form', () => {
    expect(validateEnv({ ...valid, PORT: '3000' }).PORT).toBe(3000);
  });

  it.each(['DATABASE_URL', 'WEBHOOK_SECRET'])('refuses to start without %s', (name) => {
    const env: Record<string, unknown> = { ...valid };
    delete env[name];
    expect(() => validateEnv(env)).toThrow(name);
  });

  it.each(['localhost:5432/payments', '   ', 'mysql://localhost/payments'])(
    'refuses DATABASE_URL=%j',
    (url) => {
      expect(() => validateEnv({ ...valid, DATABASE_URL: url })).toThrow('DATABASE_URL');
    },
  );

  it('refuses a secret shorter than 16 characters', () => {
    expect(() => validateEnv({ ...valid, WEBHOOK_SECRET: 'x' })).toThrow('WEBHOOK_SECRET');
  });

  it.each(['whsec_wathba_task\n', ' whsec_wathba_task'])(
    'refuses a secret with surrounding whitespace (%j)',
    (secret) => {
      expect(() => validateEnv({ ...valid, WEBHOOK_SECRET: secret })).toThrow('whitespace');
    },
  );

  it.each(['0', '65536', 'http'])('refuses PORT=%s', (port) => {
    expect(() => validateEnv({ ...valid, PORT: port })).toThrow('PORT');
  });
});
