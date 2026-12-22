// Checks a running service from the outside.
//
//   [WEBHOOK_SECRET=...] node scripts/smoke.mjs <base-url>
//
// Always: an unsigned webhook is refused and an unknown payment is not found.
// With WEBHOOK_SECRET: a new payment goes through created, paid and a refund in two parts.
import { createHmac, randomUUID } from 'node:crypto';

const baseUrl = process.argv[2];
if (!baseUrl) {
  console.error('usage: node scripts/smoke.mjs <base-url>');
  process.exit(2);
}

let failures = 0;
function check(name, actual, expected) {
  const passed = JSON.stringify(actual) === JSON.stringify(expected);
  if (!passed) {
    failures += 1;
  }
  console.log(
    passed
      ? `ok    ${name}`
      : `FAIL  ${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
}

function deliver(body, signature) {
  return fetch(new URL('/webhooks/payments', baseUrl), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(signature ? { 'X-Signature': signature } : {}),
    },
    body,
  });
}

check('an unsigned webhook is refused', (await deliver('{}')).status, 401);
check(
  'an unknown payment is not found',
  (await fetch(new URL(`/payments/pay_smoke_${randomUUID()}`, baseUrl))).status,
  404,
);

const secret = process.env.WEBHOOK_SECRET;
if (secret) {
  const paymentId = `pay_smoke_${Date.now()}`;
  const steps = [
    ['payment.created', 15075],
    ['payment.paid', 15075],
    ['payment.refunded', 5000],
    ['payment.refunded', 10075],
  ];
  for (const [index, [type, amount]] of steps.entries()) {
    const body = JSON.stringify({
      id: `evt_smoke_${randomUUID()}`,
      type,
      created_at: new Date(Date.now() + index * 1000).toISOString(),
      data: { payment_id: paymentId, amount, currency: 'SAR' },
    });
    const signature = createHmac('sha256', secret).update(body).digest('hex');
    check(`${type} ${amount} is accepted`, (await deliver(body, signature)).status, 200);
  }
  const payment = await fetch(new URL(`/payments/${paymentId}`, baseUrl));
  check('the payment is reported refunded', await payment.json(), {
    payment_id: paymentId,
    status: 'refunded',
    amount: 15075,
    refunded_amount: 15075,
    currency: 'SAR',
  });
} else {
  console.log('skip  the signed lifecycle: WEBHOOK_SECRET is not set');
}

process.exitCode = failures === 0 ? 0 : 1;
