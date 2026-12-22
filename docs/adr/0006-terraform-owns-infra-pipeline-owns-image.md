# 0006 Terraform owns the infrastructure, the pipeline owns the image

**Status:** Accepted

## Context

The Cloud Run service is infrastructure (its settings, secrets, scaling, database connection) and also the thing every release changes (its image). If Terraform manages both, every release must run `terraform apply` with infrastructure-wide permissions, and an apply run from an older checkout rolls the service back to an older image.

## Decision

- Terraform creates every resource, including the Cloud Run service, which starts with Google's public placeholder image. The service's image, and the `client` fields that `gcloud` writes, are listed in `lifecycle.ignore_changes`.
- Releases (`scripts/release.sh`, or the deploy job in CI) build the image, push it to Artifact Registry, and run `gcloud run deploy --image`, which changes only the image and keeps every setting Terraform made. The new revision starts with no traffic under a `candidate` tag; traffic moves to it only after the smoke test passes at the candidate's own URL.
- CI authenticates with Workload Identity Federation as `github-deployer`. It can push to one image repository, deploy Cloud Run services in this project (which holds only this one), and act as the service's runtime account. It has no direct access to IAM, the database or the secrets; it reaches them only through the code it deploys, which is reviewed before it reaches `main`.

## Consequences

- Releases are fast and need narrow permissions; no Google key is stored in GitHub.
- `terraform apply` never changes the running image, and Terraform does not manage traffic splits, so an apply never undoes a release or a rollback.
- A rollback is a release of an older image (`./scripts/release.sh <commit>`), not a traffic change: pinning traffic to an old revision would leave every later release at 0% of traffic.
- `terraform plan` does not show which image runs; `gcloud run services describe` does.

## Alternatives considered

- **Image as a Terraform variable, `terraform apply` in CI.** One tool for everything, but CI then needs owner-like permissions and access to a state that contains secrets.
- **Everything with `gcloud` in scripts.** Simple at first, but not reviewable or reproducible the way a Terraform plan is.
