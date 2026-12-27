# Admin AppRole: create/update SMTP secret; no read of secret data after write.
path "secret/data/dev/main/smtp" {
  capabilities = ["create", "update"]
}
path "secret/metadata/dev/main/smtp" {
  capabilities = ["read", "list"]
}

# Magfa SMS credentials: the same write-only rule, no read of the values.
path "secret/data/dev/main/magfa" {
  capabilities = ["create", "update"]
}
