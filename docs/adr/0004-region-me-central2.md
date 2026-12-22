# 0004 Deploy in me-central2 (Dammam)

**Status:** Accepted

## Context

The brief asks for a deliberate region choice. Payments are in Saudi riyals, so the provider, its merchants and their payers are in Saudi Arabia, and the service keeps a record of every payment event the provider sends.

## Decision

Deploy Cloud Run, Cloud SQL, Artifact Registry and the Secret Manager replicas in `me-central2`, Dammam.

## Consequences

- **Regulation.** Payment records are financial data. SAMA, the Saudi Central Bank, expects the payment companies and banks it regulates to keep such data in the Kingdom unless it approves otherwise, and Saudi Arabia's Personal Data Protection Law adds conditions on transfers abroad once payment data is tied to people. A receiver that would one day run for a SAMA-regulated company is placed where that company could use it as it is.
- **Latency.** The provider delivers from within the Kingdom: a few milliseconds instead of 150 ms or more to Europe or the United States. This matters less than the regulation: a cold start of the service costs more than the round trip, and the provider's timeout is far longer than either.
- **Co-location.** The service and its database share a region, so no request crosses regions.
- **Cost and catalogue.** Prices are higher than in `us-central1`, and fewer products are available. Cloud Run, Cloud SQL (including the `db-f1-micro` tier), Artifact Registry and Secret Manager are all available.

## Alternatives considered

- **me-central1 (Doha).** Close, but outside the Kingdom: the regulatory argument fails.
- **europe-west1 or us-central1.** Cheaper, more products, but outside the data's jurisdiction.
