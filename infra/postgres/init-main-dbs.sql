-- Main-plane databases (one PostgreSQL instance in compose.dev; separate volumes in stage/prod).
-- Admin DB is NEVER created here (D-054 / D-057) — see postgres-admin service.

CREATE DATABASE identity;
CREATE DATABASE opportunity;
CREATE DATABASE competition;
CREATE DATABASE contract;
CREATE DATABASE notification;
CREATE DATABASE audit;
CREATE DATABASE config;
CREATE DATABASE keycloak;
