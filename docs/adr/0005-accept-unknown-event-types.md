# 0005 Accept and store unknown `payment.*` event types

**Status:** Accepted

## Context

The brief says `type` is "today one of" four values: it will change. When a provider starts sending a new type, an endpoint that answers `400` makes the provider retry the event for days, raise alerts, and often disable the endpoint, which stops the delivery of every other event too.

## Decision

- A valid event has a `type` of the form `payment.<name>`. Known types drive the payment state. Unknown `payment.*` types are stored like any other event, acknowledged with `200`, and ignored by the derivation.
- Every event, known type or not, must carry the documented envelope: `id`, `created_at`, and `data` with `payment_id`, `amount` and `currency`. Providers send the payment object with every event of the payment family, so a new `payment.*` type carries them too.
- A `type` that is not of that form (`banana`, `order.created`, an empty string) is not a payment event and gets `400`.
- Properties the schema does not declare are accepted and stored in `payload`.

## Consequences

- A new `payment.*` type that keeps the envelope never breaks delivery.
- Nothing is lost: once the service learns what, say, `payment.disputed` means, the stored events are already there, and every affected payment's state is correct on the next read ([ADR 0001](0001-derive-state-from-event-log.md)).
- Until then, the state does not reflect the new event. That is the honest answer: the service does not yet know what the event means.
- A payment that has only unknown-type events is reported as unknown (`404`).
- A new type that drops `amount` or `currency` is refused with `400`, as any malformed event is. Accepting it would need nullable columns and a domain event without an amount, for a case the provider's envelope does not suggest.

## Alternatives considered

- **Reject every type not in the list with `400`.** The strictest reading of the brief, and the failure mode described above.
- **Accept any `type` string.** Turns obviously wrong input, such as a misrouted order event, into stored payment events.
- **Require only the envelope's identifiers for unknown types.** Fully tolerant, at the cost of nullable money columns for every event.
