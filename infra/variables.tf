variable "project_id" {
  description = "Google Cloud project that hosts the service."
  type        = string
}

variable "region" {
  description = "Region of every regional resource. See docs/adr/0004-region-me-central2.md."
  type        = string
  default     = "me-central2"
}

variable "service_name" {
  description = "Name of the Cloud Run service and of its runtime service account."
  type        = string
  default     = "payment-events-receiver"
}

variable "webhook_secret" {
  description = "Shared secret the provider signs webhooks with. Pass it as TF_VAR_webhook_secret; never commit it."
  type        = string
  sensitive   = true

  validation {
    condition     = length(var.webhook_secret) >= 16 && var.webhook_secret == trimspace(var.webhook_secret)
    error_message = "The webhook secret must be at least 16 characters, without surrounding whitespace."
  }
}

variable "github_repository_id" {
  description = "Numeric id of the GitHub repository whose main branch may deploy (gh api repos/OWNER/NAME --jq .id). Unlike a name, an id cannot be taken over by renaming. Empty disables the CI identity."
  type        = string
  default     = ""
}

variable "db_tier" {
  description = "Cloud SQL machine tier."
  type        = string
  default     = "db-f1-micro"
}

variable "max_instances" {
  description = "Upper bound of Cloud Run instances. With a pool of 3 connections each, keep 2 × max_instances × 3 + 1 under the database's connection limit."
  type        = number
  default     = 3
}

variable "deletion_protection" {
  description = "Protects the database and the service from deletion. Set to false before terraform destroy."
  type        = bool
  default     = true
}
