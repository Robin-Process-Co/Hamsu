# Vault Agent for notification-service secrets (development). Its AppRole files are the only
# ones mounted into this container, and its volume is mounted read-only into notification-service.
pid_file = "/tmp/vault-agent-notification.pid"

auto_auth {
  method "approle" {
    mount_path  = "auth/approle"
    # A sealed or restarted Vault is retried at least every 30 seconds.
    max_backoff = "30s"
    config = {
      role_id_file_path                   = "/vault/approle/role_id"
      secret_id_file_path                 = "/vault/approle/secret_id"
      remove_secret_id_file_after_reading = false
    }
  }
}

template_config {
  # KV values have no lease. A replaced password reaches the service within about a minute.
  static_secret_render_interval = "1m"
  exit_on_retry_failure         = false
}

template {
  source               = "/vault/agent/smtp-password.ctmpl"
  destination          = "/run/secrets/smtp_password"
  perms                = "0400"
  error_on_missing_key = true
}

template {
  source               = "/vault/agent/notification-contact-keys.ctmpl"
  destination          = "/run/secrets/contact_keys.json"
  perms                = "0400"
  error_on_missing_key = true
}

# Magfa credentials, written by the Admin Panel. Empty values mean "not configured".
template {
  source               = "/vault/agent/magfa-settings.ctmpl"
  destination          = "/run/secrets/magfa.json"
  perms                = "0400"
  error_on_missing_key = true
}
