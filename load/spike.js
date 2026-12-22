// The spike: SPIKE_RATE webhooks per second for SPIKE_SECONDS (by default 100,000/s for 10 s, a
// million webhooks), while a probe reads a payment 5 times a second, before, during and after.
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

const SPIKE_RATE = Number(__ENV.SPIKE_RATE || 100_000);
const SPIKE_SECONDS = Number(__ENV.SPIKE_SECONDS || 10);
// Each virtual user holds one request at a time. When all are busy, k6 cannot start more
// requests, and counts the ones it could not send as dropped iterations.
const MAX_VUS = Number(__ENV.MAX_VUS || 2000);

export const options = {
  discardResponseBodies: true,
  setupTimeout: '60s',
  summaryTrendStats: SUMMARY_TREND_STATS,
  scenarios: {
    spike: {
      executor: 'constant-arrival-rate',
      rate: SPIKE_RATE,
      timeUnit: '1s',
      duration: `${SPIKE_SECONDS}s`,
      preAllocatedVUs: MAX_VUS,
      maxVUs: MAX_VUS,
      startTime: '5s',
      gracefulStop: '30s',
      exec: 'webhook',
    },
    probe: {
      executor: 'constant-arrival-rate',
      rate: 5,
      timeUnit: '1s',
      duration: `${SPIKE_SECONDS + 40}s`,
      preAllocatedVUs: 10,
      maxVUs: 60,
      gracefulStop: '15s',
      exec: 'probe',
    },
  },
  thresholds: breakdown(['spike', 'probe']),
};

export function setup() {
  return { payments: seedPayments(20) };
}

export function webhook() {
  deliver(lifecycleEvent(exec.scenario.iterationInTest));
}

export function probe(data) {
  getPayment(data.payments[exec.scenario.iterationInTest % data.payments.length]);
}

export function handleSummary(data) {
  return writeSummary(data);
}
