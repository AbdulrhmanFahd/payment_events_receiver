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

# Both addresses come from the service's status, as Cloud Run reports them (the v1 view that
# gcloud describes has status.url, not uri).
status_json="$(gcloud run services describe "$service" --region "$region" --project "$project_id" \
  --format 'json(status.url,status.traffic)')"
{ read -r url; read -r candidate_url; } < <(node -e '
  const { status } = JSON.parse(process.argv[1]);
  const candidate = (status?.traffic ?? []).find((target) => target.tag === "candidate");
  if (!status?.url?.startsWith("https://") || !candidate?.url?.startsWith("https://")) {
    console.error("The service status has no https URL for the service or the candidate tag.");
    process.exit(1);
  }
  console.log(status.url);
  console.log(candidate.url);
' "$status_json")
if [[ -z "$url" || -z "$candidate_url" ]]; then
  echo "Cannot find the service URL or the candidate URL in the service status." >&2
  exit 1
fi
node scripts/smoke.mjs "$candidate_url"

gcloud run services update-traffic "$service" --to-latest --region "$region" \
  --project "$project_id" --quiet
echo "Released ${commit} at ${url}"
