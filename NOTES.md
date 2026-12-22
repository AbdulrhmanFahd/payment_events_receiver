# NOTES

A payment events receiver: NestJS 12 and PostgreSQL, deployed on Cloud Run with Terraform. Every provider event is stored once, keyed on its id; a payment's state is derived from all of its events on read, so duplicate, late, out-of-order and concurrent webhooks cannot produce a wrong state. Full reasoning and diagrams are in [`docs/`](docs/README.md).

## What I checked, and how

- **The contract, against a real PostgreSQL.** 29 end-to-end tests (`test/payments.e2e-spec.ts`, Testcontainers) drive the running app over HTTP: the brief's exact signed request and signature; `200`/`400`/`401`/`404`/`413`/`503`; redelivery counted once; a reused id kept as the first event; out-of-order delivery giving the true state; 20 concurrent copies of one event stored once; 10 concurrent refunds all counted; a database failure answered `500`; two instances migrating at the same moment.
- **The state rules, exhaustively.** 137 unit tests. The derivation is a pure function tested over every arrival order (permutations) of sets that include redeliveries, conflicting events and two currencies, plus the signature, the schema, and the overload queue.
- **Security controls.** Verified from the defender's side (details in [`docs/security.md`](docs/security.md)): missing, wrong, mismatched and malformed signatures all `401`, checked before the body is read; a signed non-event `400`; oversized `413`; a SQL-like id `404` with no stack trace; parameterized queries; constant-time compare; security headers and no `X-Powered-By`.
- **Capacity and crash behaviour.** Load-tested with k6 (full results in [`docs/load-testing.md`](docs/load-testing.md)).

## Benchmark (one instance: 1 vCPU, 512 MiB; k6, full method and caveats in [docs/load-testing.md](docs/load-testing.md))

- **~1,400–1,600 webhooks/second** committed at saturation, the knee between 1,000 and 2,000/s; the bottleneck is the single vCPU, with the database under half a core. Warm, below the knee, median latency is ~1 ms and p95 ~5 ms.
- **A million webhooks asked in 10 s** (a 2,000-connection closed loop — no client truly opens a million at once) did **not** crash it: the same process ran throughout, memory peaked at **92 MiB of 512 MiB**, zero errors, and everything it accepted was stored correctly. The ~126,000 requests it could not serve got a **fast `503` (median 21 ms)** from the admission queue, which refuses them before reading the body; the provider retries those. It degrades by shedding, not by failing ([ADR 0007](docs/adr/0007-bounded-admission-queue.md)).
- **Killed with `SIGKILL` mid-load**, it was serving again in ~4 s, and all **7,796 acknowledged refunds were stored and counted exactly once** — nothing lost, nothing double-counted.

## The queue (so 1M requests never crash it)

Requests pass through a bounded in-process admission queue before their body is read: at most 32 run at once, up to 1,000 wait up to 3 s, the rest get `503` with `Retry-After`. Memory stays bounded at any arrival rate; combined with Cloud Run autoscaling and the provider's retries, the service degrades instead of failing. I chose this over Cloud Pub/Sub deliberately: the work per event is a single idempotent insert behind a sender that already retries, so a broker would add a second delivery path, its own acks and dedup, and more IAM to protect against a failure the bounded queue already covers. Pub/Sub (or an ingest table) is documented as the scale-out path for when sustained ingress truly exceeds what the database can commit. See [ADR 0007](docs/adr/0007-bounded-admission-queue.md).

## One thing the AI agent got wrong, and how I caught it

The first version of the state tests looked thorough — they ran the derivation over all 120 orderings of a payment's events and asserted the same result — but an independent review (a separate Opus agent, which mutation-tested the code) showed the whole suite still passed with the sort **deleted**. The sets all had one event of each type, so order never actually changed the outcome, and the test that was cited as the proof of order-independence proved nothing. I fixed it by permuting sets with conflicting events of the same type (two `created` with different amounts, refunds in two currencies), which fail if the ordering is wrong. The same review caught a real bug behind it: the amount was taken from `payment.created` before `payment.paid`, so a partial capture that was fully refunded was misreported as `partially_refunded`; the amount now comes from the captured (paid) value first. Every step was reviewed this way before it was committed.

## What I left out, and why

- **No front end, no extra endpoints.** The brief says "two endpoints… nothing else." The only additions are `/docs` (the OpenAPI reference) and the k6 load harness, both outside the request path; `/docs` is one line to remove.
- **No Pub/Sub / outbox / projection table.** Not needed for one idempotent insert; documented as the scale-out path.
- **No external penetration test.** Controls are verified defensively (above). A broad adversarial pass was scoped but stopped by the model's automated cyber-safety guardrails, which cannot distinguish authorized self-testing from an attack.
- **The read endpoint is unauthenticated**, as the brief requires (no user accounts).

## How it is deployed

Terraform in [`infra/`](infra/) creates everything in **`me-central1` (Doha)**. The region I actually want is **`me-central2` (Dammam), inside Saudi Arabia** — it gives the lowest latency for a Saudi provider and keeps payment data in the Kingdom under PDPL. That region is operated by **CNTXT** and needs registration with them for access, which I don't have for this task, so the second option is the nearest region in the Middle East. Moving to the Kingdom later is a one-variable change ([ADR 0004](docs/adr/0004-region-me-central2.md)). The stack: Cloud Run (0–3 instances, public over HTTPS without an `allUsers` binding), Cloud SQL for PostgreSQL 17 (`db-f1-micro`), Secret Manager, Artifact Registry, and a keyless GitHub deployer via Workload Identity Federation. Terraform owns the infrastructure; `scripts/release.sh` builds the image from the commit, deploys it with no traffic, smoke-tests it, then shifts traffic. CI runs lint, type-check, both test suites, the build, the image build and `terraform validate` on every PR, and deploys on merge to `main`. Migrations run at startup under an advisory lock, before the port opens. Full runbook in [`docs/deployment.md`](docs/deployment.md).

> **Deployed URL:** <https://payment-events-receiver-msjetfq5aq-ww.a.run.app> — live on Cloud Run in `me-central1`, backed by Cloud SQL for PostgreSQL 17, over HTTPS. It will stay up for the 7 days. A post-deploy smoke test passed against it: an unsigned webhook is refused, an unknown payment is `404`, and a signed `created → paid → refunded ×2` lifecycle ends in `refunded`. `WEBHOOK_SECRET` is set to `whsec_wathba_task` as the brief asks.

Quick check (the signature is the HMAC-SHA256 of the exact body; copy from here, not the PDF):

```bash
BODY='{"id":"evt_demo_1","type":"payment.created","created_at":"2026-12-22T10:15:30.000Z","data":{"payment_id":"pay_demo","amount":15075,"currency":"SAR"}}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac 'whsec_wathba_task' -r | cut -d' ' -f1)
curl -s -X POST https://payment-events-receiver-msjetfq5aq-ww.a.run.app/webhooks/payments \
  -H 'Content-Type: application/json' -H "X-Signature: $SIG" --data-binary "$BODY"
curl -s https://payment-events-receiver-msjetfq5aq-ww.a.run.app/payments/pay_demo
```

## Which AI tools I used

Built entirely with **Claude Code** (Anthropic). Each step — design docs, scaffold and domain, endpoints and persistence, infrastructure and CI — was reviewed by an independent **Claude Opus** agent before being committed, and its findings applied in the same commit; the load-test conclusions were cross-checked by a multi-agent verification pass. Diagrams are Mermaid, rendered to confirm they parse. The one task the tooling could not complete was the broad offensive security pass, stopped by the model's own cyber guardrails.
