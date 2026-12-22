// Runs a load test against the service on this machine (docker compose) and reports what happened.
//
//   node load/run.mjs capacity   webhooks at 250, 500, 1000, ... per second, 20 s a step, until they fail
//   node load/run.mjs spike      a million webhooks in 10 s (SPIKE_RATE, SPIKE_SECONDS, MAX_VUS change it)
//   node load/run.mjs crash      refunds with retries; the service is killed mid-test and restarted, then
//                                every refund it acknowledged must be counted exactly once
//
// The service runs with the limits of one Cloud Run instance (1 vCPU, 512 MiB; see compose.yaml).
// Results go to load/results/<run>/: report.md, summary.json, k6-report.html (charts), stats.csv.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = new URL('..', import.meta.url);
const SERVICE_URL = 'http://localhost:8080';
const TESTS = { capacity, spike, crash };

const test = TESTS[process.argv[2]];
if (!test) {
  console.error('usage: node load/run.mjs <capacity|spike|crash>');
  process.exit(2);
}

console.log('Starting the service and its database with docker compose...');
compose('up', '--detach', '--build', '--wait', 'db', 'api');
compose('--profile', 'load', 'build', 'k6');
await waitUntilUp(60_000);
await test();

// ---------------------------------------------------------------------------------- the tests

async function capacity() {
  const base = runId('capacity');
  const rates = (process.env.RATES ?? '250,500,1000,2000,4000,8000').split(',').map(Number);
  const seconds = Number(process.env.STEP_SECONDS ?? 20);
  const rows = [];
  const allSamples = [];

  for (const rate of rates) {
    const id = `${base}-${rate}`;
    console.log(`\n== ${rate} webhooks/s and ${Math.round(rate / 4)} reads/s for ${seconds} s`);
    const stopStats = sampleStats();
    const stopUptime = monitorUptime();
    await runK6('capacity', id, { RATE: rate, DURATION: `${seconds}s` });
    const samples = await stopStats();
    const uptime = await stopUptime();
    allSamples.push(...samples);

    const summary = readSummary(id);
    const webhooks = scenarioNumbers(summary, 'webhooks');
    const reads = scenarioNumbers(summary, 'reads');
    rows.push({
      rate,
      webhooks,
      reads,
      uptime,
      achievedPerSec: webhooks.ok / runSeconds(summary),
      api: usage(samples, 'api'),
      stored: storedCount(id),
    });

    const failedShare = webhooks.total ? webhooks.failed / webhooks.total : 1;
    if (failedShare > 0.1 || webhooks.dropped > rate * seconds * 0.1) {
      console.log('More than 10% failed or could not be sent: the service is past its limit.');
      break;
    }
    await sleep(5_000);
  }

  const lines = [
    `# Capacity: ${base}`,
    '',
    `Each step sends webhooks at a constant rate for ${seconds} s, plus one payment read for every four webhooks. The service has 1 vCPU and 512 MiB, like one Cloud Run instance.`,
    '',
    "Sent = requests k6 managed to start; Not sent = requests it could not start because every virtual user was busy (the senders, not the service, cap the number in flight). Achieved/s is 200s over k6's measured run time.",
    '',
    '| Webhooks/s asked | Sent | 200 | Failed | Not sent | Achieved 200/s | Median | p95 | p99 | Max | Reads p95 | API CPU busy / peak | API memory peak | Up (probe) | Rows stored |',
    '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows.map(
      (r) =>
        `| ${int(r.rate)} | ${int(r.webhooks.total)} | ${int(r.webhooks.ok)} | ${int(r.webhooks.failed)} | ${int(r.webhooks.dropped)} | ${int(r.achievedPerSec)} | ${ms(r.webhooks.latency.med)} | ${ms(r.webhooks.latency['p(95)'])} | ${ms(r.webhooks.latency['p(99)'])} | ${ms(r.webhooks.latency.max)} | ${ms(r.reads.latency['p(95)'])} | ${r.api.cpuBusyAvg.toFixed(0)}% / ${r.api.cpuMax.toFixed(0)}% | ${r.api.memMaxMiB.toFixed(0)} MiB | ${pct(r.uptime.availability)} | ${int(r.stored)} |`,
    ),
    '',
    'Failures by status, per step:',
    '',
    ...rows.map((r) => `- ${int(r.rate)}/s: ${statusLine(r.webhooks.statuses)}`),
    '',
    `Charts per step: load/results/${base}-<rate>/k6-report.html`,
  ];
  writeReport(base, lines, allSamples);
}

