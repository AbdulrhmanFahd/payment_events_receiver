# Project documentation

Everything about the payment events receiver that is not code: what it must do, how it is built, how it runs, and why it is built that way.

**Short on time?** Read these four, in this order, about ten minutes in all: [Payment state](payment-state.md) (the rules), [ADR 0001](adr/0001-derive-state-from-event-log.md) (why state is derived from events), [ADR 0002](adr/0002-verify-signature-on-raw-body.md) (why the signature is checked on raw bytes), and [Deployment](deployment.md). The rest is reference.

| Document                                  | What it answers                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [Requirements](requirements.md)           | What the service must do, what "behave as in real life" means, and which test proves each point |
| [Architecture](architecture.md)           | Components and their boundaries, the class diagram, the request pipeline, the directory layout  |
| [Use cases](use-cases.md)                 | Who uses the service and for what                                                               |
| [Sequence diagrams](sequence-diagrams.md) | How each request flows, including retries, duplicates, out-of-order and concurrent delivery     |
| [Payment state](payment-state.md)         | The payment lifecycle and the rules that derive a payment's state from its events               |
| [Data model](data-model.md)               | The table, its index, and why the service stores events instead of state                        |
| [Deployment](deployment.md)               | Google Cloud architecture, Terraform, CI/CD, region choice, runbook                             |
| [Testing](testing.md)                     | Test strategy, what each suite proves, how to run it                                            |
| [Security](security.md)                   | The controls, how each was checked, and the risks the brief accepts                             |
| [Load testing](load-testing.md)           | Capacity, the million-request spike, and the crash test, with the k6 harness                    |
| [Conventions](conventions.md)             | How code, tests, commits and pull requests are written in this repository                       |
| [Architecture decisions](adr/README.md)   | One record per significant decision, with the alternatives that were rejected                   |

All diagrams are written in [Mermaid](https://mermaid.js.org) and render on GitHub.
