# NOTES

A payment events receiver: NestJS + PostgreSQL, the two endpoints from the brief. Every event is stored once (idempotent on its id) and each payment's state is derived from its events on read, so duplicate, late, out-of-order and concurrent webhooks cannot produce a wrong state. Full design and diagrams are in [`docs/`](docs/README.md).

**Deployed:** <https://payment-events-receiver-msjetfq5aq-ww.a.run.app> — Cloud Run over HTTPS, backed by Cloud SQL for PostgreSQL 17, `WEBHOOK_SECRET=whsec_wathba_task`. It stays up for the 7 days.

## What I checked, and how

- **169 automated tests**: 139 unit, plus 30 end-to-end over HTTP against a real PostgreSQL (Testcontainers) — the brief's exact signed request, every status code, redelivery, a reused id, out-of-order delivery, concurrent copies and refunds, and a database failure. The state logic is tested over every ordering of a payment's events.
- **Security**, verified on the running service: a missing, wrong or tampered signature is `401` before the body is even read; oversized is `413`; queries are parameterised; the signature compare is constant-time. ([docs/security.md](docs/security.md))
- **Load**, with k6 on one Cloud Run-sized instance (1 vCPU, 512 MiB): ~1,400 events/s, and past that it sheds overload with a fast `503` instead of crashing; a hard `SIGKILL` mid-load lost nothing. ([docs/load-testing.md](docs/load-testing.md))
- **Every release** is smoke-tested on its own URL before it gets traffic, and `terraform plan` against the live project shows no drift.

## One thing the AI agent got wrong, and how I caught it

During the deploy, Terraform's state backend returned "billing account not in good standing", and the agent concluded my billing account was the problem — it suggested the account needed a new or verified payment method. There was no warning banner, so I told it to stop guessing and open the billing console. The account was healthy (valid card, nothing due), so the theory was wrong. Separately, creating resources in the Dammam region (`me-central2`) failed because it is sales-gated through CNTXT, and I pointed the agent to the nearest available region. The 403 itself was explained later, when `gcloud` could write to the same bucket but Terraform could not: Terraform's local credentials billed their calls to an old, unbilled project of mine, which their credentials file names as the quota project. The agent had anchored on the first plausible explanation; the fix was to make it check each claim against a console or a command.

## What I left out, and why

- **No front end or extra endpoints** — the brief says two endpoints, nothing else. The only extras are `/docs` (the OpenAPI reference, so a reviewer can try the API from a browser) and the k6 load harness, both off the request path.
- **No Pub/Sub or outbox** — the work per event is one idempotent insert behind a sender that already retries, so a bounded in-process admission queue (`503` under overload) covers "never crash on a burst" without a broker; Pub/Sub is noted as the scale-out path.
- **No external penetration test** — the controls are verified from the defender's side, by the tests and by direct checks on the live service; an independent test is the step before real traffic.
- **No guessed amounts or currency conversion** — while only refunds of a payment are known, `amount` is `null`; a refund in another currency is stored but not counted, and reading the payment logs a warning.

## How it is deployed

Terraform in [`infra/`](infra/) creates Cloud Run, Cloud SQL for PostgreSQL 17, Secret Manager, Artifact Registry and a keyless GitHub deployer (Workload Identity Federation); its state is in a private, versioned GCS bucket. Every merge to `main` runs the checks, then `scripts/release.sh`: build the image from the commit, deploy it with no traffic, smoke-test it, then shift traffic. Rollback is the same script with an older commit. **Region:** I want `me-central2` (Dammam, in Saudi Arabia) for PDPL data residency and the lowest latency, but it is operated by CNTXT and sales-gated, so the service runs in `me-central1` (Doha), the nearest available region — a one-variable move once CNTXT access is granted. Runbook: [docs/deployment.md](docs/deployment.md).

## Which AI tools I used

Built with **Claude Code** (Anthropic). Each step was reviewed by an independent **Claude Opus** agent before it was committed, and the load-test conclusions were cross-checked by a multi-agent verification pass.
