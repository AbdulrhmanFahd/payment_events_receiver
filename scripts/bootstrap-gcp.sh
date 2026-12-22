#!/usr/bin/env bash
# One-time setup of a Google Cloud project for this service, before Terraform can run:
# creates the project if needed, links billing, enables the APIs Terraform needs to enable the
# others, and creates the bucket that keeps Terraform's state.
#
#   ./scripts/bootstrap-gcp.sh <project-id> <billing-account-id> [region]
set -euo pipefail

project_id="${1:?usage: bootstrap-gcp.sh <project-id> <billing-account-id> [region]}"
billing_account="${2:?usage: bootstrap-gcp.sh <project-id> <billing-account-id> [region]}"
region="${3:-me-central2}"
bucket="gs://${project_id}-tfstate"

if ! gcloud projects describe "$project_id" >/dev/null 2>&1; then
  gcloud projects create "$project_id"
fi
gcloud billing projects link "$project_id" --billing-account "$billing_account"
gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com \
  storage.googleapis.com --project "$project_id"

if ! gcloud storage buckets describe "$bucket" --project "$project_id" >/dev/null 2>&1; then
  # The state holds the database password and the webhook secret: private, and versioned.
  gcloud storage buckets create "$bucket" --project "$project_id" --location "$region" \
    --uniform-bucket-level-access --public-access-prevention
  gcloud storage buckets update "$bucket" --versioning
fi

cat <<EOF
Project ${project_id} is ready. Next:
  cd infra
  export TF_VAR_webhook_secret='<the webhook secret>'
  terraform init -backend-config="bucket=${project_id}-tfstate"
  terraform apply -var-file=production.tfvars
EOF
