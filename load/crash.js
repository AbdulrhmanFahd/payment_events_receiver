// The crash test: RATE refunds per second of 1 halala each, all to one payment, with retries the
// way a provider retries. node load/run.mjs crash kills the service mid-test and restarts it, then
// checks that every refund the service acknowledged is counted exactly once.
import exec from 'k6/execution';
import { Counter } from 'k6/metrics';
import { sleep } from 'k6';
import {
  breakdown,
  deliver,
  paymentEvent,
  RUN_ID,
  SUMMARY_TREND_STATS,
  writeSummary,
} from './lib.js';

const RATE = Number(__ENV.RATE || 200);
const DURATION = __ENV.DURATION || '40s';
const PAYMENT_ID = `pay_${RUN_ID}_crash`;
const MAX_ATTEMPTS = 30;

const deliveredFirstTry = new Counter('delivered_first_try');
const deliveredAfterRetry = new Counter('delivered_after_retry');
const undelivered = new Counter('undelivered');
const retries = new Counter('retries');

export const options = {
  discardResponseBodies: true,
  setupTimeout: '60s',
  summaryTrendStats: SUMMARY_TREND_STATS,
  scenarios: {
    refunds: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 300,
      maxVUs: 3000,
      // Long enough for the retries of the last refunds to finish.
      gracefulStop: '90s',
      exec: 'refund',
    },
  },
  thresholds: { undelivered: ['count==0'], ...breakdown(['refunds']) },
};

export function setup() {
  // Paid far more than the refunds can add up to, so the payment stays partially refunded.
  for (const type of ['payment.created', 'payment.paid']) {
    const response = deliver(paymentEvent(`evt_${RUN_ID}_${type}`, type, PAYMENT_ID, 100_000_000));
    if (response.status !== 200) {
      throw new Error(`Setup failed with ${response.status}: is the service up?`);
    }
  }
}

export function refund() {
  const event = paymentEvent(
    `evt_${RUN_ID}_refund_${exec.scenario.iterationInTest}`,
    'payment.refunded',
    PAYMENT_ID,
    1,
  );
  // The same body on every attempt: a retry of an event the service stored is a redelivery.
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const response = deliver(event);
    if (response.status === 200) {
      (attempt === 1 ? deliveredFirstTry : deliveredAfterRetry).add(1);
      return;
    }
    if (response.status >= 400 && response.status < 500) {
      break;
    }
    retries.add(1);
    sleep(Math.min(0.25 * 2 ** (attempt - 1), 2));
  }
  undelivered.add(1);
}

export function handleSummary(data) {
  return writeSummary(data);
}
