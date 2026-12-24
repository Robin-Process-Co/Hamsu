# Admin signing-key publisher AppRole (Decision D-163): writes the one public-key document.
# Read is needed for the previous serial and check-and-set. No delete, no other path.
path "secret/data/hamsu/admin-idp/signing-keys" {
  capabilities = ["create", "update", "read"]
}
