# Architecture decision records

Each record explains one decision: the context, what was decided, what it costs, and what was rejected.

| #                                                        | Decision                                                       | Status   |
| -------------------------------------------------------- | -------------------------------------------------------------- | -------- |
| [0001](0001-derive-state-from-event-log.md)              | Derive payment state from an append-only event log             | Accepted |
| [0002](0002-verify-signature-on-raw-body.md)             | Verify the signature on the raw body, before anything else     | Accepted |
| [0003](0003-drizzle-and-startup-migrations.md)           | Drizzle ORM, with migrations applied at startup under a lock   | Accepted |
| [0004](0004-region-me-central2.md)                       | Deploy in the nearest available Gulf region (me-central1)      | Accepted |
| [0005](0005-accept-unknown-event-types.md)               | Accept and store unknown `payment.*` event types               | Accepted |
| [0006](0006-terraform-owns-infra-pipeline-owns-image.md) | Terraform owns the infrastructure, the pipeline owns the image | Accepted |
| [0007](0007-bounded-admission-queue.md)                  | A bounded in-process admission queue, not Pub/Sub              | Accepted |
