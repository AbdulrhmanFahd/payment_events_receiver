# Service Usage and Resource Manager are enabled by scripts/bootstrap-gcp.sh: Terraform needs them
# to enable the others.
resource "google_project_service" "this" {
  for_each = toset([
    "artifactregistry.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "sqladmin.googleapis.com",
    "sts.googleapis.com",
  ])

  service            = each.value
  disable_on_destroy = false
}
