# Identity AppRole finnotech-identity (TASK 11B): consume the Admin-managed bundle and the
# current rotated token. Read only.
path "secret/data/dev/main/finnotech/config" {
  capabilities = ["read"]
}
path "secret/data/dev/main/finnotech/tokens" {
  capabilities = ["read"]
}
