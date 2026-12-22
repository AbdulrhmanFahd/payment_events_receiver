# Architecture

A small NestJS service with one table. Its shape follows one idea: **store every event exactly once, and compute a payment's state from its events when asked**. That makes the hard parts of webhook handling (duplicates, reordering, concurrency) properties of the design instead of code paths. See [ADR 0001](adr/0001-derive-state-from-event-log.md).

## System context

```mermaid
flowchart LR
    provider["Payment provider<br/>sends signed webhooks"]
    consumer["Internal consumer<br/>support tool, order service"]
    subgraph gcp["Google Cloud, me-central2"]
        api["Payment events receiver<br/>NestJS on Cloud Run"]
        db[("Cloud SQL<br/>PostgreSQL 17")]
    end
    provider -- "POST /webhooks/payments<br/>X-Signature" --> api
    consumer -- "GET /payments/{payment_id}" --> api
    api -- "insert event, read events" --> db
```

## Components and layers

```mermaid
flowchart TB
    subgraph surface["HTTP surface"]
        WC["WebhooksController"]
        G["WebhookSignatureGuard"]
        SCH["paymentEventSchema (Zod)"]
        PC["PaymentsController"]
    end
    subgraph application["Application"]
        PS["PaymentsService"]
    end
    subgraph domain["Domain: plain TypeScript"]
        RED["derivePaymentState()"]
    end
    subgraph infrastructure["Infrastructure"]
        PORT[["PaymentEventStore (port)"]]
        STORE["DrizzlePaymentEventStore"]
        DB[("PostgreSQL")]
    end
    WC --> G
    WC --> SCH
    WC --> PS
    PC --> PS
    PS --> RED
    PS --> PORT
    STORE -. implements .-> PORT
    STORE --> DB
```

Dependencies point inwards:

- **Domain** (`src/payments/domain`) has no imports from NestJS, Drizzle or HTTP. `derivePaymentState()` is a pure function, unit-tested on its own.
- **Application** (`PaymentsService`) depends on the `PaymentEventStore` port, an abstract class, not on Drizzle.
- **Infrastructure** (`DrizzlePaymentEventStore`) is the only code that knows SQL.
- **HTTP surface** translates HTTP to application calls and back: signature, validation, status codes, response shape.

A second surface, such as a Pub/Sub subscription or a command-line replay tool, would reuse `PaymentsService` and the domain unchanged. Another database would mean one new class implementing the port.

## NestJS modules

```mermaid
flowchart LR
    AppModule --> ConfigModule["ConfigModule<br/>validated environment"]
    AppModule --> DatabaseModule
    AppModule --> PaymentsModule
    AppModule --> WebhooksModule
    DatabaseModule --> DrizzleModule["DrizzleModule<br/>@nestjs/drizzle"]
    WebhooksModule -- "imports" --> PaymentsModule
```

| Module           | Owns                                                                                                                             | Exports                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `ConfigModule`   | Reading and validating `DATABASE_URL`, `WEBHOOK_SECRET`, `PORT` at startup                                                       | `ConfigService` (global) |
| `DatabaseModule` | The connection pool, the Drizzle instance, and applying migrations at startup                                                    | the Drizzle instance     |
| `PaymentsModule` | The domain, `PaymentsService`, the store, and `GET /payments/{payment_id}`                                                       | `PaymentsService`        |
| `WebhooksModule` | `POST /webhooks/payments`: its raw body parser, the signature guard, JSON parsing, the event schema, mapping to the domain event | nothing                  |

## Class diagram

```mermaid
classDiagram
    direction LR
    class WebhooksController {
        +receive(payload) WebhookAck
    }
    class WebhookSignatureGuard {
        -secret: string
        +canActivate(context) boolean
    }
    class PaymentsController {
        +findOne(paymentId) PaymentResponse
    }
    class PaymentsService {
        +recordEvent(event, payload) RecordResult
        +getPayment(paymentId) PaymentState or null
    }
    class PaymentEventStore {
        <<abstract>>
        +append(event, payload) AppendResult
        +findByPaymentId(paymentId) PaymentEvent[]
    }
    class DrizzlePaymentEventStore {
        -db: NodePgDatabase
        +append(event, payload) AppendResult
        +findByPaymentId(paymentId) PaymentEvent[]
    }
    class AppendResult {
        <<enumeration>>
        stored
        duplicate
        conflict
    }
    class PaymentState {
        <<interface>>
        +paymentId: string
        +status: PaymentStatus
        +amount: number or null
        +refundedAmount: number
        +currency: string
    }
    class PaymentEvent {
        <<interface>>
        +id: string
        +type: string
        +paymentId: string
        +amount: number
        +currency: string
        +occurredAt: Date
    }
    class PaymentStatus {
        <<enumeration>>
        created
        paid
        failed
        partially_refunded
        refunded
    }
    class PaymentStateModule {
        <<module>>
        +derivePaymentState(events) PaymentState or null
    }
    WebhooksController ..> WebhookSignatureGuard : guarded by
    WebhooksController --> PaymentsService
    PaymentsController --> PaymentsService
    PaymentsService --> PaymentEventStore
    PaymentsService ..> PaymentStateModule : uses
    DrizzlePaymentEventStore --|> PaymentEventStore
    PaymentEventStore ..> PaymentEvent : stores
    PaymentEventStore ..> AppendResult : returns
    PaymentStateModule ..> PaymentState : returns
    PaymentState --> PaymentStatus
```

