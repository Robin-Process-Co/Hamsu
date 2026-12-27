# Secrets (Docker Secrets / approved delivery)

Place runtime secret **files** here for Compose `secrets:` mounts. **Never commit real values.**

Expected filenames (create locally / on the Linux host):

| File | Used by |
|---|---|
| `postgres_password` | Main-plane PostgreSQL |
| `postgres_admin_password` | Admin DB PostgreSQL (separate plane) |
| `redis_password` | Redis |
| `rabbitmq_password` | RabbitMQ |
| `minio_root_password` | MinIO |
| `keycloak_admin_password` | Main-plane Keycloak |
| `smtp_password` | identity-service SMTP password via `SMTP_PASSWORD_FILE` (D-122). Admin Panel `smtp:manage` replaces this file write-only (D-128 / D-129). Never commit real values; never expose via API/UI/logs/audit. |
| `kong_db_password` | Optional Kong DB if used |

`../scripts/seed-dev-secrets.sh` writes placeholders for missing files. On a new host `scripts/linux-bootstrap.sh` replaces those of the databases with random values before any server starts.
