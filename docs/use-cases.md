# Use cases

Mermaid has no dedicated use case diagram, so this one uses a flowchart with UML conventions: actors on the outside, use cases as rounded nodes inside the system boundary, and `include` relationships as dotted arrows.

```mermaid
flowchart LR
    provider(["Payment provider<br/>actor"])
    consumer(["Internal consumer<br/>actor"])
    engineer(["Engineer or CI pipeline<br/>actor"])

    subgraph system["Payment events receiver"]
        uc1(["UC-1 Deliver a payment event"])
        uc1a(["Verify the signature"])
        uc1b(["Validate the event"])
        uc1c(["Store the event once"])
        uc2(["UC-2 Look up a payment"])
        uc2a(["Derive state from events"])
        uc3(["UC-3 Read the API reference"])
    end

    subgraph platform["Delivery platform"]
        uc4(["UC-4 Release a new version"])
    end

    provider --> uc1
    uc1 -. "include" .-> uc1a
    uc1 -. "include" .-> uc1b
    uc1 -. "include" .-> uc1c
    consumer --> uc2
    uc2 -. "include" .-> uc2a
    consumer --> uc3
    engineer --> uc4
```

## UC-1 Deliver a payment event

|                                  |                                                                                                                                                                                                                                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Actor**                        | Payment provider                                                                                                                                                                                                                                                                              |
| **Trigger**                      | Something happened to a payment at the provider: created, paid, failed or refunded.                                                                                                                                                                                                           |
| **Precondition**                 | Provider and service share the webhook secret.                                                                                                                                                                                                                                                |
| **Main flow**                    | 1. The provider sends `POST /webhooks/payments` with the event as JSON and `X-Signature`. 2. The service verifies the signature on the raw body. 3. It parses and validates the event. 4. It stores the event, keyed on its id. 5. It answers `200 { "received": true, "duplicate": false }`. |
| **Alternative: redelivery**      | At step 4 the id is already stored. Nothing changes; the answer is `200` with `"duplicate": true`. The provider stops retrying. If the stored event's content differs, an error is logged for investigation.                                                                                  |
| **Alternative: bad signature**   | At step 2 the signature is missing or wrong, whatever the body. The answer is `401` and nothing is parsed or stored.                                                                                                                                                                          |
| **Alternative: invalid event**   | At step 3 the signed body is not JSON, or not a valid event. The answer is `400` with the reasons.                                                                                                                                                                                            |
| **Alternative: service failure** | Storing fails at step 4. The answer is `500`; the provider retries later and the flow starts again.                                                                                                                                                                                           |
| **Postcondition**                | The event is stored exactly once, whatever the number of deliveries.                                                                                                                                                                                                                          |

## UC-2 Look up a payment

|                 |                                                                                                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Actor**       | Internal consumer: a support tool, the order service, an engineer with curl                                                                                                                                                                         |
| **Main flow**   | 1. The consumer sends `GET /payments/{payment_id}`. 2. The service reads all events of that payment. 3. It derives the state ([rules](payment-state.md)). 4. It answers `200` with `payment_id`, `status`, `amount`, `refunded_amount`, `currency`. |
| **Alternative** | No event is known for that payment: `404`.                                                                                                                                                                                                          |
| **Guarantee**   | The answer reflects every event stored before the request, whatever order the events arrived in.                                                                                                                                                    |

## UC-3 Read the API reference

The consumer opens `/docs` (Swagger UI) or `/docs-json` (OpenAPI 3) to see both endpoints, their schemas and their answers.

## UC-4 Release a new version

|               |                                                                                                                                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Actor**     | Engineer, through a merge to `main`; or the engineer's laptop, through `scripts/release.sh`                                                                                                                                                             |
| **Main flow** | 1. CI lints, builds and runs unit and e2e tests. 2. The image is built and pushed to Artifact Registry. 3. Cloud Run deploys a new revision; the revision applies pending migrations before it accepts traffic. 4. A smoke test calls the live service. |
| **Failure**   | If the new revision fails to start, Cloud Run keeps serving the previous one.                                                                                                                                                                           |

Infrastructure changes (database, secrets, service settings) go through Terraform instead; see [Deployment](deployment.md).
