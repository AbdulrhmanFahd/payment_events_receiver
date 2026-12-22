# Requirements

The service receives events from a payment provider and can always tell the current state of each payment. This page restates the brief, turns "behave as in real life" into concrete rules, and maps every requirement to the test that proves it.

## Functional requirements

| ID   | Requirement                                                                                                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-1 | `POST /webhooks/payments` receives one event per request, as JSON: `id`, `type`, `created_at`, and `data` with `payment_id`, `amount` (in halalas: 15075 is 150.75 SAR) and `currency`.                                                     |
| FR-2 | Every request carries `X-Signature`: the HMAC-SHA256 of the raw request body, as lowercase hex, keyed with the secret in `WEBHOOK_SECRET`. A signature that does not match is answered with `401`.                                          |
| FR-3 | A body that is not a valid event is answered with `400`. An accepted event is answered with `200`.                                                                                                                                          |
| FR-4 | Event types today: `payment.created`, `payment.paid`, `payment.failed`, `payment.refunded`. On `payment.refunded`, `amount` is the amount of that refund; a payment can be refunded in several parts.                                       |
| FR-5 | `GET /payments/{payment_id}` returns `{ payment_id, status, amount, refunded_amount, currency }`, or `404` for a payment the service has never heard of.                                                                                    |
| FR-6 | `status` is one of `created`, `paid`, `failed`, `partially_refunded`, `refunded`. A created payment becomes paid or failed. A paid payment can be refunded in one part or several, and is `refunded` once the refunds add up to the amount. |
| FR-7 | The state describes what really happened to the payment at the provider, with the provider and the network behaving as they do in real life.                                                                                                |

## Delivery requirements

| ID    | Requirement                                                                                                                                                                                                    |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-1 | NestJS with PostgreSQL.                                                                                                                                                                                        |
| NFR-2 | The two endpoints and nothing else: no user accounts, no admin screens, no front end.                                                                                                                          |
| NFR-3 | Tests that show the service does what it claims.                                                                                                                                                               |
| NFR-4 | Deployed on Google Cloud Run, reachable over HTTPS, with a hosted PostgreSQL and `WEBHOOK_SECRET=whsec_wathba_task`.                                                                                           |
| NFR-5 | The repository holds everything needed to deploy again: the Dockerfile and the configuration used. The README explains how to run the service and its tests on a laptop.                                       |
| NFR-6 | The region is chosen deliberately and the reason is written down. The service stays up for 7 days after submission.                                                                                            |
| NFR-7 | `NOTES.md`, one page: what was checked and how; one thing the AI agent got wrong and how it was caught; what was left out and why; how it is deployed, including the region and why; which AI tools were used. |

The API reference at `/docs` (Swagger UI) and `/docs-json` (OpenAPI) describes the two endpoints and adds no behaviour. It is kept at the owner's request; a strict reading of "nothing else" would drop it, which is a one-line change in `src/app.setup.ts`.

## What "as in real life" means

Payment providers deliver webhooks **at least once**, **in no guaranteed order**, and **concurrently**. Each of these facts shapes the design.

| Real-life behaviour                                                                                          | Design rule                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The provider retries when it gets no `2xx` in time, so an event the service already stored can arrive again. | The event `id` is the idempotency key. A known id is answered `200` and changes nothing, so a refund retried three times counts once.                                                                                               |
| Events arrive out of order: `payment.paid` before `payment.created`, a refund before the payment it refunds. | The state is derived from the **whole set** of a payment's events, never from "the last event received". Arrival order cannot change the result.                                                                                    |
| Two events of one payment, or two copies of one event, reach two instances at the same moment.               | The only write is one `INSERT` keyed on the event id. There is no read-modify-write, so no update can be lost.                                                                                                                      |
| The service itself fails sometimes (database restart, deploy).                                               | `200` is sent only after the event is committed. Any failure answers `5xx`, and the provider's retry delivers the event again.                                                                                                      |
| Providers add event types over time ("**today** one of ...").                                                | An unknown `payment.*` type is stored and acknowledged, and does not change the state until the service learns what it means.                                                                                                       |
| Providers add fields to their payloads.                                                                      | Unknown properties are accepted and kept in the stored payload.                                                                                                                                                                     |
| Anyone on the internet can call the endpoint.                                                                | The signature is checked on the raw bytes, in constant time, before anything is parsed, validated or stored.                                                                                                                        |
| A burst can arrive far above what one instance can commit.                                                   | A bounded admission queue holds a limited number of requests and refuses the rest with `503` and `Retry-After`, so memory stays bounded and the process never runs out of memory ([ADR 0007](adr/0007-bounded-admission-queue.md)). |

