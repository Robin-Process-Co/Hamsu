# Vault Agent for the Admin realm's public signing keys (Decision D-163). Renders one file into a
# volume mounted read-only into the services that accept Admin commands. The content is public;
# its integrity comes from the Vault policies, so the file is world-readable and never writable there.
pid_file = "/tmp/vault-agent-signing-keys.pid"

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

template_config {
  static_secret_render_interval = "60s"
}

template {
  source      = "/vault/agent/admin-signing-keys.ctmpl"
  destination = "/run/admin-signing-keys/signing-keys.json"
  perms       = "0444"
}
