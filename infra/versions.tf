terraform {
  required_version = ">= 1.6"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
  }

  # The bucket is created by scripts/bootstrap-gcp.sh and passed at init:
  #   terraform init -backend-config="bucket=<project-id>-tfstate"
  backend "gcs" {
    prefix = "payment-events-receiver"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}
