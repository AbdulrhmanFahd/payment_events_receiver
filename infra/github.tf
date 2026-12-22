# The identity GitHub Actions deploys with, through Workload Identity Federation: no key is stored
# in GitHub. Created only when github_repository_id is set.
locals {
  github_enabled = var.github_repository_id != ""
}

resource "google_iam_workload_identity_pool" "github" {
  count                     = local.github_enabled ? 1 : 0
  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.this]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  count                              = local.github_enabled ? 1 : 0
  workload_identity_pool_id          = google_iam_workload_identity_pool.github[0].workload_identity_pool_id
  workload_identity_pool_provider_id = "github-actions"
  display_name                       = "GitHub Actions OIDC"

  attribute_mapping = {
    "google.subject"          = "assertion.sub"
    "attribute.repository_id" = "assertion.repository_id"
    "attribute.ref"           = "assertion.ref"
  }
  # Only workflows of this repository, running on main, can obtain a token.
  attribute_condition = "assertion.repository_id == '${var.github_repository_id}' && assertion.ref == 'refs/heads/main'"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account" "deployer" {
  count        = local.github_enabled ? 1 : 0
  account_id   = "github-deployer"
  display_name = "GitHub Actions deployer"

  depends_on = [google_project_service.this]
}

resource "google_service_account_iam_member" "deployer_workload_identity" {
  count              = local.github_enabled ? 1 : 0
  service_account_id = google_service_account.deployer[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/attribute.repository_id/${var.github_repository_id}"
}

resource "google_artifact_registry_repository_iam_member" "deployer_push" {
  count      = local.github_enabled ? 1 : 0
  location   = google_artifact_registry_repository.containers.location
  repository = google_artifact_registry_repository.containers.name
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.deployer[0].member
}

# Project scope: the deployer can deploy any Cloud Run service in this project, which holds only
# this one.
resource "google_project_iam_member" "deployer_run" {
  count   = local.github_enabled ? 1 : 0
  project = var.project_id
  role    = "roles/run.developer"
  member  = google_service_account.deployer[0].member
}

# Deploying a revision that runs as the runtime account requires acting as it.
resource "google_service_account_iam_member" "deployer_acts_as_runtime" {
  count              = local.github_enabled ? 1 : 0
  service_account_id = google_service_account.runtime.name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.deployer[0].member
}
