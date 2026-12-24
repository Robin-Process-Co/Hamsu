# Hardened Flyway for the development marketplace migrations (D-084, D-132).
# Official Flyway 13.15.0 (latest release, 2026-12-17) pinned by Docker Hub digest, the image ci.yml
# already uses. Upstream lags Ubuntu 24.04 package fixes (dpkg, login/passwd, perl-base). It also
# bundles drivers for other databases: the Google Cloud set (guava) and the SQL Server driver.
# Hamsu migrates PostgreSQL only, so those drivers are removed instead of patched. The PostgreSQL
# driver, entrypoint, working directory and user stay upstream's.
FROM flyway/flyway:13.15.0@sha256:9066bae496d1a249a5e70d181e6cf9e0cf3541f7aa9c910c9be28c80cae2e824

RUN set -eux; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get -y upgrade; \
    rm -rf /var/lib/apt/lists/*; \
    rm -rf /flyway/drivers/gcp; \
    rm -f /flyway/drivers/mssql-jdbc-*.jar; \
    test -f /flyway/drivers/postgresql-42.7.15.jar; \
    ! find /flyway -name 'guava-*.jar' -o -name 'mssql-jdbc-*.jar' | grep -q .

LABEL org.opencontainers.image.title="hamsu-flyway-hardened" \
      org.opencontainers.image.version="13.15.0" \
      org.opencontainers.image.base.name="flyway/flyway:13.15.0@sha256:9066bae496d1a249a5e70d181e6cf9e0cf3541f7aa9c910c9be28c80cae2e824"
