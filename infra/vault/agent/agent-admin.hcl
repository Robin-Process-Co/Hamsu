# Vault Agent for admin-panel runtime secrets (development). Renders files into a dedicated
# volume mounted read-only into admin-panel. role_id / secret_id come from host files outside git.
pid_file = "/tmp/vault-agent-admin.pid"

auto_auth {
  method "approle" {
    mount_path = "auth/approle"
    config = {
      role_id_file_path                   = "/vault/approle/admin_runtime_role_id"
      secret_id_file_path                 = "/vault/approle/admin_runtime_secret_id"
      remove_secret_id_file_after_reading = false
    }
  }
}

template {
  source      = "/vault/agent/kyc-command-client-secret.ctmpl"
  destination = "/run/secrets/kyc_command_client_secret"
  perms       = "0400"
}

template {
  source      = "/vault/agent/identity-read-url.ctmpl"
  destination = "/run/secrets/identity_read_url"
  perms       = "0400"
}

template {
  source      = "/vault/agent/admin-database-url.ctmpl"
  destination = "/run/secrets/admin_database_url"
  perms       = "0400"
}

template {
  source      = "/vault/agent/market-command-client-secret.ctmpl"
  destination = "/run/secrets/market_command_client_secret"
  perms       = "0400"
}

template {
  source      = "/vault/agent/admin-idp-reader-secret.ctmpl"
  destination = "/run/secrets/admin_idp_reader_secret"
  perms       = "0400"
}

template {
  source      = "/vault/agent/admin-idp-singleton-setup-secret.ctmpl"
  destination = "/run/secrets/admin_idp_singleton_setup_secret"
  perms       = "0400"
}

template {
  source      = "/vault/agent/config-command-client-secret.ctmpl"
  destination = "/run/secrets/config_command_client_secret"
  perms       = "0400"
}

template {
  source      = "/vault/agent/notification-command-client-secret.ctmpl"
  destination = "/run/secrets/notification_command_client_secret"
  perms       = "0400"
}

template {
  source      = "/vault/agent/competition-finance-command-client-secret.ctmpl"
  destination = "/run/secrets/competition_finance_command_client_secret"
  perms       = "0400"
}

template {
  source      = "/vault/agent/contract-finance-read-client-secret.ctmpl"
  destination = "/run/secrets/contract_finance_read_client_secret"
  perms       = "0400"
}

template {
  source      = "/vault/agent/contract-command-client-secret.ctmpl"
  destination = "/run/secrets/contract_command_client_secret"
  perms       = "0400"
}
