# Sequence diagrams

## SD-1 An event is accepted

```mermaid
sequenceDiagram
    autonumber
    participant P as Payment provider
    participant R as Raw body parser
    participant G as WebhookSignatureGuard
    participant V as ParseJsonPipe, then Zod pipe
    participant C as WebhooksController
    participant S as PaymentsService
    participant DB as PostgreSQL

    P->>R: POST /webhooks/payments, body, X-Signature
    R->>R: keep the exact bytes as req.body
    R->>G: request
    G->>G: HMAC-SHA256(bytes, WEBHOOK_SECRET),<br/>constant-time compare with X-Signature
    G->>V: signature valid
    V->>V: parse the bytes as JSON,<br/>validate against paymentEventSchema
    V->>C: typed event
    C->>S: recordEvent(event, payload)
    S->>DB: INSERT INTO payment_events ...<br/>ON CONFLICT (id) DO NOTHING RETURNING id
    DB-->>S: one row: the event is new
    S-->>C: duplicate = false
    C-->>P: 200 {"received": true, "duplicate": false}
```

## SD-2 A request is refused

```mermaid
sequenceDiagram
    autonumber
    participant P as Caller
    participant R as Raw body parser
    participant G as WebhookSignatureGuard
    participant V as ParseJsonPipe, then Zod pipe
    participant S as PaymentsService
    participant DB as PostgreSQL

    P->>R: POST /webhooks/payments
    alt body over 100 kB
        R-->>P: 413 Payload Too Large
    else X-Signature missing, malformed or wrong, whatever the body
        R->>G: request
        G-->>P: 401 Unauthorized, nothing parsed or stored
    else signature valid, body not JSON
        R->>G: request
        G->>V: signature valid
        V-->>P: 400 Bad Request
    else signature valid, event invalid
        R->>G: request
        G->>V: signature valid
        V-->>P: 400 Bad Request, one message per invalid field
    else event valid, database unavailable
        R->>G: request
        G->>V: signature valid
        V->>S: recordEvent
        S->>DB: INSERT
        DB--xS: connection error
        S-->>P: 500, the provider will retry
    end
```

## SD-3 A retry after a lost acknowledgement

The provider never saw the first `200` (a timeout, a dropped connection), so it sends the same event again. The refund is counted once.

```mermaid
sequenceDiagram
    autonumber
    participant P as Payment provider
    participant API as Receiver
    participant DB as PostgreSQL

    P->>API: evt_0007 payment.refunded 5000
    API->>DB: INSERT evt_0007
    DB-->>API: inserted
    API--xP: 200 lost on the way back
    Note over P: no 2xx before the timeout, schedule a retry
    P->>API: evt_0007 payment.refunded 5000 (same id)
    API->>DB: INSERT evt_0007
    DB-->>API: conflict on id, no row inserted
    API-->>P: 200 {"duplicate": true}
    Note over DB: evt_0007 stored once, refunded_amount counts 5000 once
```

## SD-4 Events arrive out of order

The provider created, paid and partly refunded `pay_1042` in that order, but the events arrive the other way round. Each read is correct for the events known at that moment, and the final state is the true one.

```mermaid
sequenceDiagram
    autonumber
    participant P as Payment provider
    participant API as Receiver
    participant U as Consumer

    P->>API: payment.refunded 5000 (happened third)
    API-->>P: 200
    U->>API: GET /payments/pay_1042
    API-->>U: partially_refunded, amount null, refunded_amount 5000
    P->>API: payment.paid 15075 (happened second)
    API-->>P: 200
    U->>API: GET /payments/pay_1042
    API-->>U: partially_refunded, amount 15075, refunded_amount 5000
    P->>API: payment.created 15075 (happened first)
    API-->>P: 200
    U->>API: GET /payments/pay_1042
    API-->>U: partially_refunded, amount 15075, refunded_amount 5000
    Note over API: a "last event wins" service would now<br/>wrongly answer "created"
```

## SD-5 A payment is read

```mermaid
sequenceDiagram
    autonumber
    participant U as Consumer
    participant C as PaymentsController
    participant S as PaymentsService
    participant D as derivePaymentState()
    participant DB as PostgreSQL

    U->>C: GET /payments/pay_1042
    C->>S: getPayment("pay_1042")
    S->>DB: SELECT events WHERE payment_id = $1<br/>ORDER BY occurred_at, id
    DB-->>S: events
    S->>D: derivePaymentState(events)
    alt at least one known event
        D-->>S: PaymentState
        S-->>C: PaymentState
        C-->>U: 200 {payment_id, status, amount, refunded_amount, currency}
    else no known event
        D-->>S: null
        S-->>C: null
        C-->>U: 404 Not Found
    end
```

## SD-6 Concurrent deliveries on two instances

Cloud Run can route two copies of one event to two instances at the same moment. PostgreSQL's primary key decides which insert wins; neither request needs a lock or a transaction of its own.

```mermaid
sequenceDiagram
    autonumber
    participant P as Payment provider
    participant A as Instance A
    participant B as Instance B
    participant DB as PostgreSQL

    par first copy
        P->>A: evt_0009 payment.refunded 2000
        A->>DB: INSERT evt_0009 ON CONFLICT DO NOTHING
    and second copy
        P->>B: evt_0009 payment.refunded 2000
        B->>DB: INSERT evt_0009 ON CONFLICT DO NOTHING
    end
    Note over DB: the primary key index lets one insert through<br/>and makes the other wait, then skip
    DB-->>A: one row inserted
    DB-->>B: no row inserted
    A-->>P: 200 {"duplicate": false}
    B-->>P: 200 {"duplicate": true}
```

## SD-7 A release

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Engineer
    participant GH as GitHub Actions
    participant GCP as Google STS and IAM
    participant AR as Artifact Registry
    participant CR as Cloud Run
    participant DB as Cloud SQL

    Dev->>GH: merge pull request into main
    GH->>GH: lint, build, unit tests, e2e tests
    GH->>GCP: exchange GitHub OIDC token (Workload Identity Federation)
    GCP-->>GH: short-lived token for the deployer service account
    GH->>AR: docker push image:short-sha
    GH->>CR: gcloud run deploy --image image:short-sha --no-traffic --tag candidate
    CR->>CR: start new revision, still with no traffic
    CR->>DB: apply pending migrations under an advisory lock
    CR->>CR: startup probe passes
    GH->>CR: smoke test the candidate URL: 401 unsigned, 404 unknown,<br/>signed lifecycle of a new payment if WEBHOOK_SECRET is set
    alt smoke test passes
        GH->>CR: update-traffic --to-latest: the new revision serves
    else smoke test fails
        Note over GH,CR: the job fails, and the previous revision keeps all traffic
    end
```
