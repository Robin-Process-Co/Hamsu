# Agent of audit-service: read-only delivery of the address of its own database login. No other path.
path "secret/data/dev/main/audit-database" {
  capabilities = ["read"]
}
