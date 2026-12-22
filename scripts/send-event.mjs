// Signs a payment event the way the provider does, and sends it.
//
//   node scripts/send-event.mjs <base-url> '<event as JSON>'
//
// The secret is WEBHOOK_SECRET if set, otherwise the task's test secret.
import { createHmac } from 'node:crypto';

const [baseUrl, body] = process.argv.slice(2);
if (!baseUrl || !body) {
  console.error("usage: node scripts/send-event.mjs <base-url> '<event as JSON>'");
  process.exit(2);
}

const secret = process.env.WEBHOOK_SECRET ?? 'whsec_wathba_task';
const response = await fetch(new URL('/webhooks/payments', baseUrl), {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Signature': createHmac('sha256', secret).update(body).digest('hex'),
  },
  body,
});

console.log(`${response.status} ${await response.text()}`);
process.exitCode = response.ok ? 0 : 1;
