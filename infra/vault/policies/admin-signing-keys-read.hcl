# Main-plane Agent AppRole (Decision D-163): reads the Admin realm's public signing keys only.
path "secret/data/hamsu/admin-idp/signing-keys" {
  capabilities = ["read"]
}
