# Admin write-only AppRole: replaces provider secrets (SMTP password, Magfa credentials); no read of secret data.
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
