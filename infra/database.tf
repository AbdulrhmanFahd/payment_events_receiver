resource "google_sql_database_instance" "main" {
  name                = "payments-pg"
  region              = var.region
  database_version    = "POSTGRES_17"
  deletion_protection = var.deletion_protection

  settings {
    # Enterprise Plus, the default for PostgreSQL 16 and later, has no shared-core tiers.
    edition                     = "ENTERPRISE"
    tier                        = var.db_tier
    availability_type           = "ZONAL"
    disk_type                   = "PD_SSD"
    disk_size                   = 10
    disk_autoresize             = true
    deletion_protection_enabled = var.deletion_protection

    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = true
    }

    # Friday 00:00 UTC, 03:00 in Riyadh: the quietest hour of the Saudi weekend.
    maintenance_window {
      day  = 5
      hour = 0
    }

    # A public IP with no authorized networks: the only way in is the Cloud SQL connector,
    # which checks IAM and encrypts the connection.
    ip_configuration {
      ipv4_enabled = true
      ssl_mode     = "ENCRYPTED_ONLY"
    }
  }

  depends_on = [google_project_service.this]
}

resource "google_sql_database" "payments" {
  name     = "payments"
  instance = google_sql_database_instance.main.name
}

# Letters and digits only, so the password needs no escaping inside the connection URL.
resource "random_password" "database" {
  length  = 32
  special = false
}

resource "google_sql_user" "app" {
  name     = "payments_app"
  instance = google_sql_database_instance.main.name
  password = random_password.database.result
  # PostgreSQL refuses to drop a role that owns tables; the instance takes the role with it.
  deletion_policy = "ABANDON"
}
