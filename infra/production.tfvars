# The values the service is deployed with:
#   terraform apply -var-file=production.tfvars
# The webhook secret is not here: pass it as TF_VAR_webhook_secret.
project_id = "wathba-payments-receiver"
region     = "me-central2"

# AbdulrhmanFahd/payment_events_receiver, by id: gh api repos/AbdulrhmanFahd/payment_events_receiver --jq .id
github_repository_id = "1507362494"
