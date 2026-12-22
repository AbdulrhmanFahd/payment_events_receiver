// Shared by the load tests: events signed the way the provider signs them, and the summary file.
import crypto from 'k6/crypto';
import http from 'k6/http';

export const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const SECRET = __ENV.WEBHOOK_SECRET || 'whsec_wathba_task';

// Every event id of a run starts with it, so runs never collide and their rows can be counted.
export const RUN_ID = __ENV.RUN_ID;
if (!RUN_ID) {
  throw new Error('Set RUN_ID; node load/run.mjs does');
}

// A provider's delivery timeout: a webhook that is not answered within it has failed.
const TIMEOUT = '10s';

export const SUMMARY_TREND_STATS = ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'];

// Every fourth event starts a payment; the next three pay it and refund it in two parts. The four
// are sent by different virtual users at nearly the same time, so they often arrive out of order.
const LIFECYCLE = [
  ['payment.created', 15075],
  ['payment.paid', 15075],
  ['payment.refunded', 5000],
  ['payment.refunded', 10075],
];

export function paymentEvent(id, type, paymentId, amount) {
  return {
    id,
    type,
    created_at: new Date().toISOString(),
    data: { payment_id: paymentId, amount, currency: 'SAR' },
  };
}

export function lifecycleEvent(n) {
  const [type, amount] = LIFECYCLE[n % LIFECYCLE.length];
  return paymentEvent(`evt_${RUN_ID}_${n}`, type, `pay_${RUN_ID}_${Math.floor(n / 4)}`, amount);
}

export function deliver(event) {
  const body = JSON.stringify(event);
  return http.post(`${BASE_URL}/webhooks/payments`, body, {
    headers: {
      'Content-Type': 'application/json',
      'X-Signature': crypto.hmac('sha256', SECRET, body, 'hex'),
    },
    timeout: TIMEOUT,
    tags: { name: 'POST /webhooks/payments' },
  });
}

export function getPayment(paymentId) {
  return http.get(`${BASE_URL}/payments/${paymentId}`, {
    timeout: TIMEOUT,
    // One metric series for every payment id, instead of one per URL.
    tags: { name: 'GET /payments/{payment_id}' },
  });
}

/** Creates payments, each created and paid, for read requests to find. */
export function seedPayments(count) {
  const ids = [];
  for (let i = 0; i < count; i++) {
    const paymentId = `pay_${RUN_ID}_seed_${i}`;
    for (const type of ['payment.created', 'payment.paid']) {
      const response = deliver(
        paymentEvent(`evt_${RUN_ID}_seed_${i}_${type}`, type, paymentId, 15075),
      );
      if (response.status !== 200) {
        throw new Error(`Seeding failed with ${response.status}: is the service up?`);
      }
    }
    ids.push(paymentId);
  }
  return ids;
}

const STATUSES = [200, 400, 401, 404, 413, 429, 500, 502, 503, 0];

/** Thresholds that cannot fail. Declaring them makes the summary count requests per status and scenario. */
export function breakdown(scenarios) {
  const thresholds = {};
  for (const scenario of scenarios) {
    thresholds[`http_req_duration{scenario:${scenario}}`] = ['max>=0'];
    thresholds[`dropped_iterations{scenario:${scenario}}`] = ['count>=0'];
    for (const status of STATUSES) {
      thresholds[`http_reqs{scenario:${scenario},status:${status}}`] = ['count>=0'];
    }
  }
  return thresholds;
}

/** summary.json in RESULTS_DIR for node load/run.mjs, and the key numbers on stdout for runs elsewhere. */
export function writeSummary(data) {
  return {
    [`${__ENV.RESULTS_DIR || '.'}/summary.json`]: JSON.stringify(data, null, 1),
    stdout: keyNumbers(data),
  };
}

function keyNumbers(data) {
  const lines = [];
  for (const [name, metric] of Object.entries(data.metrics)) {
    const values = metric.values;
    if (name.startsWith('http_req_duration{') && values.max > 0) {
      const ms = (key) => `${(values[key] ?? 0).toFixed(1)} ms`;
      lines.push(
        `${name}: median ${ms('med')}, p95 ${ms('p(95)')}, p99 ${ms('p(99)')}, max ${ms('max')}`,
      );
    } else if (metric.type === 'counter' && name.includes('{') && values.count > 0) {
      lines.push(`${name}: ${values.count}`);
    } else if (metric.type === 'counter' && !name.includes('{') && !name.startsWith('data_')) {
      lines.push(`${name}: ${values.count}`);
    }
  }
  return `\n${lines.sort().join('\n')}\n`;
}
