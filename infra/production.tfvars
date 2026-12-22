# The values the service is deployed with:
#   terraform apply -var-file=production.tfvars
# The webhook secret is not here: pass it as TF_VAR_webhook_secret.
project_id = "wathba-payments-receiver"
# me-central2 (Dammam, in-Kingdom) was the first choice for Saudi data residency, but it is
# sales-gated and unavailable on this billing account, so the nearest available Gulf region is
# used. See docs/adr/0004.
region = "me-central1"

# AbdulrhmanFahd/payment_events_receiver, by id: gh api repos/AbdulrhmanFahd/payment_events_receiver --jq .id
github_repository_id = "1507362494"