async function spike() {
  const id = runId('spike');
  const rate = Number(process.env.SPIKE_RATE ?? 100_000);
  const seconds = Number(process.env.SPIKE_SECONDS ?? 10);
  const maxVus = Number(process.env.MAX_VUS ?? 2000);
  const before = containerState('api');
  const startedAt = new Date().toISOString();

  console.log(`\n== ${int(rate * seconds)} webhooks in ${seconds} s (${int(rate)}/s)`);
  const stopStats = sampleStats();
  const stopUptime = monitorUptime();
  await runK6('spike', id, { SPIKE_RATE: rate, SPIKE_SECONDS: seconds, MAX_VUS: maxVus });
  const samples = await stopStats();
  const uptime = await stopUptime();
  const after = containerState('api');

  const summary = readSummary(id);
  const webhooks = scenarioNumbers(summary, 'spike');
  const probe = scenarioNumbers(summary, 'probe');
  const achievedPerSec = webhooks.total / runSeconds(summary);
  const senderLatency = globalLatency(summary, 'iteration_duration');
  const api = usage(samples, 'api');
  const db = usage(samples, 'db');
  const stored = storedCount(id);
  const lifecycles = await checkLifecycles(id);
  const errors = await errorLogs(after.id, startedAt);

  writeReport(
    id,
    [
      `# Spike: ${id}`,
      '',
      `${int(rate * seconds)} webhooks asked in ${seconds} s (${int(rate)} per second), each one a new event, from at most ${int(maxVus)} concurrent senders (a closed loop: no one laptop opens a million connections at once, so this measures the instance under ${int(maxVus)} concurrent requests, not a true ${int(rate)}/s arrival). A probe reads a payment 5 times a second before, during and after.`,
      '',
      '| | |',
      '| --- | --- |',
      `| Asked (requested iterations) | ${int(rate * seconds)} |`,
      `| Sent (k6 started them) | ${int(webhooks.total)} |`,
      `| Not sent (all ${int(maxVus)} senders busy or still connecting) | ${int(webhooks.dropped)} |`,
      `| Achieved throughput | ${int(achievedPerSec)} requests/s over k6's measured run |`,
      `| Answered 200 | ${int(webhooks.ok)} (${pct(webhooks.total ? webhooks.ok / webhooks.total : 0)} of those sent) |`,
      `| Answers by status | ${statusLine(webhooks.statuses)} |`,
      `| Server-side latency (http_req_duration, excludes TCP connect) | ${latencyLine(webhooks.latency)} |`,
      `| Sender-observed latency (iteration, includes connect) | ${latencyLine(senderLatency)} |`,
      `| Probe (GET a payment) during and after | ${pct(probe.total ? probe.ok / probe.total : 0)} answered 200; ${latencyLine(probe.latency)} |`,
      `| Outside uptime probe, every 200 ms, up = answer within 2 s | ${pct(uptime.availability)}; longest gap ${ms(uptime.longestMs)} |`,
      `| API container | CPU peak ${api.cpuMax.toFixed(0)}% of 1 vCPU (avg ${api.cpuBusyAvg.toFixed(0)}% while under load); memory peak ${api.memMaxMiB.toFixed(0)} MiB of 512 MiB |`,
      `| Database container | CPU peak ${db.cpuMax.toFixed(0)}%; memory peak ${db.memMaxMiB.toFixed(0)} MiB |`,
      `| Crashed? | ${crashVerdict(before, after)} |`,
      `| Events stored | ${int(stored)} (answered 200: ${int(webhooks.ok)}) |`,
      `| Payments checked after the test | ${lifecycles.correct} of ${lifecycles.checked} sampled payments with all four events report refunded, 15075 of 15075 |`,
      `| Errors logged by the service | ${int(errors.count)}${errors.examples.length ? `, e.g. ${errors.examples[0]}` : ''} |`,
      '',
      `Charts: load/results/${id}/k6-report.html`,
    ],
    samples,
  );
}

