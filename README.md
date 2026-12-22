# Payment events receiver

A small service that receives events from a payment provider and can always tell the current state of each payment. NestJS 12 and PostgreSQL, deployed on Google Cloud Run with Terraform.

| Endpoint                      | What it does                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /webhooks/payments`     | Receives one signed event. `200` when accepted (also for a redelivery), `401` when `X-Signature` does not match the body, `400` when the body is not a valid event. |
| `GET /payments/{payment_id}`  | The payment's current state: `payment_id`, `status`, `amount`, `refunded_amount`, `currency`. `404` for a payment never heard of.                                   |
| `GET /docs`, `GET /docs-json` | The API reference (Swagger UI) and its OpenAPI document.                                                                                                            |

Every event is stored once, keyed on its id, and a payment's state is derived from all of its events when it is read. Duplicate, late, out-of-order and concurrent webhooks therefore cannot produce a wrong state. The [design documentation](docs/README.md) explains why, with diagrams.

## Run it on a laptop

You need [Node.js 24](https://nodejs.org) and [Docker](https://www.docker.com/products/docker-desktop/).

**Everything in Docker**, the database and the service as it runs in production:

```bash
docker compose up --build
```

The service listens on <http://localhost:8080>, with the API reference at <http://localhost:8080/docs>.

**For development**, with reload on save:

```bash
npm ci
docker compose up -d db        # PostgreSQL on localhost:5432
cp .env.example .env           # DATABASE_URL, WEBHOOK_SECRET, PORT
npm run start:dev
```

The service applies its database migrations when it starts.

## Try it

`scripts/send-event.mjs` signs an event with `WEBHOOK_SECRET` (default: the task's test secret) and sends it:

```bash
node scripts/send-event.mjs http://localhost:8080 \
  '{"id":"evt_0001","type":"payment.created","created_at":"2026-12-22T10:15:30.000Z","data":{"payment_id":"pay_1042","amount":15075,"currency":"SAR"}}'
node scripts/send-event.mjs http://localhost:8080 \
  '{"id":"evt_0002","type":"payment.paid","created_at":"2026-12-22T10:16:00.000Z","data":{"payment_id":"pay_1042","amount":15075,"currency":"SAR"}}'
curl http://localhost:8080/payments/pay_1042
# {"payment_id":"pay_1042","status":"paid","amount":15075,"refunded_amount":0,"currency":"SAR"}
```

Copy bodies from here rather than from the brief's PDF, which renders some hyphens as non-breaking hyphens: they change the bytes, and so the signature. More examples, including `curl` with `openssl`, are in [docs/testing.md](docs/testing.md#trying-it-by-hand).

## Run the tests

```bash
npm test               # unit tests: no database needed
npm run test:e2e       # end-to-end: the whole app over HTTP against a real PostgreSQL
npm run test:cov       # unit tests with coverage
```

The end-to-end tests start PostgreSQL in Docker through [Testcontainers](https://testcontainers.com) and remove it afterwards, so Docker must be running. They prove the behaviours that depend on the database: redeliveries counted once, out-of-order events, and concurrent deliveries.

The same checks CI runs:

```bash
npm run lint && npm run typecheck && npm run format:check && npm run build
```

## Load and security

```bash
npm run load:capacity   # find the knee: webhooks at rising rates until they fail
npm run load:spike      # a million webhooks asked in 10 seconds
npm run load:crash      # SIGKILL mid-load; prove nothing acknowledged is lost
```

These run k6 (in Docker) against the service limited to one Cloud Run instance, and write a report under `load/results/`. One instance commits about 1,400 events a second; past that it sheds load with `503` instead of crashing, and a hard crash loses nothing. Results in [docs/load-testing.md](docs/load-testing.md); the security controls and how they were checked in [docs/security.md](docs/security.md).

## Deploy

Terraform in [`infra/`](infra/) creates everything on Google Cloud: Cloud Run, Cloud SQL for PostgreSQL, Secret Manager, Artifact Registry, and the identity GitHub Actions deploys with. `scripts/release.sh` builds and deploys an image; merges to `main` do the same through CI. The steps, the region choice (`me-central1`, Doha — the in-Kingdom `me-central2` is sales-gated) and the runbook are in [docs/deployment.md](docs/deployment.md).

## Repository layout

```text
src/        the service: config, admission queue, database, payments (domain, store, read API), webhooks
test/       end-to-end tests
drizzle/    SQL migrations, generated from src/database/schema.ts
infra/      Terraform
scripts/    bootstrap, release, smoke test, event sender
load/       k6 load tests and the runner
docs/       requirements, architecture, diagrams, decisions, runbook
```

Details in [docs/architecture.md](docs/architecture.md#directory-layout); how code is written here in [docs/conventions.md](docs/conventions.md).
