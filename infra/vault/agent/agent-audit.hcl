# Vault Agent for the database login of audit-service. Its AppRole files are the only ones mounted into this
# container, and its volume is mounted read-only into audit-service.
pid_file = "/tmp/vault-agent-audit.pid"

auto_auth {
  method "approle" {
    mount_path  = "auth/approle"
    max_backoff = "30s"
    config = {
      role_id_file_path                   = "/vault/approle/role_id"
      secret_id_file_path                 = "/vault/approle/secret_id"
      remove_secret_id_file_after_reading = false
    }
  }
}

template_config {
  static_secret_render_interval = "1m"
  exit_on_retry_failure         = false
}

template {
  destination          = "/run/secrets/database_url"
  perms                = "0400"
  error_on_missing_key = true
  contents             = "{{ with secret \"secret/data/dev/main/audit-database\" }}{{ .Data.data.url }}{{ end }}"
}
