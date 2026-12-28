# Admin runtime Agent AppRole: read-only delivery of the D-141 KYC command client secret, the
# marketplace command client secret, the two Admin identity client secrets (D-164) and the
# least-privilege identity read connection and the panel's login of its own database.
# No write, no list of other paths.
path "secret/data/dev/admin/kyc-command" {
  capabilities = ["read"]
}
path "secret/data/dev/admin/identity-read" {
  capabilities = ["read"]
}
path "secret/data/dev/admin/database" {
  capabilities = ["read"]
}
path "secret/data/dev/admin/market-command" {
  capabilities = ["read"]
}
path "secret/data/dev/admin/idp-reader" {
  capabilities = ["read"]
}
path "secret/data/dev/admin/idp-singleton-setup" {
  capabilities = ["read"]
}
path "secret/data/dev/admin/config-command" {
  capabilities = ["read"]
}
path "secret/data/dev/admin/notification-command" {
  capabilities = ["read"]
}
