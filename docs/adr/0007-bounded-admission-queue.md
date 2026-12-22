# 0007 A bounded in-process admission queue, not Pub/Sub

**Status:** Accepted

## Context

A webhook endpoint is called by a sender the service does not control. A burst far above one instance's capacity, a slow database, or a retry storm can arrive at any time. Without a bound, each concurrent request waits for a database connection while holding its buffered body and its place in the event loop; enough of them at once exhaust the 512 MiB and the process is killed, dropping the listener and every in-flight request.

The load test showed exactly where this begins: one instance commits about 1,400 events a second, and past that, requests queue (see [Load testing](../load-testing.md)). The question is what happens to the overflow.

## Decision

Admit every request through a bounded queue before its body is read:

- At most `MAX_CONCURRENT_REQUESTS` (32) run at once.
- Up to `MAX_QUEUED_REQUESTS` (1000) wait in a first-in, first-out queue, each at most `MAX_QUEUE_WAIT_MS` (3 s).
- Beyond that, or past the deadline, the request is refused at once with `503` and `Retry-After`.

The queue is `AdmissionQueue` in `src/admission/`, installed as the first middleware (`app.useSecurityHeaders()` aside) so a refused request costs almost nothing: no body parsing, no signature check, no database work. Memory is bounded by the limits, whatever the arrival rate.

This is one layer of three. Cloud Run caps concurrency per instance and adds instances up to the maximum; the queue bounds what one instance holds; and the provider retries anything answered with `503` or a timeout. Because the service answers `200` only after the event is committed ([ADR 0001](0001-derive-state-from-event-log.md)), a refused or timed-out request is simply redelivered later. Nothing acknowledged is lost, and the process does not crash.

## Why not Pub/Sub, or a queue table

A durable queue in front of the database — Cloud Pub/Sub, or an ingest table drained by a worker — was considered, because the brief raised it. It would let the endpoint accept an event, enqueue it, and answer immediately, absorbing an arbitrary burst without touching the database on the request path.

It is not justified here:

- **The work per event is one idempotent insert.** The expensive part a queue usually protects — minutes of processing, calls to other systems — does not exist. The queue would sit in front of a single `INSERT ... ON CONFLICT DO NOTHING`.
- **The provider is already the durable queue.** It retries with backoff until it gets a `2xx`. A `503` is a message to retry, which is what a queue's backpressure would ask for anyway. The durability a broker adds is durability the sender already provides.
- **It would add a second delivery path** with its own acknowledgements, its own deduplication, a push subscription or a pull worker (a Cloud Run service or job), and more IAM — to protect against a failure mode the bounded queue plus provider retries already handle.
- **It changes the contract.** Answering `200` before the event is durably stored means a broker outage after the ack loses the event; keeping today's guarantee means the endpoint must still do the work synchronously, so the broker buys nothing.

Pub/Sub earns its place when sustained ingress is genuinely higher than the database tier can commit, or when several independent consumers must each process every event. Both are growth scenarios, recorded under "Scaling further" in [Load testing](../load-testing.md), not needs of this service.

## Consequences

- Memory stays bounded under any load; the process does not run out of memory.
- An admitted request waits at most 3 s for a slot; the pool then gives it at most 5 s for a connection ([ADR 0003](0003-drizzle-and-startup-migrations.md)), inside Cloud Run's 30 s request timeout.
- During a burst, some requests get `503`. That is the correct, visible response: the provider retries, and no event is lost. The rate of `503` is a signal to raise `max_instances` or the database tier.
- The limits are environment variables, so they are tuned per deployment without a code change.
- The queue is per instance and per process; real capacity comes from Cloud Run adding instances. The queue only decides what one instance does with more than it can hold.

## Alternatives considered

- **No admission control, rely on Cloud Run alone.** Cloud Run caps concurrency per instance, but within that cap a slow database still lets requests pile against the connection pool. The queue bounds that explicitly and fails fast instead of holding every request for the full 30 s timeout.
- **Shed load by returning `429` without a queue.** Simpler, but it refuses requests that a few hundred milliseconds of waiting would have served. A short bounded wait smooths ordinary bursts; the `503` is only for sustained overload.
- **Cloud Pub/Sub or an ingest table**, as above: more machinery than one idempotent insert behind a retrying sender needs, and recorded as the scale-out path.
