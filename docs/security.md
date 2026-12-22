# Security

The service has one authenticated write path and one public read path. This page lists the controls, how each was checked, and the risks accepted by the brief.

## The threat

`POST /webhooks/payments` is reachable by anyone on the internet. The only thing that separates a real provider event from a forged one is the HMAC signature over the raw body. Everything on the write path is built around protecting and checking that signature before any work is done. `GET /payments/{payment_id}` is unauthenticated by the brief's design ("no user accounts"), so the read path is built to leak nothing and to cost little.

## Controls

| Control                                | How it works                                                                                                                                                                                                     | Where                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Signature verified on the exact bytes  | The body is kept raw (`express.raw`, no decompression) and the HMAC is taken over those bytes, before parsing ([ADR 0002](adr/0002-verify-signature-on-raw-body.md))                                             | `src/webhooks/webhook-signature.guard.ts`, `signature.ts` |
| Constant-time comparison               | `crypto.timingSafeEqual`, after a length and format check; never `===`                                                                                                                                           | `signature.ts`                                            |
| Signature checked before anything else | A guard runs before parsing, validation and storage, so any request without a valid signature is `401` whatever its body or content type                                                                         | `webhook-signature.guard.ts`                              |
| Strict input validation                | A Zod schema accepts only well-formed events and rejects text PostgreSQL cannot store (NUL, unpaired surrogates, out-of-range dates), so a poison event is refused once with `400`, not retried forever on `500` | `payment-event.schema.ts`, `parse-json.pipe.ts`           |
| Parameterized SQL                      | Every query is built with Drizzle's query builder (`eq`, `.values`); no string carries a value into SQL                                                                                                          | `drizzle-payment-event.store.ts`                          |
| Request size limit                     | Bodies over 100 kB are refused with `413` before they are read                                                                                                                                                   | `webhooks.module.ts`                                      |
| Overload protection                    | A bounded admission queue answers `503` with `Retry-After` under load, with memory bounded ([ADR 0007](adr/0007-bounded-admission-queue.md))                                                                     | `src/admission/`                                          |
| Secrets never in code or logs          | The webhook secret and database URL come from Secret Manager; the signature failure log carries no body, and error responses carry no internals                                                                  | `webhook-signature.guard.ts`, `infra/secrets.tf`          |
| Security headers                       | `app.useSecurityHeaders()` sets helmet's defaults and removes `X-Powered-By`                                                                                                                                     | `src/app.setup.ts`                                        |
| Least-privilege runtime                | The Cloud Run service account may use Cloud SQL and read its two secrets, nothing more; the database has no authorized networks and accepts only encrypted connections                                           | `infra/service.tf`, `infra/database.tf`                   |
| No long-lived cloud keys               | CI authenticates with Workload Identity Federation, scoped to this repository's `main` by its numeric id                                                                                                         | `infra/github.tf`                                         |

## What was checked, and how

The negative paths are part of the automated suite, so they are checked on every run, not once by hand. `test/payments.e2e-spec.ts`, against a real PostgreSQL, asserts:

- a missing, wrong, mismatched, malformed or upper-case signature is `401`, and nothing is stored;
- the signature is checked first: an unsigned request with an invalid body, a non-JSON body or an empty body is `401`, not `400`;
- a correctly signed body is accepted whatever its `Content-Type`;
- a signed body that is not JSON, or not a valid event, is `400`; an oversized body is `413`;
- an event with text PostgreSQL cannot store is `400`, not a `500` on every retry;
- when the store fails, the answer is `500` (so the provider retries) and the response body names no internals;
- under load, the service answers `503` at once instead of growing without bound.

`src/webhooks/signature.spec.ts` checks the HMAC itself, including the brief's exact example, tampered bodies, wrong secrets, and every malformed header shape.

On the running service, the documented controls were confirmed directly: no signature, wrong secret and a signature for a different body each gave `401`; a signed non-JSON body gave `400`; an oversized body gave `413`; a `GET` with a SQL-like id (`' OR 1=1--`) gave `404` with no stack trace and no database error; the `401`, `404` and `413` bodies carried no secret, path or version; and the responses carried the security headers with no `X-Powered-By` and no server version.

A broader adversarial pass (injection, protocol and smuggling tricks, slow-connection and flood tests, timing analysis) was scoped as a multi-agent exercise but was stopped by the model's automated cyber-safety guardrails, which cannot tell authorized testing of one's own service from an attack. The controls above are instead verified from the defender's side, through the test suite and the direct checks, which is what the two endpoints' narrow surface calls for. A full external penetration test is listed as out of scope in [NOTES.md](../NOTES.md).

## Accepted risks

- **The read endpoint is public.** The brief forbids user accounts, so anyone who knows a `payment_id` can read that payment's state. Payment ids are opaque, and the response holds no cardholder data, only a status and amounts. Putting the read path behind IAM or an API key is the first change if the data is later judged sensitive.
- **The `404` message repeats the id it was given.** The id is returned inside a JSON string, so there is no injection; it is reflected only to the caller that sent it. Noted, not fixed.
- **The test secret is in the repository.** `whsec_wathba_task` is the brief's throwaway secret for this exercise. A real secret only ever lives in Secret Manager and `TF_VAR_webhook_secret`.
