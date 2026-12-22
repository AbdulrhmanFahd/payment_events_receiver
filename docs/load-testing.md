# Load testing

The service was load-tested to find its capacity, to see what happens past it, and to prove that a hard crash loses nothing. The harness is in `load/`; it runs the same k6 scenarios on a laptop (`node load/run.mjs`), in GitHub Actions (`.github/workflows/load-test.yml`), or as a container against any deployment.

## How it was measured

```bash
npm run load:capacity   # webhooks at rising rates until they fail, to find the knee
npm run load:spike      # a million webhooks asked in 10 seconds
npm run load:crash      # refunds with retries; the service is SIGKILLed mid-test
```

Each run starts the service with `docker compose`, limited to **1 vCPU and 512 MiB** — one Cloud Run instance. [k6](https://k6.io) sends the load from a container on the same Docker network, so Docker Desktop's port forwarding is not the bottleneck. `load/run.mjs` samples CPU and memory each second, probes uptime from outside every 200 ms, counts what was stored in PostgreSQL, and writes `report.md` with an HTML chart. The machine was a Docker Desktop VM with 20 CPUs and 15.5 GiB, so the load generator and the database were never the limit; the one capped container was.

Numbers below are from a representative run on 2026-12-22. They vary a little by machine; the shape does not.

## Capacity of one instance

Webhooks at a constant rate for 20 s, plus one payment read per four webhooks.

| Webhooks/s asked | Answered 200 | Failed | Not sent | Median |    p95 |     p99 | API CPU peak | API memory peak |
| ---------------: | -----------: | -----: | -------: | -----: | -----: | ------: | -----------: | --------------: |
|              250 |        5,000 |      0 |        0 | 1.4 ms | 2.3 ms |  6.9 ms |          42% |          58 MiB |
|              500 |       10,001 |      0 |        0 | 1.2 ms | 2.1 ms |  7.6 ms |          41% |          61 MiB |
|            1,000 |       20,001 |      0 |        0 | 1.2 ms | 8.0 ms | 29.8 ms |          80% |          70 MiB |
|            2,000 |       27,855 |      0 |   12,146 | 1.36 s | 1.80 s |  1.86 s |         102% |         142 MiB |

The knee is between 1,000 and 2,000 webhooks/s: **one instance commits about 1,400 events a second**. Below it, latency is a few milliseconds and the bottleneck is the API container's single CPU, not the database (which stayed under 55%). At 2,000 asked, the CPU is saturated; every request that was _sent_ still got `200`, but k6 could not start 12,146 of them within the step because its senders were all waiting. Memory never passed 142 MiB of 512 MiB. Nothing crashed, and the row count matched the `200` count at every step.

## The spike: a million webhooks in 10 seconds

100,000 webhooks a second for 10 s, from at most 2,000 concurrent senders, with a reader probing a payment five times a second throughout.

|                                          |                                                                                     |
| ---------------------------------------- | ----------------------------------------------------------------------------------- |
| Asked                                    | 1,000,000                                                                           |
| Sent                                     | 12,798                                                                              |
| Not sent (every sender was waiting)      | 987,221                                                                             |
| Answered 200                             | 12,798 — all of them                                                                |
| Webhook latency                          | median 1.48 s, p95 2.64 s, max 3.99 s                                               |
| Reads during the spike                   | 100% answered 200                                                                   |
| Uptime probe (every 200 ms, 2 s timeout) | 100%, no gap                                                                        |
| API container                            | CPU peak 100% of 1 vCPU, memory peak 122 MiB of 512 MiB                             |
| Crashed?                                 | No — the same process ran from start to end                                         |
| Errors logged                            | 0                                                                                   |
| Integrity                                | rows stored = 200s answered; 25 of 25 sampled full lifecycles derived to `refunded` |

This is the headline result, and it needs reading carefully. **A single client cannot push a million requests through one small instance in 10 seconds, and neither can the instance serve them** — that is physics, not a defect. What matters is _how_ the limit is reached: the service stayed up, answered every request it accepted correctly, kept serving reads, used a fifth of its memory, logged no error, and stored exactly what it acknowledged. It degrades by making senders wait, not by falling over. The admission queue ([ADR 0007](adr/0007-bounded-admission-queue.md)) is what guarantees that: past the limit, overflow is refused with `503` and the provider retries, so memory never grows without bound.

## The crash test: nothing acknowledged is lost

200 refunds a second of 1 halala each to one payment for 40 s, sent the way a provider sends — retried with backoff on a timeout, a dropped connection or a `5xx`. At 12 s the service was killed with `SIGKILL`, the way an out-of-memory kill or a crash would, and restarted as Cloud Run starts a fresh instance.

|                                                |                                                                   |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| Back to serving                                | 5.9 s after the kill                                              |
| Uptime over the whole test                     | 90.7% (one 4.5 s gap, the restart)                                |
| Refunds acknowledged (first try + after retry) | 7,674                                                             |
| Refunds given up on                            | 0                                                                 |
| Refunds stored in PostgreSQL                   | 7,674                                                             |
| `refunded_amount` reported by `GET` afterwards | 7,674 halalas                                                     |
| Verdict                                        | every acknowledged refund was stored and counted **exactly once** |

The design is what makes this hold. The only write is one `INSERT ... ON CONFLICT (id) DO NOTHING`, and the `200` is sent only after it commits ([ADR 0001](adr/0001-derive-state-from-event-log.md)). A refund in flight when the process died was never acknowledged, so the provider retried it, and the retry stored it once. A refund acknowledged before the crash was already committed, and its retry — if any — found its id taken and changed nothing. There is no window in which an acknowledged event is lost or a redelivered one is double-counted.

## In production

On Cloud Run (`infra/service.tf`: 0 to 3 instances, 1 vCPU each, Cloud SQL `db-f1-micro`), sustained capacity is roughly three times one instance, about **4,000 webhooks a second**, bounded by the database tier and the per-instance connection pool before the CPUs. A 100,000/s burst is held and shed the same way: Cloud Run queues what it can and the instances answer `503` for the rest, staying healthy while the provider retries. Nothing acknowledged is lost.

### Scaling further

If a real provider sustained far more than 4,000/s, in order of effort:

1. **Raise `max_instances`** and move off `db-f1-micro` to a tier with more CPU and more connections — the one-line changes, enough for a large multiple of today's load.
2. **Add a connection pooler** (PgBouncer, or Cloud SQL's built-in) so instance count is not capped by raw connections.
3. **Only then** put Cloud Pub/Sub or an ingest table in front of the database, when sustained ingress genuinely exceeds what any single-writer Postgres can commit, or when several consumers must each see every event. This is the point at which the queue's machinery earns its cost; below it, the bounded in-process queue plus provider retries do the same job ([ADR 0007](adr/0007-bounded-admission-queue.md)).
