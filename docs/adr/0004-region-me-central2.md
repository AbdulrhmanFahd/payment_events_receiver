# 0004 Deploy in the nearest available Gulf region (me-central1)

**Status:** Accepted

> The file keeps its original name; the first choice was `me-central2`, and the decision below records why the deployment runs in `me-central1` instead.

## Context

The brief asks for a deliberate region choice. Payments are in Saudi riyals, so the provider, its merchants and their payers are in Saudi Arabia, and the service keeps a record of every payment event the provider sends.

## Decision

The region we want is **`me-central2` (Dammam), inside Saudi Arabia.** It is the right home for this data for two reasons:

- **Compliance.** Payment records are personal financial data. Saudi Arabia's Personal Data Protection Law (PDPL) governs it, and keeping the data in the Kingdom is the simplest way to stay within PDPL and SAMA's expectations, with no cross-border-transfer question to answer.
- **Speed.** A Saudi provider and its payers are in the Kingdom, so a region in the Kingdom gives the lowest possible latency — a few milliseconds instead of a cross-border hop.

The Google Cloud region in Dammam is operated locally by **CNTXT** (the Saudi joint venture that runs `me-central2`). Hosting there requires registering with CNTXT for access; on a standard billing account, creating resources in `me-central2` returns `LOCATION_POLICY_VIOLATED` ("access to the region is unavailable; contact our sales team"). We do not have that access for this task.

So, as the second option, the service is deployed in **`me-central1` (Doha, Qatar)** — the nearest region the account can use, still in the Gulf and a few milliseconds from the Kingdom. It keeps most of the latency benefit and the regional-proximity argument while actually being deployable today.

## Consequences

- **Not yet in the Kingdom.** `me-central1` is in Qatar, so the PDPL data-residency goal is only approximated, not met. For a production deployment, the move is deliberate and cheap: register with CNTXT for `me-central2`, then change one Terraform variable (`region` in `production.tfvars`) and `terraform apply`. The design is region-agnostic, so nothing else changes.
- **Latency.** The provider delivers from within the Gulf: a few milliseconds instead of 150 ms or more to Europe or the United States.
- **Co-location.** The service and its database share the region, so no request crosses regions.

## Alternatives considered

- **me-central2 (Dammam), in the Kingdom.** The ideal on PDPL and latency grounds, but it is CNTXT-operated and sales-gated, so unavailable on this account without registering first.
- **europe-west1 or us-central1.** Available and cheaper, but far from the users and outside the Gulf. Kept as fallbacks if `me-central1` were ever restricted too.
