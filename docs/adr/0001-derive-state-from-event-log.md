# 0001 Derive payment state from an append-only event log

**Status:** Accepted

## Context

The service must always report what really happened to a payment at the provider. Webhooks reach it at least once, in no guaranteed order, and possibly at the same moment on several instances. A design that updates a stored state as each event arrives has to solve three problems at once: ignore redeliveries, merge events that arrive in the wrong order, and serialise concurrent updates of the same payment.

## Decision

Store every event in `payment_events`, keyed on the provider's event id, with `INSERT ... ON CONFLICT (id) DO NOTHING`. Store no payment state. On `GET /payments/{payment_id}`, read the payment's events and compute its state with a pure function, `derivePaymentState()`, whose result depends only on the set of events, not on their arrival order.

## Consequences

- **Duplicates** cannot be counted twice: the primary key allows one row per event id.
- **Reordering** cannot produce a wrong state: the derivation sees all events and ignores arrival order.
- **Concurrency** needs no lock and no transaction: the only write is a single atomic insert.
- **Recovery and change**: the full payload is kept, so if the rules change, or the service learns a new event type, every payment's state is recomputed correctly from history without a data migration.
- **Cost**: each read loads the payment's events, typically under ten rows through one index range scan.
- **Limit**: listing or filtering payments by status would need a projection table. It is not needed for the two endpoints.

## Alternatives considered

- **Mutable `payments` row updated per event, with a state machine.** Needs a per-payment lock (`SELECT ... FOR UPDATE` or an advisory lock), a rule for every out-of-order combination, and a separate deduplication table. More code paths, each a place for a bug.
- **Both: event log plus a projection updated in the same transaction.** The right next step if reads need filtering or grow expensive. Not justified for one lookup by id.