## Request pipeline

Where each check happens for `POST /webhooks/payments`:

```mermaid
flowchart TD
    A["Request arrives"] --> B["Raw body parser of WebhooksModule<br/>keeps the exact bytes, any content type"]
    B -- "over 100 kB" --> R413["413 Payload Too Large"]
    B --> C{"X-Signature matches<br/>HMAC-SHA256 of the bytes?<br/>WebhookSignatureGuard"}
    C -- "no" --> R401["401 Unauthorized"]
    C -- "yes" --> D{"Bytes are JSON?<br/>ParseJsonPipe"}
    D -- "no" --> R400a["400 Bad Request"]
    D -- "yes" --> E{"Valid event?<br/>paymentEventSchema"}
    E -- "no" --> R400b["400 Bad Request<br/>with field messages"]
    E -- "yes" --> F["INSERT event<br/>ON CONFLICT (id) DO NOTHING"]
    F -- "database error" --> R500["500, provider retries"]
    F -- "inserted" --> R200a["200 received, duplicate: false"]
    F -- "id already stored" --> R200b["200 received, duplicate: true<br/>error logged if the content differs"]
```

## Directory layout

```text
.
├── src/
│   ├── main.ts                     # process entry point: create, configure, listen
│   ├── app.module.ts               # root module
│   ├── app.setup.ts                # what main.ts and the e2e tests both apply to the app
│   ├── config/                     # environment schema and validation
│   ├── database/                   # Drizzle module, schema, migrations at startup
│   ├── payments/
│   │   ├── domain/                 # PaymentEvent, PaymentState, derivePaymentState()
│   │   ├── payment-event.store.ts  # the port
│   │   ├── drizzle-payment-event.store.ts
│   │   ├── payments.service.ts
│   │   ├── payments.controller.ts  # GET /payments/{payment_id}
│   │   └── payments.module.ts
│   └── webhooks/
│       ├── signature.ts            # HMAC computation and constant-time check
│       ├── webhook-signature.guard.ts
│       ├── parse-json.pipe.ts      # the signed bytes to JSON, after the guard
│       ├── payment-event.schema.ts # the provider's event, as a Zod schema
│       ├── webhooks.controller.ts  # POST /webhooks/payments
│       └── webhooks.module.ts      # also installs the raw body parser for its route
├── test/                           # e2e tests against a real PostgreSQL (Testcontainers)
├── drizzle/                        # generated SQL migrations
├── infra/                          # Terraform: Cloud Run, Cloud SQL, secrets, registry, CI identity
├── scripts/                        # GCP bootstrap, image release, smoke test, event sender
├── docs/                           # this documentation
├── .github/workflows/              # CI and deployment
├── Dockerfile
├── compose.yaml                    # PostgreSQL and the service, for running on a laptop
├── README.md                       # running the service and its tests
└── NOTES.md                        # the one-page submission notes
```

## Technology choices

| Concern         | Choice                                                  | Why                                                                                                                                   |
| --------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime         | Node.js 24 LTS                                          | Current LTS line, same version locally, in CI and in the image                                                                        |
| Framework       | NestJS 12 (ESM)                                         | Required by the brief                                                                                                                 |
| Validation      | Zod 4 through Nest's `StandardSchemaValidationPipe`     | One schema validates the body, types the handler and documents the endpoint in OpenAPI                                                |
| Database access | Drizzle ORM through `@nestjs/drizzle`, `pg`             | Typed SQL with no code generation step; `ON CONFLICT DO NOTHING` is one call ([ADR 0003](adr/0003-drizzle-and-startup-migrations.md)) |
| API docs        | `@nestjs/swagger`, served at `/docs`                    | Generated from the same schemas the code validates with                                                                               |
| Tests           | Vitest, Supertest, Testcontainers                       | Vitest is Nest 12's default; Testcontainers gives every test run a real, disposable PostgreSQL                                        |
| Lint and format | oxlint (type-aware), Prettier                           | Nest 12's defaults                                                                                                                    |
| Hosting         | Cloud Run, Cloud SQL, Secret Manager, Artifact Registry | Managed, scales to zero, HTTPS by default                                                                                             |
| Infrastructure  | Terraform                                               | The whole environment is reviewable and reproducible                                                                                  |
| CI/CD           | GitHub Actions with Workload Identity Federation        | No long-lived Google credentials stored in GitHub                                                                                     |
