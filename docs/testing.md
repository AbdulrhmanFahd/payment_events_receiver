# Testing

## Strategy

```mermaid
flowchart BT
    unit["Unit tests: Vitest, milliseconds<br/>state derivation, signature, event schema, service"]
    e2e["E2E tests: Vitest, Supertest, Testcontainers<br/>the whole app against a real PostgreSQL"]
    smoke["Smoke test: scripts/smoke.mjs<br/>the deployed service over HTTPS"]
    unit --> e2e --> smoke
```

- **Unit tests** cover the logic where bugs would hide: the state derivation, the signature check, the event schema and the service's handling of redeliveries. They run without a database.
- **E2E tests** start the real application, with the same setup as production, against a disposable PostgreSQL container. They send real HTTP requests and check the answers and what was stored. This is where duplicates, reordering and concurrency are proven, because those properties come from PostgreSQL.
- **The smoke test** runs after every deployment against the live URL.

No test mocks PostgreSQL. A mocked `INSERT ... ON CONFLICT DO NOTHING` would prove nothing about idempotency.

## What each suite proves

| File                                        | Proves                                                                                                                                                                                                                                                |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/payments/domain/payment-state.spec.ts` | Every rule and worked example in [Payment state](payment-state.md). Every arrival order gives the same state, including for sets that contain redeliveries, two events of the same type with different amounts, and refunds in two currencies.        |
| `src/payments/domain/payment-event.spec.ts` | Which types are known, and when two events with one id are the same event.                                                                                                                                                                            |
| `src/webhooks/signature.spec.ts`            | The brief's example body and secret give the brief's signature; tampered bodies, wrong secrets and malformed or upper-case headers are refused.                                                                                                       |
| `src/webhooks/payment-event.schema.spec.ts` | Which bodies are valid events: required fields, integer amounts, currencies, timestamps, unknown `payment.*` types, extra fields.                                                                                                                     |
| `src/payments/payments.service.spec.ts`     | The service against an in-memory store: redeliveries are reported, a reused id keeps the first event and logs an error, unknown payments give `null`.                                                                                                 |
| `src/config/env.spec.ts`                    | The process refuses to start with a missing or malformed variable.                                                                                                                                                                                    |
| `src/cloud-logging.logger.spec.ts`          | Production log lines are JSON with the `severity` Cloud Logging reads.                                                                                                                                                                                |
| `test/payments.e2e-spec.ts`                 | Through HTTP and PostgreSQL: `200`/`400`/`401`/`404`/`413`; the brief's exact request; `401` first whatever the body; any content type; redelivery; a reused id; out-of-order delivery; concurrent copies and concurrent refunds; the payload stored. |
| `scripts/smoke.mjs`                         | On the deployed service: unsigned request `401`, unknown payment `404`, and, given the secret, a signed lifecycle of a new payment ending in `refunded`.                                                                                              |

## Running the tests

Unit tests need only Node.js:

```bash
npm test
npm run test:cov      # with coverage
```

E2E tests need Docker running; Testcontainers starts and removes PostgreSQL by itself:

```bash
npm run test:e2e
```

The smoke test takes the base URL, and optionally the secret:

```bash
WEBHOOK_SECRET=whsec_wathba_task node scripts/smoke.mjs https://<service-url>
```

## Trying it by hand

`scripts/send-event.mjs` signs an event and sends it, the way the provider would:

```bash
node scripts/send-event.mjs http://localhost:8080 \
  '{"id":"evt_0001","type":"payment.created","created_at":"2026-12-22T10:15:30.000Z","data":{"payment_id":"pay_1042","amount":15075,"currency":"SAR"}}'
curl http://localhost:8080/payments/pay_1042
```

With `curl` and `openssl` only:

```bash
BODY='{"id":"evt_0001","type":"payment.created","created_at":"2026-12-22T10:15:30.000Z","data":{"payment_id":"pay_1042","amount":15075,"currency":"SAR"}}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac 'whsec_wathba_task' -r | cut -d' ' -f1)
curl -i -X POST http://localhost:8080/webhooks/payments \
  -H 'Content-Type: application/json' -H "X-Signature: $SIG" --data-binary "$BODY"
```

`SIG` is `0142d8b8810ca47918050fe4f98fcac7c5bf19ba7722431408350aa0f80f19c2`, as in the brief.

Copy the body from this page, not from the brief's PDF: the PDF renders some hyphens as non-breaking hyphens (U+2011), which change the bytes and so the signature.
