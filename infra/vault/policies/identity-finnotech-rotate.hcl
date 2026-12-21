# Identity AppRole finnotech-identity (TASK 11B): store a refreshed token for the current
# credential generation. Tokens entry only; the credential bundle stays Admin-written.
path "secret/data/dev/main/finnotech/tokens" {
  capabilities = ["create", "update"]
}
