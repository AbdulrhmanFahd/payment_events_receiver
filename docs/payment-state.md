# Payment state

## The lifecycle at the provider

This is what happens to a payment at the provider, as the brief describes it:

```mermaid
stateDiagram-v2
    [*] --> created: payment.created
    created --> paid: payment.paid
    created --> failed: payment.failed
    paid --> partially_refunded: payment.refunded, refunds below the amount
    paid --> refunded: payment.refunded, refunds reach the amount
    partially_refunded --> partially_refunded: payment.refunded, still below
    partially_refunded --> refunded: payment.refunded, refunds reach the amount
    failed --> [*]
    refunded --> [*]
```

## Why the service does not run this machine on arrival

A state machine that applies each event as it arrives is correct only if events arrive once, in order. Webhooks do neither. A machine fed `payment.paid` before `payment.created` must either refuse the event, so the provider retries it until it eventually succeeds or gives up, or apply it and then move the payment back to `created` when the late event lands. Both answers are wrong.

The service therefore keeps every event and **derives** the state from all of them on each read. The rules below look only at which events exist and at their amounts, never at the order they arrived in. The same set of events always gives the same state.

## Derivation rules

`derivePaymentState(events)` in `src/payments/domain/payment-state.ts`:

1. Keep the events of known types (`payment.created`, `payment.paid`, `payment.failed`, `payment.refunded`). If none is left, the payment is unknown, and the answer is `404`.
2. Sort them by `created_at`, then by event id, and keep one event per id (the database already does). Every choice below is then deterministic.
3. **Amount and currency** come from the first `payment.paid`, the amount that was captured; if there is none, from the first `payment.created`; then from the first `payment.failed`. If only refunds are known, `amount` is `null` and the currency is the first refund's.
4. **Refunded amount** is the sum of the refunds in the payment's currency. A refund in another currency cannot be added to the amount; it is stored but not counted, and reading the payment logs a warning naming it.
5. **Status**, the first rule that matches:

| #   | Condition                                                   | Status               |
| --- | ----------------------------------------------------------- | -------------------- |
| 1   | refunded amount > 0, amount known, refunded amount ≥ amount | `refunded`           |
| 2   | refunded amount > 0                                         | `partially_refunded` |
| 3   | a `payment.paid` event                                      | `paid`               |
| 4   | a `payment.failed` event                                    | `failed`             |
| 5   | otherwise: only `payment.created`                           | `created`            |

Rules 1 and 2 come first because a refund proves the payment was paid, even if the paid event has not arrived yet, or if the provider also reported a failure. A refund of zero proves nothing and changes nothing. Rule 3 comes before rule 4: if the provider reports both paid and failed, which its lifecycle does not allow, the service reports `paid`, since that is the outcome in which money moved.

```mermaid
flowchart TD
    A["Events of one payment"] --> B["Keep known types, sort by created_at, then id,<br/>keep one event per id"]
    B --> C{"Any left?"}
    C -- "no" --> N["null: 404"]
    C -- "yes" --> D["amount, currency from first paid,<br/>else created, else failed;<br/>else amount null, currency of first refund"]
    D --> E["refunded = sum of refunds<br/>in the payment's currency"]
    E --> F{"refunded > 0?"}
    F -- "yes" --> G{"amount known and<br/>refunded >= amount?"}
    G -- "yes" --> S1["refunded"]
    G -- "no" --> S2["partially_refunded"]
    F -- "no" --> H{"paid event?"}
    H -- "yes" --> S3["paid"]
    H -- "no" --> I{"failed event?"}
    I -- "yes" --> S4["failed"]
    I -- "no" --> S5["created"]
```

## Worked examples

For a payment of 15075 halalas (150.75 SAR) unless stated. "Arrival" is the order the events reach the service. Each row is a test case in `src/payments/domain/payment-state.spec.ts`.

| Events, in arrival order                          | Status               | `amount` | `refunded_amount` |
| ------------------------------------------------- | -------------------- | -------- | ----------------- |
| created                                           | `created`            | 15075    | 0                 |
| created, paid                                     | `paid`               | 15075    | 0                 |
| paid, created                                     | `paid`               | 15075    | 0                 |
| created, failed                                   | `failed`             | 15075    | 0                 |
| created, paid, refund 5000                        | `partially_refunded` | 15075    | 5000              |
| refund 5000, paid, created                        | `partially_refunded` | 15075    | 5000              |
| refund 5000 (nothing else yet)                    | `partially_refunded` | `null`   | 5000              |
| created, paid, refund 5000, refund 10075          | `refunded`           | 15075    | 15075             |
| created, paid, refund 5000, the same refund again | `partially_refunded` | 15075    | 5000              |
| created, paid, refund 15075                       | `refunded`           | 15075    | 15075             |
| created, paid, refund 20000                       | `refunded`           | 15075    | 20000             |
| created 15075, paid 10000, refund 10000           | `refunded`           | 10000    | 10000             |
| created, failed, refund 5000                      | `partially_refunded` | 15075    | 5000              |
| created, paid, refund 5000 in USD                 | `paid`               | 15075    | 0                 |
| created, paid, `payment.disputed` (unknown type)  | `paid`               | 15075    | 0                 |
| only `payment.disputed`                           | unknown: `404`       |          |                   |
