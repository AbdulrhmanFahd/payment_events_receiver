#!/usr/bin/env bash
# Releases one commit: builds its image (unless Artifact Registry already has it), deploys it to
# Cloud Run with no traffic, smoke tests that revision at its own URL, and only then sends traffic
# to it. Run with an older commit to roll back.
#
#   GCP_PROJECT_ID=<project> [GCP_REGION=me-central1] ./scripts/release.sh [commit]
#
# The smoke test also runs a signed payment lifecycle when WEBHOOK_SECRET is set.
set -euo pipefail
cd "$(dirname "$0")/.."

project_id="${GCP_PROJECT_ID:?set GCP_PROJECT_ID}"
region="${GCP_REGION:-me-central1}"
service="payment-events-receiver"
commit="$(git rev-parse --short=12 "${1:-HEAD}")"
image="${region}-docker.pkg.dev/${project_id}/containers/${service}:${commit}"

if gcloud artifacts docker images describe "$image" >/dev/null 2>&1; then
  echo "Image for ${commit} already exists: deploying it as it is."
else
  gcloud auth configure-docker "${region}-docker.pkg.dev" --quiet
  # Built from the commit itself, not the working tree, so the image is exactly what was reviewed.
  git archive --format=tar "$commit" | docker build --platform linux/amd64 --tag "$image" -
  docker push "$image"
fi

# The new revision gets no traffic until it passes the smoke test under the candidate tag.
gcloud run deploy "$service" --image "$image" --region "$region" --project "$project_id" \
  --no-traffic --tag candidate --quiet

url="$(gcloud run services describe "$service" --region "$region" --project "$project_id" \
  --format 'value(uri)')"
# The candidate tag's URL is the base URL with "candidate---" after the scheme.
candidate_url="https://candidate---${url#https://}"
node scripts/smoke.mjs "$candidate_url"

gcloud run services update-traffic "$service" --to-latest --region "$region" \
  --project "$project_id" --quiet
echo "Released ${commit} at ${url}"
