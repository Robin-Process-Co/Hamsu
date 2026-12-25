# Vault Agent for the identity of one main-plane service (D-163). Every service has its own Agent
# container, AppRole and volume; SERVICE_IDENTITY names the service.
pid_file = "/tmp/vault-agent-service-identity.pid"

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
  source               = "/vault/agent/service-client-secret.ctmpl"
  destination          = "/run/secrets/client_secret"
  perms                = "0400"
  error_on_missing_key = true
}
