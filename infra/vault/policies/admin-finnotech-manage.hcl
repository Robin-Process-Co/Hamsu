# Admin AppRole finnotech-admin (TASK 11B): manage the Finnotech credential bundle and rotated
# tokens. Read is needed to merge write-only fields, run connection checks and roll back.
# No delete, destroy or metadata write; check-and-set is enforced by cas_required on metadata.
path "secret/data/dev/main/finnotech/config" {
  capabilities = ["create", "read", "update"]
}
path "secret/metadata/dev/main/finnotech/config" {
  capabilities = ["read"]
}
path "secret/data/dev/main/finnotech/tokens" {
  capabilities = ["create", "read", "update"]
}
