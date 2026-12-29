# Agent of the private file store: read-only delivery of the credentials of its consumers.
path "secret/data/files/market-documents" {
  capabilities = ["read"]
}

path "secret/data/files/identity-evidence" {
  capabilities = ["read"]
}
