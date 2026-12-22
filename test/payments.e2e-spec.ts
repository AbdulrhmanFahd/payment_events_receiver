import { randomUUID } from 'node:crypto';
import { Logger, type Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AdmissionQueue } from '../src/admission/admission-queue.js';
import { admissionControl } from '../src/admission/admission.middleware.js';
import { APP_OPTIONS, configureApp } from '../src/app.setup.js';
import { runMigrations } from '../src/database/migrate.js';
import { PaymentEventStore } from '../src/payments/payment-event.store.js';
import { computeSignature } from '../src/webhooks/signature.js';

const SECRET = 'whsec_wathba_task';
const BRIEF_BODY =
  '{"id":"evt_0001","type":"payment.created","created_at":"2026-12-22T10:15:30.000Z","data":{"payment_id":"pay_1042","amount":15075,"currency":"SAR"}}';
const BRIEF_SIGNATURE = '0142d8b8810ca47918050fe4f98fcac7c5bf19ba7722431408350aa0f80f19c2';

let container: StartedPostgreSqlContainer;
let appModule: Type;
let app: NestExpressApplication;
let db: Pool;
let baseUrl: string;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-alpine').start();
  process.env.DATABASE_URL = container.getConnectionUri();
  process.env.WEBHOOK_SECRET = SECRET;

  // ConfigModule validates the environment when app.module is first imported,
  // so it is imported only after the variables are set.
  appModule = (await import('../src/app.module.js')).AppModule;
  const moduleRef = await Test.createTestingModule({ imports: [appModule] }).compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({
    ...APP_OPTIONS,
    logger: ['error', 'warn'],
  });
  configureApp(app);
  // A real listening server, as in production; concurrent requests need one anyway.
  await app.listen(0);
  baseUrl = await app.getUrl();

  db = new Pool({ connectionString: container.getConnectionUri() });
});