async function crash() {
  const id = runId('crash');
  const rate = Number(process.env.RATE ?? 200);
  const killAfterSeconds = Number(process.env.KILL_AFTER_SECONDS ?? 12);

  console.log(`\n== ${rate} refunds/s for 40 s; the service is killed ${killAfterSeconds} s in`);
  const stopStats = sampleStats();
  const stopUptime = monitorUptime();
  const k6 = runK6('crash', id, { RATE: rate, DURATION: '40s' });

  await sleep(killAfterSeconds * 1000);
  console.log('\n>>> Killing the service with SIGKILL, as a crash or an out-of-memory kill would.');
  const killedAt = Date.now();
  compose('kill', '--signal', 'SIGKILL', 'api');
  await sleep(1_000);
  let restartedBy = "Docker's restart policy";
  if (!containerState('api').running) {
    compose('start', 'api');
    restartedBy = 'the runner, as Cloud Run starts a new instance';
  }
  await waitUntilUp(60_000);
  const backAfterMs = Date.now() - killedAt;
  console.log(`>>> Serving again ${ms(backAfterMs)} after the kill (restarted by ${restartedBy}).`);

  await k6;
  const samples = await stopStats();
  const uptime = await stopUptime();

  const summary = readSummary(id);
  const count = (name) => summary.metrics[name]?.values.count ?? 0;
  const acknowledged = count('delivered_first_try') + count('delivered_after_retry');
  const stored = Number(
    sql(`SELECT count(*) FROM payment_events WHERE starts_with(id, 'evt_${id}_refund_')`),
  );
  const payment = await (await fetch(`${SERVICE_URL}/payments/pay_${id}_crash`)).json();
  const refunds = scenarioNumbers(summary, 'refunds');
  const attempted = acknowledged + count('undelivered');
  const intact =
    count('undelivered') === 0 && acknowledged === stored && payment.refunded_amount === stored;

  writeReport(
    id,
    [
      `# Crash: ${id}`,
      '',
      `Refunds of 1 halala each to one payment, ${rate} per second for 40 s, sent the way a provider sends them: retried with backoff after a timeout, a lost connection or a 5xx. ${killAfterSeconds} s in, the service was killed with SIGKILL.`,
      '',
      '| | |',
      '| --- | --- |',
      `| Back to serving | ${ms(backAfterMs)} after the kill, restarted by ${restartedBy} |`,
      `| Outside uptime probe, every 200 ms | ${pct(uptime.availability)}; longest gap ${ms(uptime.longestMs)} |`,
      `| Refund requests attempted (${int(count('dropped_iterations'))} more were never started by k6) | ${int(attempted)} |`,
      `| Refunds acknowledged at the first attempt | ${int(count('delivered_first_try'))} |`,
      `| Refunds acknowledged after retrying | ${int(count('delivered_after_retry'))} (retries: ${int(count('retries'))}) |`,
      `| Refunds given up on (of those attempted) | ${int(count('undelivered'))} |`,
      `| Answers by status, all attempts | ${statusLine(refunds.statuses)} |`,
      `| Latency, all attempts | ${latencyLine(refunds.latency)} |`,
      `| Refunds stored in PostgreSQL | ${int(stored)} |`,
      `| refunded_amount reported by GET | ${int(payment.refunded_amount)} halalas (status ${payment.status}) |`,
      `| Verdict | ${intact ? 'every acknowledged refund was stored and counted exactly once; none was lost or counted twice' : 'MISMATCH: see the numbers above'} |`,
      '',
      `Charts: load/results/${id}/k6-report.html`,
    ],
    samples,
  );
  if (!intact) {
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------------- helpers

function runId(name) {
  // Letters, digits and hyphens only: the id goes into event ids, URLs and SQL.
  return `${name}-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`;
}

function docker(args) {
  return execFileSync('docker', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function compose(...args) {
  return docker(['compose', ...args]);
}

function sql(query) {
  return compose(
    'exec',
    '-T',
    'db',
    'psql',
    '-U',
    'payments',
    '-d',
    'payments',
    '-At',
    '-c',
    query,
  ).trim();
}

function storedCount(id) {
  return Number(
    sql(
      `SELECT count(*) FROM payment_events WHERE starts_with(id, 'evt_${id}_') AND NOT starts_with(id, 'evt_${id}_seed_')`,
    ),
  );
}

function containerState(service) {
  const id = compose('ps', '--all', '--quiet', service).trim();
  const [info] = JSON.parse(docker(['inspect', id]));
  return {
    id,
    running: info.State.Running,
    oomKilled: info.State.OOMKilled,
    restarts: info.RestartCount,
    startedAt: info.State.StartedAt,
  };
}

function crashVerdict(before, after) {
  if (after.oomKilled) {
    return `yes: killed for running out of memory, restarted ${after.restarts - before.restarts} time(s)`;
  }
  if (after.restarts > before.restarts || after.startedAt !== before.startedAt) {
    return `yes: the process exited and was restarted ${after.restarts - before.restarts} time(s)`;
  }
  return after.running ? 'no: the same process ran from start to end' : 'yes: it is not running';
}

async function isUp() {
  try {
    const response = await fetch(`${SERVICE_URL}/payments/uptime-probe`, {
      signal: AbortSignal.timeout(2_000),
    });
    await response.arrayBuffer();
    return response.status === 404;
  } catch {
    return false;
  }
}

async function waitUntilUp(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isUp()) {
      return;
    }
    await sleep(250);
  }
  throw new Error('The service did not answer: check docker compose logs api');
}

function runK6(script, id, env) {
  mkdirSync(new URL(`load/results/${id}/`, ROOT), { recursive: true });
  const variables = {
    RUN_ID: id,
    RESULTS_DIR: `/results/${id}`,
    K6_WEB_DASHBOARD: 'true',
    K6_WEB_DASHBOARD_PERIOD: '1s',
    K6_WEB_DASHBOARD_EXPORT: `/results/${id}/k6-report.html`,
    ...env,
  };
  const args = [
    'compose',
    '--profile',
    'load',
    'run',
    '--rm',
    '--no-deps',
    ...Object.entries(variables).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
    'k6',
    'run',
    '--quiet',
    `/load/${script}.js`,
  ];
  const child = spawn('docker', args, { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] });
  return new Promise((resolve) => child.on('close', resolve));
}

function readSummary(id) {
  return JSON.parse(readFileSync(new URL(`load/results/${id}/summary.json`, ROOT), 'utf8'));
}

function scenarioNumbers(summary, scenario) {
  const statuses = {};
  for (const [name, metric] of Object.entries(summary.metrics)) {
    const match = /^http_reqs\{scenario:([^,]+),status:(\d+)\}$/.exec(name);
    if (match?.[1] === scenario && metric.values.count > 0) {
      statuses[match[2]] = metric.values.count;
    }
  }
  const total = Object.values(statuses).reduce((sum, count) => sum + count, 0);
  const ok = statuses['200'] ?? 0;
  return {
    total,
    ok,
    failed: total - ok,
    statuses,
    latency: summary.metrics[`http_req_duration{scenario:${scenario}}`]?.values ?? {},
    dropped: summary.metrics[`dropped_iterations{scenario:${scenario}}`]?.values.count ?? 0,
  };
}

/** k6's own measured run length, so an achieved rate divides by real time, not the nominal seconds. */
function runSeconds(summary) {
  return (summary.state?.testRunDurationMs ?? 0) / 1000 || 1;
}

/** A global (not per-scenario) k6 trend, e.g. iteration_duration, which includes TCP connect time. */
function globalLatency(summary, name) {
  return summary.metrics[name]?.values ?? {};
}

/** Samples CPU and memory of the service and the database about once a second. */
function sampleStats() {
  const containers = ['api', 'db'].map((service) => ({ service, id: containerState(service).id }));
  const samples = [];
  let stopped = false;
  const loop = (async () => {
    while (!stopped) {
      const output = await capture('docker', [
        'stats',
        '--no-stream',
        '--format',
        '{{json .}}',
        ...containers.map((c) => c.id),
      ]);
      const t = Date.now();
      for (const line of output.split('\n').filter((l) => l.trim())) {
        const stat = JSON.parse(line);
        samples.push({
          t,
          service: containers.find((c) => c.id.startsWith(stat.ID))?.service ?? stat.Name,
          cpu: Number.parseFloat(stat.CPUPerc) || 0,
          memMiB: toMiB(stat.MemUsage.split('/')[0]),
        });
      }
    }
  })();
  return async () => {
    stopped = true;
    await loop;
    return samples;
  };
}

/** Asks the service every 200 ms, from outside, whether it answers. */
function monitorUptime() {
  const checks = [];
  let stopped = false;
  const loop = (async () => {
    while (!stopped) {
      const t = Date.now();
      checks.push({ t, up: await isUp() });
      await sleep(200);
    }
  })();
  return async () => {
    stopped = true;
    await loop;
    let longestMs = 0;
    let downSince;
    for (const check of checks) {
      if (!check.up && downSince === undefined) {
        downSince = check.t;
      } else if (check.up && downSince !== undefined) {
        longestMs = Math.max(longestMs, check.t - downSince);
        downSince = undefined;
      }
    }
    if (downSince !== undefined) {
      longestMs = Math.max(longestMs, (checks.at(-1)?.t ?? downSince) - downSince);
    }
    const up = checks.filter((check) => check.up).length;
    return { availability: checks.length ? up / checks.length : 0, longestMs };
  };
}

function capture(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: ROOT });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.on('error', () => resolve(''));
    child.on('close', () => resolve(output));
  });
}

