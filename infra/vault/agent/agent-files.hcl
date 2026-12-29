# Vault Agent of the private file store (D-086). It writes the identities the store accepts into the volume
# of the store, and the credentials of each consumer into the volume of that consumer alone.
pid_file = "/tmp/vault-agent-files.pid"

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

# One identity per consumer, for its own bucket only. No identity may create or list buckets. The store
# reads the file as its own user, from a volume that only it mounts.
template {
  destination          = "/run/files-store/s3.json"
  perms                = "0444"
  error_on_missing_key = true
  contents             = <<-EOT
  {{ with secret "secret/data/files/market-documents" -}}
  {"identities": [{"name": "market-documents",
    "credentials": [{"accessKey": "market-documents", "secretKey": {{ .Data.data.secret_key | toJSON }}}],
    "actions": ["Read:market-documents", "Write:market-documents"]},
  {{- end }}
  {{ with secret "secret/data/files/identity-evidence" -}}
   {"name": "identity-evidence",
    "credentials": [{"accessKey": "identity-evidence", "secretKey": {{ .Data.data.secret_key | toJSON }}}],
    "actions": ["Read:identity-evidence", "Write:identity-evidence"]}]}
  {{- end }}
  EOT
}

template {
  destination          = "/run/files-market/secret_key"
  perms                = "0400"
  error_on_missing_key = true
  contents             = "{{ with secret \"secret/data/files/market-documents\" }}{{ .Data.data.secret_key }}{{ end }}"
}

template {
  destination          = "/run/files-market/url_signing_key"
  perms                = "0400"
  error_on_missing_key = true
  contents             = "{{ with secret \"secret/data/files/market-documents\" }}{{ .Data.data.url_signing_key }}{{ end }}"
}

template {
  destination          = "/run/files-identity/secret_key"
  perms                = "0400"
  error_on_missing_key = true
  contents             = "{{ with secret \"secret/data/files/identity-evidence\" }}{{ .Data.data.secret_key }}{{ end }}"
}
