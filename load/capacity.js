// One step of the capacity test: webhooks at a constant RATE per second, plus one payment read for
// every four webhooks, for DURATION. node load/run.mjs capacity runs it at increasing rates.
import exec from 'k6/execution';
import {
  breakdown,
  deliver,
  getPayment,
  lifecycleEvent,
  seedPayments,
  SUMMARY_TREND_STATS,
  writeSummary,
} from './lib.js';

const RATE = Number(__ENV.RATE || 500);
const DURATION = __ENV.DURATION || '20s';

export const options = {
  discardResponseBodies: true,
  setupTimeout: '60s',
  summaryTrendStats: SUMMARY_TREND_STATS,
  scenarios: {
    webhooks: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: Math.min(RATE, 1000),
      maxVUs: 2000,
      gracefulStop: '15s',
      exec: 'webhook',
    },
    reads: {
      executor: 'constant-arrival-rate',
      rate: Math.max(1, Math.round(RATE / 4)),
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 50,
      maxVUs: 500,
      gracefulStop: '15s',
      exec: 'read',
    },
  },
  thresholds: breakdown(['webhooks', 'reads']),
};

export function setup() {
  return { payments: seedPayments(50) };
}

export function webhook() {
  deliver(lifecycleEvent(exec.scenario.iterationInTest));
}

export function read(data) {
  getPayment(data.payments[exec.scenario.iterationInTest % data.payments.length]);
}

export function handleSummary(data) {
  return writeSummary(data);
}