/** Counts the ERROR lines the service logged since a moment, without holding them all in memory. */
function errorLogs(containerId, since) {
  return new Promise((resolve) => {
    const child = spawn('docker', ['logs', '--since', since, containerId], { cwd: ROOT });
    const examples = [];
    let count = 0;
    let pending = '';
    const scan = (chunk) => {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (/\bERROR\b/.test(line)) {
          count += 1;
          if (examples.length < 3) {
            examples.push(line.replace(/\u001b\[[\d;]*m/g, '').slice(0, 300));
          }
        }
      }
    };
    child.stdout.on('data', scan);
    child.stderr.on('data', scan);
    child.on('error', () => resolve({ count, examples }));
    child.on('close', () => resolve({ count, examples }));
  });
}

/** Payments whose four events were all stored must report refunded, 15075 of 15075. */
async function checkLifecycles(id, limit = 25) {
  const paymentIds = sql(
    `SELECT payment_id FROM payment_events WHERE starts_with(id, 'evt_${id}_') AND NOT starts_with(payment_id, 'pay_${id}_seed_') GROUP BY payment_id HAVING count(*) = 4 ORDER BY payment_id LIMIT ${limit}`,
  )
    .split('\n')
    .filter(Boolean);
  let correct = 0;
  for (const paymentId of paymentIds) {
    const payment = await (await fetch(`${SERVICE_URL}/payments/${paymentId}`)).json();
    if (payment.status === 'refunded' && payment.refunded_amount === 15075) {
      correct += 1;
    }
  }
  return { checked: paymentIds.length, correct };
}

