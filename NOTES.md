# NOTES

A payment events receiver: NestJS + PostgreSQL, the two endpoints from the brief. Every event is stored once (idempotent on its id) and each payment's state is derived from its events on read, so duplicate, late, out-of-order and concurrent webhooks cannot produce a wrong state. Full design and diagrams are in [`docs/`](docs/README.md).

**Deployed:** <https://payment-events-receiver-msjetfq5aq-ww.a.run.app> — Cloud Run over HTTPS, backed by Cloud SQL for PostgreSQL 17, `WEBHOOK_SECRET=whsec_wathba_task`. It stays up for the 7 days.

## What I checked, and how

- **166 automated tests**: 137 unit, plus 29 end-to-end over HTTP against a real PostgreSQL (Testcontainers) — the brief's exact signed request, every status code, redelivery, a reused id, out-of-order delivery, concurrent copies and refunds, and a database failure. The state logic is tested over every ordering of a payment's events.
- **Security**, verified on the running service: a missing, wrong or tampered signature is `401` before the body is even read; oversized is `413`; queries are parameterised; the signature compare is constant-time. ([docs/security.md](docs/security.md))
- **Load**, with k6 on one Cloud Run-sized instance (1 vCPU, 512 MiB): ~1,400 events/s, and past that it sheds overload with a fast `503` instead of crashing; a hard `SIGKILL` mid-load lost nothing. ([docs/load-testing.md](docs/load-testing.md))
- A **post-deploy smoke test** passes against the live URL.

## One thing the AI agent got wrong, and how I caught it

During the deploy, Terraform's state backend returned "billing account not in good standing", and the agent concluded my billing account was the problem — it suggested the reopened account needed a new or verified payment method. There was no warning banner, so I told it to stop guessing and open the billing console. It did, found the account perfectly healthy (valid card, no balance due, recent charges all fine), and only then found the real causes: a brief Cloud Storage propagation lag, and the actual blocker — the Dammam region (`me-central2`) is sales-gated through CNTXT and cannot be used on this account. I pointed it to the nearest available region. It had anchored on the first plausible explanation instead of checking the evidence.

## What I left out, and why

- **No front end or extra endpoints** — the brief says two endpoints, nothing else. The only extras are `/docs` (the OpenAPI reference) and the k6 load harness, both off the request path.
- **No Pub/Sub or outbox** — the work per event is one idempotent insert behind a sender that already retries, so a bounded in-process admission queue (`503` under overload) covers "never crash on a burst" without a broker; Pub/Sub is noted as the scale-out path.
- **No external penetration test** — controls are verified defensively; the broad offensive pass was stopped by the model's own cyber-safety guardrails.

## How it is deployed

Terraform in [`infra/`](infra/) creates Cloud Run, Cloud SQL for PostgreSQL 17, Secret Manager, Artifact Registry and a keyless GitHub deployer (Workload Identity Federation). `scripts/release.sh` builds the image from the commit, deploys it with no traffic, smoke-tests it, then shifts traffic; CI validates every PR. **Region:** I want `me-central2` (Dammam, in Saudi Arabia) for PDPL data residency and the lowest latency, but it is operated by CNTXT and sales-gated, so the service runs in `me-central1` (Doha), the nearest available region — a one-variable move once CNTXT access is granted. Runbook: [docs/deployment.md](docs/deployment.md).

## Which AI tools I used

Built with **Claude Code** (Anthropic). Each step was reviewed by an independent **Claude Opus** agent before it was committed, and the load-test conclusions were cross-checked by a multi-agent verification pass.
