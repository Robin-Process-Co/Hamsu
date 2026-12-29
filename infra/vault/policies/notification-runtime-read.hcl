# notification-service Agent AppRole: read-only delivery of the SMTP password and of the
# contact-encryption keyring. No write, no list, no other path.
path "secret/data/dev/main/smtp" {
  capabilities = ["read"]
}
path "secret/data/dev/main/notification-contact-keys" {
  capabilities = ["read"]
}
path "secret/data/dev/main/magfa" {
  capabilities = ["read"]
}
