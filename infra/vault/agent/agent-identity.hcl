# Vault Agent config for identity-service SMTP password file render (development).
# role_id / secret_id are bind-mounted from host paths outside git.

pid_file = "/tmp/vault-agent-identity.pid"

auto_auth {
  method "approle" {
    mount_path = "auth/approle"
    config = {
      role_id_file_path                   = "/vault/approle/role_id"
      secret_id_file_path                 = "/vault/approle/secret_id"
      remove_secret_id_file_after_reading = false
    }
  }
}

template {
  source      = "/vault/agent/smtp-password.ctmpl"
  destination = "/run/secrets/smtp_password"
  # Mounted into identity-service as /run/vault-secrets/smtp_password
  perms       = "0640"
}
