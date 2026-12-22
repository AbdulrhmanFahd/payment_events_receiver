# 0002 Verify the signature on the raw body, before anything else

**Status:** Accepted

## Context

`X-Signature` is the HMAC-SHA256 of the raw request body. Verifying it against a body that was parsed and serialised again is wrong: key order, whitespace and number formatting can change, so valid requests fail, and a tampered body can be made to verify. The check must run in constant time, and before the event is parsed, validated or stored, so that an unauthenticated caller gets the same answer, `401`, whatever it sends.

## Decision

- The application is created with `bodyParser: false`. Each module installs the body parser its own routes need, as NestJS middleware.
- `WebhooksModule` applies `express.raw()` to its route only, for every content type, with a 100 kB limit, and without decompressing (`inflate: false`). `req.body` is then exactly the bytes received. Only an oversized body is refused before the signature check, with `413`.
- `WebhookSignatureGuard` computes the HMAC of those bytes with `WEBHOOK_SECRET`, checks that `X-Signature` is exactly 64 lowercase hexadecimal characters, as the brief specifies, and compares the two with `crypto.timingSafeEqual`. Any mismatch is `401` with a generic message.
- Only then does a pipe parse the bytes as JSON (`400` if they are not JSON), and the event schema validate the result (`400` with one message per invalid field). Guards run before pipes in NestJS, so this order is guaranteed by the framework.
- The HMAC code lives in `signature.ts`, independent of NestJS, so the tests sign requests with the same function the guard checks them with. The scripts and the load tests repeat its three lines.

## Consequences

- Every request without a valid signature gets `401`: a missing header, a wrong one, a non-JSON body, an empty body, any content type. Only a caller holding the secret learns why an event is invalid.
- A correctly signed body is accepted whatever `Content-Type` the provider sends.
- The signature carries no timestamp, so a captured request stays valid forever. Replaying it is harmless: the event id is already stored, so the replay is acknowledged and changes nothing ([ADR 0001](0001-derive-state-from-event-log.md)). Event-id deduplication is the only replay defence, and it is sufficient here.
- `WEBHOOK_SECRET` with leading or trailing whitespace is refused at startup. A trailing newline from `echo secret | gcloud secrets create` would otherwise make every signature fail.
- A future route that accepts a JSON body applies a JSON parser in its own module. That keeps each module's request handling in the module.

## Alternatives considered

- **`rawBody: true` with Nest's global JSON parser**, the mechanism NestJS documents for webhooks. The parser runs before any guard, so an unsigned body that is not JSON gets `400` while unsigned JSON gets `401`. It also only keeps the raw bytes for JSON content types, so a correctly signed body sent as `text/plain` would be refused with `401`.
- **`@nestjs/webhooks` with `@VerifyWebhook()`.** NestJS's own package for receiving webhooks. Its built-in schemes (Standard Webhooks, Stripe, GitHub) do not match this provider's `X-Signature`, so it would need a custom scheme anyway, and its deduplication requires `@nestjs/outbox` and its inbox tables. The `payment_events` primary key already deduplicates, so the package would add two dependencies and two tables for nothing.
