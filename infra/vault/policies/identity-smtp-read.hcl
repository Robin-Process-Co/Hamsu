# Identity AppRole: read SMTP secret only.
path "secret/data/dev/main/smtp" {
  capabilities = ["read"]
}
