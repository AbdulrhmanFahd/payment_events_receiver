resource "google_artifact_registry_repository" "containers" {
  repository_id = "containers"
  location      = var.region
  format        = "DOCKER"
  description   = "Images of the payment events receiver, tagged with the commit they were built from."

  depends_on = [google_project_service.this]
}
