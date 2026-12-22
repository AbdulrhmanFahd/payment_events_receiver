locals {
  secrets = {
    webhook = {
      id    = "webhook-secret"
      value = var.webhook_secret
    }
    database_url = {
      id = "database-url"
      # The host parameter points node-postgres at the Unix socket that Cloud Run mounts for the instance.
      value = format(
        "postgresql://%s:%s@localhost/%s?host=/cloudsql/%s",
        google_sql_user.app.name,
        random_password.database.result,
        google_sql_database.payments.name,
        google_sql_database_instance.main.connection_name,
      )
    }
  }
}

resource "google_secret_manager_secret" "this" {
  for_each  = local.secrets
  secret_id = each.value.id

  # Kept in the same region as the data, like everything else (ADR 0004).
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }

  depends_on = [google_project_service.this]
}

resource "google_secret_manager_secret_version" "this" {
  for_each    = local.secrets
  secret      = google_secret_manager_secret.this[each.key].id
  secret_data = each.value.value

  # A new value adds the new version before the old one goes, so "latest" always exists.
  lifecycle {
    create_before_destroy = true
  }
}