afterAll(async () => {
  await app?.close();
  await db?.end();
  await container?.stop();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function post(body: string, signature: string | null = computeSignature(body, SECRET)) {
  const call = request(baseUrl).post('/webhooks/payments').set('Content-Type', 'application/json');
  if (signature !== null) {
    call.set('X-Signature', signature);
  }
  return call.send(body);
}

function deliver(event: object) {
  return post(JSON.stringify(event));
}

function getPayment(paymentId: string) {
  return request(baseUrl).get(`/payments/${encodeURIComponent(paymentId)}`);
}

function newPaymentId(): string {
  return `pay_${randomUUID()}`;
}

function paymentEvent(type: string, paymentId: string, amount: number, minute = 0) {
  return {
    id: `evt_${randomUUID()}`,
    type,
    created_at: new Date(Date.UTC(2026, 11, 22, 10, minute)).toISOString(),
    data: { payment_id: paymentId, amount, currency: 'SAR' },
  };
}

async function countStored(eventId: string): Promise<number> {
  const { rows } = await db.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM payment_events WHERE id = $1',
    [eventId],
  );
  return rows[0]?.count ?? 0;
}

describe('POST /webhooks/payments', () => {
  it("accepts the brief's example request and reports the payment", async () => {
    const response = await post(BRIEF_BODY, BRIEF_SIGNATURE);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ received: true, duplicate: false });
    expect(response.headers['x-powered-by']).toBeUndefined();

    const payment = await getPayment('pay_1042');
    expect(payment.status).toBe(200);
    expect(payment.body).toEqual({
      payment_id: 'pay_1042',
      status: 'created',
      amount: 15075,
      refunded_amount: 0,
      currency: 'SAR',
    });
    expect(Object.keys(payment.body)).toEqual([
      'payment_id',
      'status',
      'amount',
      'refunded_amount',
      'currency',
    ]);
  });

  describe('signature', () => {
    it.each<[string, (body: string) => string | null]>([
      ['missing', () => null],
      ['made with another secret', (body) => computeSignature(body, 'whsec_another')],
      ['for another body', () => computeSignature('{}', SECRET)],
      ['malformed', () => 'not-a-signature'],
    ])('answers 401 when the signature is %s, and stores nothing', async (_name, sign) => {
      const event = paymentEvent('payment.created', newPaymentId(), 15075);
      const body = JSON.stringify(event);

      const response = await post(body, sign(body));

      expect(response.status).toBe(401);
      expect(await countStored(event.id)).toBe(0);
    });

    it('answers 401 for a body changed after it was signed', async () => {
      const event = paymentEvent('payment.created', newPaymentId(), 15075);
      const signature = computeSignature(JSON.stringify(event), SECRET);
      const tampered = JSON.stringify({ ...event, data: { ...event.data, amount: 1 } });

      expect((await post(tampered, signature)).status).toBe(401);
    });

    it.each([
      ['an invalid event', '{}'],
      ['a body that is not JSON', '{"id": "evt_'],
      ['an empty body', ''],
    ])('checks the signature first, so an unsigned request with %s is 401', async (_name, body) => {
      expect((await post(body, null)).status).toBe(401);
    });

    it('accepts a correctly signed body whatever its Content-Type', async () => {
      const event = paymentEvent('payment.created', newPaymentId(), 15075);
      const body = JSON.stringify(event);
      const response = await request(baseUrl)
        .post('/webhooks/payments')
        .set('Content-Type', 'text/plain')
        .set('X-Signature', computeSignature(body, SECRET))
        .send(body);

      expect(response.status).toBe(200);
      expect(await countStored(event.id)).toBe(1);
    });
  });

  describe('validation', () => {
    it('answers 400 for a signed body that is not JSON', async () => {
      expect((await post('{"id": "evt_')).status).toBe(400);
    });

    it('answers 400 for a signed empty body', async () => {
      expect((await post('')).status).toBe(400);
    });

    it('answers 413 for a body over 100 kB', async () => {
      expect((await post(`{"padding":"${'x'.repeat(101 * 1024)}"}`)).status).toBe(413);
    });

    it('answers 400, not 500 on every retry, for text PostgreSQL cannot store', async () => {
      const event = paymentEvent('payment.created', newPaymentId(), 15075);
      const body = JSON.stringify({ ...event, note: 'nul:\u0000' });

      expect((await post(body)).status).toBe(400);
      expect(await countStored(event.id)).toBe(0);
    });

    it('answers 400 with the reason for each invalid field', async () => {
      const event = paymentEvent('payment.paid', newPaymentId(), 15075);
      const response = await deliver({
        ...event,
        data: { ...event.data, amount: 150.75, currency: 'sar' },
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toEqual(
        expect.arrayContaining([
          expect.stringContaining('data.amount'),
          expect.stringContaining('data.currency'),
        ]),
      );
      expect(await countStored(event.id)).toBe(0);
    });

    it('answers 400 for an event type outside payment.*', async () => {
      const event = paymentEvent('order.created', newPaymentId(), 15075);
      expect((await deliver(event)).status).toBe(400);
    });
  });

  describe('delivery as it happens in real life', () => {
    it('counts a redelivered refund once', async () => {
      const paymentId = newPaymentId();
      const refund = paymentEvent('payment.refunded', paymentId, 5000, 2);
      await deliver(paymentEvent('payment.created', paymentId, 15075, 0));
      await deliver(paymentEvent('payment.paid', paymentId, 15075, 1));
      const logError = vi.spyOn(Logger.prototype, 'error');

      const first = await deliver(refund);
      const second = await deliver(refund);
      const third = await deliver(refund);

      expect([first.body, second.body, third.body]).toEqual([
        { received: true, duplicate: false },
        { received: true, duplicate: true },
        { received: true, duplicate: true },
      ]);
      expect((await getPayment(paymentId)).body).toMatchObject({
        status: 'partially_refunded',
        refunded_amount: 5000,
      });
      // Read back from PostgreSQL, the stored event still equals its redelivery.
      expect(logError).not.toHaveBeenCalled();
    });

    it('keeps the first event when an id is reused for a different event', async () => {
      const paymentId = newPaymentId();
      const created = paymentEvent('payment.created', paymentId, 15075);
      await deliver(created);

      const reused = await deliver({ ...created, data: { ...created.data, amount: 1 } });

      expect(reused.status).toBe(200);
      expect(reused.body).toEqual({ received: true, duplicate: true });
      expect((await getPayment(paymentId)).body.amount).toBe(15075);
    });

    it('reports the true state whatever order the events arrive in', async () => {
      const paymentId = newPaymentId();

      await deliver(paymentEvent('payment.refunded', paymentId, 5000, 2));
      expect((await getPayment(paymentId)).body).toMatchObject({
        status: 'partially_refunded',
        amount: null,
        refunded_amount: 5000,
      });

      await deliver(paymentEvent('payment.paid', paymentId, 15075, 1));
      await deliver(paymentEvent('payment.created', paymentId, 15075, 0));
      expect((await getPayment(paymentId)).body).toEqual({
        payment_id: paymentId,
        status: 'partially_refunded',
        amount: 15075,
        refunded_amount: 5000,
        currency: 'SAR',
      });
    });

    it('marks the payment refunded once its refunds add up to the amount', async () => {
      const paymentId = newPaymentId();
      await deliver(paymentEvent('payment.created', paymentId, 15075, 0));
      await deliver(paymentEvent('payment.paid', paymentId, 15075, 1));
      await deliver(paymentEvent('payment.refunded', paymentId, 5000, 2));
      expect((await getPayment(paymentId)).body.status).toBe('partially_refunded');

      await deliver(paymentEvent('payment.refunded', paymentId, 10075, 3));
      expect((await getPayment(paymentId)).body).toMatchObject({
        status: 'refunded',
        refunded_amount: 15075,
      });
    });

    it('reports a failed payment as failed', async () => {
      const paymentId = newPaymentId();
      await deliver(paymentEvent('payment.created', paymentId, 15075, 0));
      await deliver(paymentEvent('payment.failed', paymentId, 15075, 1));

      expect((await getPayment(paymentId)).body.status).toBe('failed');
    });

    it('stores one of twenty copies of an event delivered at the same moment', async () => {
      const refund = paymentEvent('payment.refunded', newPaymentId(), 2000);

      const responses = await Promise.all(Array.from({ length: 20 }, () => deliver(refund)));

      expect(responses.every((response) => response.status === 200)).toBe(true);
      expect(responses.filter((response) => response.body.duplicate === false)).toHaveLength(1);
      expect(await countStored(refund.id)).toBe(1);
    });

    it('counts every one of ten different refunds delivered at the same moment', async () => {
      const paymentId = newPaymentId();
      await deliver(paymentEvent('payment.created', paymentId, 15075, 0));
      await deliver(paymentEvent('payment.paid', paymentId, 15075, 1));

      await Promise.all(
        Array.from({ length: 10 }, () =>
          deliver(paymentEvent('payment.refunded', paymentId, 1000, 2)),
        ),
      );

      expect((await getPayment(paymentId)).body).toMatchObject({
        status: 'partially_refunded',
        refunded_amount: 10000,
      });
    });

    it('acknowledges an event type it does not know, without changing the state', async () => {
      const paymentId = newPaymentId();
      await deliver(paymentEvent('payment.created', paymentId, 15075, 0));

      const response = await deliver(paymentEvent('payment.disputed', paymentId, 15075, 1));

      expect(response.status).toBe(200);
      expect((await getPayment(paymentId)).body.status).toBe('created');
    });
  });

  it('stores the event as received, including fields it does not use', async () => {
    const event = {
      ...paymentEvent('payment.created', newPaymentId(), 15075),
      livemode: false,
    };

    await deliver(event);

    const { rows } = await db.query<{ payload: unknown }>(
      'SELECT payload FROM payment_events WHERE id = $1',
      [event.id],
    );
    expect(rows[0]?.payload).toEqual(event);
  });
});

function loseTheDatabase(): Promise<never> {
  return Promise.reject(new Error('connection to the database lost'));
}

describe('when the service itself fails', () => {
  it('answers 500, so the provider retries, when the event cannot be stored', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [appModule] })
      .overrideProvider(PaymentEventStore)
      .useValue({ append: loseTheDatabase, findByPaymentId: loseTheDatabase })
      .compile();
    const failing = moduleRef.createNestApplication<NestExpressApplication>({
      ...APP_OPTIONS,
      logger: false,
    });
    await failing.init();

    try {
      const body = JSON.stringify(paymentEvent('payment.created', newPaymentId(), 15075));
      const response = await request(failing.getHttpServer())
        .post('/webhooks/payments')
        .set('Content-Type', 'application/json')
        .set('X-Signature', computeSignature(body, SECRET))
        .send(body);

      expect(response.status).toBe(500);
      expect(JSON.stringify(response.body)).not.toContain('database');
    } finally {
      await failing.close();
    }
  });

  it('answers 503 with Retry-After, at once, when it cannot take more requests', async () => {
    const started = Promise.withResolvers<void>();
    const stored = Promise.withResolvers<null>();
    const slowStore = {
      append: () => {
        started.resolve();
        return stored.promise;
      },
      findByPaymentId: () => Promise.resolve([]),
    };
    const moduleRef = await Test.createTestingModule({ imports: [appModule] })
      .overrideProvider(PaymentEventStore)
      .useValue(slowStore)
      .compile();
    const busy = moduleRef.createNestApplication<NestExpressApplication>({
      ...APP_OPTIONS,
      logger: false,
    });
    // Room for one request at a time and none waiting.
    busy.use(
      admissionControl(new AdmissionQueue({ concurrency: 1, queueLength: 0, maxWaitMs: 1 })),
    );
    await busy.listen(0);
    const url = await busy.getUrl();

    try {
      const body = JSON.stringify(paymentEvent('payment.created', newPaymentId(), 15075));
      const send = () =>
        request(url)
          .post('/webhooks/payments')
          .set('Content-Type', 'application/json')
          .set('X-Signature', computeSignature(body, SECRET))
          .send(body);
      const first = send().then((response) => response);
      await started.promise;

      const second = await send();

      expect(second.status).toBe(503);
      expect(second.headers['retry-after']).toBe('5');
      stored.resolve(null);
      expect((await first).status).toBe(200);
    } finally {
      await busy.close();
    }
  });

  it('applies the migrations once when two instances start at the same moment', async () => {
    await db.query('CREATE DATABASE migration_race');
    const url = new URL(container.getConnectionUri());
    url.pathname = '/migration_race';
    const [first, second] = [
      new Pool({ connectionString: url.href }),
      new Pool({ connectionString: url.href }),
    ];

    try {
      await Promise.all([runMigrations(first), runMigrations(second)]);

      const { rows } = await first.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations',
      );
      expect(rows[0]?.count).toBe(1);
    } finally {
      await Promise.all([first.end(), second.end()]);
    }
  });
});

describe('GET /payments/:payment_id', () => {
  it('answers 404 for a payment it has never heard of', async () => {
    const response = await getPayment('pay_never_seen');

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ statusCode: 404 });
  });
});

describe('GET /docs-json', () => {
  it('documents both endpoints', async () => {
    const response = await request(baseUrl).get('/docs-json');

    expect(response.status).toBe(200);
    expect(Object.keys(response.body.paths)).toEqual(
      expect.arrayContaining(['/webhooks/payments', '/payments/{payment_id}']),
    );
  });
});