## Interpretations

The brief leaves these points open. Each choice is deliberate and tested.

1. **A refund proves the payment was paid.** A refund that arrives before `payment.paid` still makes the payment `partially_refunded` (or `refunded`). A refund of zero carries no information and changes nothing.
2. **Paid wins over failed.** The lifecycle does not allow a payment to be both. If the provider sends both, the service reports `paid`, because a paid event is evidence that money moved, and keeps both events for investigation.
3. **The amount is what was captured.** It is taken from `payment.paid`, otherwise `payment.created`, otherwise `payment.failed`. Refunds are measured against what was paid, so a partial capture (created for 15075, paid 10000) is `refunded` once 10000 has gone back. If only refunds are known so far, `amount` is `null` until one of those events arrives.
4. **Refunds count in the payment's currency.** A refund in another currency cannot be added to the payment's amount, so it is stored but not counted, and each read of the payment logs a warning naming it. Providers refund in the currency they charged; the case is an anomaly, kept for investigation.
5. **Refunds above the amount are reported as the provider sent them.** They should not happen. If they do, the payment is `refunded` and `refunded_amount` shows the sum the provider reported, rather than hiding it.
6. **Event ids are unique at the provider.** The same id is the same event; two refunds with different ids are two refunds. If an id arrives again with different content, the first event stands, the delivery is acknowledged (retrying cannot help, the id is taken), and an error is logged for investigation.
7. **What a valid event is.** A JSON object with: `id`, 1 to 255 characters; `type` matching `payment.<name>`; `created_at`, an RFC 3339 timestamp with a time zone, between the years 1970 and 9999; `data.payment_id`, 1 to 255 characters; `data.amount`, a non-negative integer no larger than 2^53 − 1; `data.currency`, three upper-case letters (ISO 4217). Other properties are accepted and stored. No text anywhere in the body may contain a NUL character or an unpaired surrogate: PostgreSQL cannot store them, so such an event would fail with a `500` on every retry instead of being refused once.
8. **Which check comes first.** The signature, always: the body is kept as raw bytes and parsed only once the signature matches, so any request without a valid signature is answered `401`, whatever its body or `Content-Type` ([ADR 0002](adr/0002-verify-signature-on-raw-body.md)).

## Acceptance criteria

| ID    | Criterion                                                                                                | Proven by                                                     |
| ----- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| AC-1  | The brief's example body and secret produce the brief's signature, and the service accepts that request. | `src/webhooks/signature.spec.ts`, `test/payments.e2e-spec.ts` |
| AC-2  | A missing, malformed or wrong signature is answered `401` whatever the body, and nothing is stored.      | `src/webhooks/signature.spec.ts`, `test/payments.e2e-spec.ts` |
| AC-3  | A signed body that is not JSON, and each kind of invalid event, is answered `400`.                       | `src/webhooks/payment-event.schema.spec.ts`, e2e              |
| AC-4  | A redelivered event is answered `200` and counted once; a reused id with other content keeps the first.  | `src/payments/payments.service.spec.ts`, e2e                  |
| AC-5  | Any arrival order of the same events produces the same state.                                            | `src/payments/domain/payment-state.spec.ts`, e2e              |
| AC-6  | Concurrent copies of one event are stored once; concurrent distinct refunds are all counted.             | e2e                                                           |
| AC-7  | Partial refunds give `partially_refunded`; refunds reaching the amount give `refunded`.                  | unit, e2e                                                     |
| AC-8  | An unknown payment is answered `404`.                                                                    | e2e                                                           |
| AC-9  | An unknown `payment.*` type is acknowledged and leaves the state unchanged.                              | unit, e2e                                                     |
| AC-10 | The deployed service answers over HTTPS on Cloud Run.                                                    | `scripts/smoke.mjs`, run after every deploy                   |