function usage(samples, service) {
  const own = samples.filter((sample) => sample.service === service);
  if (own.length === 0) {
    return { cpuAvg: 0, cpuBusyAvg: 0, cpuMax: 0, memMaxMiB: 0 };
  }
  // Samples taken while the service was actually working, so a whole-run average is not diluted
  // by the idle seconds before and after the load (the spike's probe runs 40 s past the burst).
  const busy = own.filter((sample) => sample.cpu > 50);
  const mean = (list) => list.reduce((sum, s) => sum + s.cpu, 0) / list.length;
  return {
    cpuAvg: mean(own),
    cpuBusyAvg: busy.length ? mean(busy) : mean(own),
    cpuMax: Math.max(...own.map((sample) => sample.cpu)),
    memMaxMiB: Math.max(...own.map((sample) => sample.memMiB)),
  };
}

function writeReport(id, lines, samples) {
  const dir = new URL(`load/results/${id}/`, ROOT);
  mkdirSync(dir, { recursive: true });
  const report = `${lines.join('\n')}\n`;
  writeFileSync(new URL('report.md', dir), report);
  writeFileSync(
    new URL('stats.csv', dir),
    `t,container,cpu_percent,memory_mib\n${samples.map((s) => `${new Date(s.t).toISOString()},${s.service},${s.cpu},${s.memMiB.toFixed(1)}`).join('\n')}\n`,
  );
  console.log(`\n${report}\nReport: load/results/${id}/report.md`);
}

function toMiB(text) {
  const match = /([\d.]+)\s*([KMGT]?i?B)/.exec(text);
  if (!match) {
    return 0;
  }
  const factor = {
    B: 1 / 1024 ** 2,
    kB: 1 / 1024,
    KiB: 1 / 1024,
    KB: 1 / 1024,
    MB: 1,
    MiB: 1,
    GB: 1024,
    GiB: 1024,
  }[match[2]];
  return Number(match[1]) * (factor ?? 1);
}

function int(value) {
  return Math.round(value).toLocaleString('en-US');
}

function pct(ratio) {
  return `${(ratio * 100).toFixed(2)}%`;
}

function ms(value) {
  if (value === undefined || Number.isNaN(value)) {
    return '-';
  }
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${value.toFixed(1)} ms`;
}

function latencyLine(latency) {
  return `median ${ms(latency.med)}, p90 ${ms(latency['p(90)'])}, p95 ${ms(latency['p(95)'])}, p99 ${ms(latency['p(99)'])}, max ${ms(latency.max)}`;
}

function statusLine(statuses) {
  const parts = Object.entries(statuses).map(
    ([status, count]) =>
      `${status === '0' ? 'no answer (timeout or refused)' : status}: ${int(count)}`,
  );
  return parts.length ? parts.join(', ') : 'none';
}
