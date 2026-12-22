# Load testing

The service was load-tested to find its capacity, to see what happens past it, and to prove that a hard crash loses nothing. The harness is in `load/`; it runs the same k6 scenarios on a laptop (`npm run load:*`), in GitHub Actions (`.github/workflows/load-test.yml`), or as a container against any deployment.

All numbers below are from one representative run of each scenario on 2026-12-22, against the committed build (with the admission queue, [ADR 0007](adr/0007-bounded-admission-queue.md)). They vary a little by machine and from run to run; the shape does not. Read them as evidence of behaviour, not as benchmark records: each is a single run on a shared laptop VM, at saturation.

## How it was measured

```bash
npm run load:capacity   # webhooks at rising rates until they fail, to find the knee
npm run load:spike      # a million webhooks asked in 10 seconds
npm run load:crash      # refunds with retries; the service is SIGKILLed mid-test
```

Each run starts the service with `docker compose`, limited to **1 vCPU and 512 MiB** — one Cloud Run instance. [k6](https://k6.io) sends the load from a container on the same Docker network, so Docker Desktop's port forwarding is not the bottleneck. `load/run.mjs` samples CPU and memory each second, probes uptime from outside every 200 ms, counts what was stored in PostgreSQL, and writes `report.md` with an HTML chart. The machine was a Docker Desktop VM with 20 CPUs and 15.5 GiB, so the load generator and the database were never the limit; the one capped container was.

Two caveats the numbers below are written to respect:

- **k6 uses a closed model capped at a number of virtual users.** Each user holds one request at a time, so "requests not sent" means every user was busy, not that the service refused them. The real arrival rate on the service is therefore bounded by the user count, not by the "asked" rate.
- **`http_req_duration` excludes the TCP connect time.** When thousands of connections open at once, the handshake itself takes time, so the spike reports both the server-side duration and the sender-observed latency (which includes connect).

## Capacity of one instance

Webhooks at a constant rate for 20 s, plus one payment read per four webhooks. The steps ran cold-to-warm in order, so the first two carry the fresh container's warm-up tail.

| Webhooks/s asked | Answered 200 | 503 (shed) | Achieved 200/s | Median |    p95 |     p99 | API memory peak |
| ---------------: | -----------: | ---------: | -------------: | -----: | -----: | ------: | --------------: |
|              250 |        5,001 |          0 |            242 | 1.7 ms | 297 ms |  798 ms |          63 MiB |
|              500 |       10,001 |          0 |            488 | 1.5 ms | 182 ms |  245 ms |          70 MiB |
|            1,000 |       20,001 |          0 |            993 | 1.1 ms | 5.4 ms | 22.9 ms |          67 MiB |
|            2,000 |       32,229 |      7,772 |          1,569 | 511 ms | 575 ms |  607 ms |          82 MiB |

Reading this honestly:

- **One instance commits about 1,400–1,600 events a second**, the knee between 1,000 and 2,000/s. It is a _saturation_ throughput reached with the CPU pinned, not a rate the instance holds comfortably — run it at 2,000/s and latency is half a second, not a few milliseconds.
- **Below the knee, latency is a few milliseconds** once warm: at 1,000/s the median is 1.1 ms and p95 5.4 ms. The 180–300 ms p95 at 250 and 500/s is the first few seconds of a just-started container (JIT, pool fill, fresh connections), not steady state — the medians there are still 1–2 ms.
- **The bottleneck is the single vCPU**, pinned at 100% at 2,000/s, while PostgreSQL stayed under half of one core. Memory never passed 82 MiB of 512 MiB.
- **Past the knee the queue sheds the excess.** At 2,000/s the instance committed 32,229 events and answered 7,772 with `503` rather than letting them pile up; the served requests stayed near half a second instead of growing without bound. The provider retries the `503`s.

## The spike: a million webhooks in 10 seconds

100,000 webhooks a second asked for 10 s, from at most 2,000 concurrent senders, with a reader probing a payment five times a second throughout.

|                                       |                                                                                     |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| Asked                                 | 1,000,000                                                                           |
| Sent (k6 started them)                | 130,071                                                                             |
| Not sent (all 2,000 senders busy)     | 869,853                                                                             |
| Answered 200 (stored)                 | 3,341                                                                               |
| Answered 503 (shed, provider retries) | 126,268                                                                             |
| No answer (timeout)                   | 462                                                                                 |
| Server-side latency                   | median 21 ms, p95 63 ms, p99 3.2 s                                                  |
| Sender latency (incl. connect)        | median 21 ms, p95 63 ms, p99 3.3 s, max 10 s                                        |
| API container                         | CPU 100% of 1 vCPU, **memory peak 92 MiB of 512 MiB**                               |
| Crashed?                              | No — the same process ran from start to end                                         |
| Errors logged                         | 0                                                                                   |
| Integrity                             | rows stored = 200s answered; 25 of 25 sampled full lifecycles derived to `refunded` |

This needs reading carefully, because the headline "a million in 10 seconds" is not what any single instance, or any single laptop, can actually push. **No one client opens a million connections in ten seconds, and one small instance cannot serve them** — that is physics, not a defect. What the test really does is hold 2,000 connections against the instance and ask as fast as it can. What matters is _how the service behaves when asked for far more than it can serve_:

- It **stays up** — the same process, start to end, no restart, no out-of-memory.
- It **sheds the excess cheaply**: 126,268 requests got a `503` at a median of 21 ms, because the admission queue refuses a request before its body is even read ([ADR 0007](adr/0007-bounded-admission-queue.md)). The provider retries those later.
- **Memory stayed at 92 MiB of 512 MiB.** Without the queue, buffering thousands of concurrent bodies is what would exhaust memory and kill the process; the queue is what keeps it flat.
- Everything it **did** accept, it stored correctly: the row count equals the `200` count, and every sampled lifecycle derived to the right state.

So the honest claim is not "it served a million requests". It is: **asked for a hundred times what it can handle, the service does not crash, does not leak memory, loses nothing it acknowledged, and turns the overload into fast, retriable `503`s** — which is exactly what a payment receiver should do, because the provider will redeliver.

## The crash test: nothing acknowledged is lost

200 refunds a second of 1 halala each to one payment for 40 s, sent the way a provider sends — retried with backoff on a timeout, a dropped connection or a `5xx`. At 12 s the service was killed with `SIGKILL`, the way an out-of-memory kill or a crash would, and restarted as Cloud Run starts a fresh instance.

|                                                |                                                                   |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| Back to serving                                | 3.7 s after the kill                                              |
| Uptime over the whole test                     | 93.3% (one 3.5 s gap, the restart)                                |
| Refund requests attempted                      | 7,796                                                             |
| Refunds acknowledged (first try + retry)       | 7,796                                                             |
| Refunds given up on                            | 0                                                                 |
| Refunds stored in PostgreSQL                   | 7,796                                                             |
| `refunded_amount` reported by `GET` afterwards | 7,796 halalas                                                     |
| Verdict                                        | every acknowledged refund was stored and counted **exactly once** |

This is the strongest result, and it holds because of the design, not the load. The only write is one `INSERT ... ON CONFLICT (id) DO NOTHING`, and the `200` is sent only after it commits ([ADR 0001](adr/0001-derive-state-from-event-log.md)). A refund in flight when the process died was never acknowledged, so the provider retried it, and the retry stored it once. A refund acknowledged before the crash was already committed, and its retry — if any — found its id taken and changed nothing. There is no window in which an acknowledged event is lost or a redelivered one is double-counted. (The provider-like client also drops a few requests it never starts during the 3.5 s outage; those were never acknowledged, so they too are simply retried.)

## In production

On Cloud Run (`infra/service.tf`: 0 to 3 instances, 1 vCPU each, Cloud SQL `db-f1-micro`), sustained capacity is roughly three times one instance, about **4,000 webhooks a second**, bounded by the database tier and the per-instance connection pool before the CPUs. A 100,000/s burst is handled the same way one instance handles it: Cloud Run serves what it can across its instances, the admission queue sheds the rest with a fast `503`, the instances stay healthy, and the provider retries. Nothing acknowledged is lost.

### Scaling further

If a real provider sustained far more than 4,000/s, in order of effort:

1. **Raise `max_instances`** and move off `db-f1-micro` to a tier with more CPU and more connections — the one-line changes, enough for a large multiple of today's load.
2. **Add a connection pooler** (PgBouncer, or Cloud SQL's built-in) so instance count is not capped by raw connections.
3. **Only then** put Cloud Pub/Sub or an ingest table in front of the database, when sustained ingress genuinely exceeds what any single-writer Postgres can commit, or when several consumers must each see every event. This is the point at which the queue's machinery earns its cost; below it, the bounded in-process queue plus provider retries do the same job ([ADR 0007](adr/0007-bounded-admission-queue.md)).
