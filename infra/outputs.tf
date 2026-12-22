output "service_url" {
  description = "HTTPS address of the service."
  value       = google_cloud_run_v2_service.api.uri
}

output "image_repository" {
  description = "Where releases push images."
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.containers.repository_id}"
}

output "github_variables" {
  description = "Repository variables that let the CI workflow deploy (gh variable set NAME --body VALUE)."
  value = local.github_enabled ? {
    GCP_PROJECT_ID   = var.project_id
    GCP_REGION       = var.region
    GCP_WIF_PROVIDER = google_iam_workload_identity_pool_provider.github[0].name
    GCP_DEPLOYER_SA  = google_service_account.deployer[0].email
  } : null
}
