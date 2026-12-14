# SPDX: project config — file storage, TLS required in non-lab; placeholders only.
ui = true
# Docker development overlay: mlock often unavailable even with IPC_LOCK.
disable_mlock = true

storage "file" {
  path = "/vault/data"
}

listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = 1
  # Lab-only: TLS disabled. Development/stage/prod must set tls_cert_file / tls_key_file
  # and never set VAULT_SKIP_VERIFY on clients. See Docs/operations-runbooks.md.
}

api_addr = "http://vault:8200"
