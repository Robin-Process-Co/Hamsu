# Hardened PostgreSQL 16.16 for the Main and Admin database servers (D-132).
#
# Base: the official image, pinned by digest (latest 16.x patch, 2026-12-17). Two changes, both
# asserted at build time so the build fails rather than drifting:
#   1. Alpine security updates (`apk upgrade`), which fix every fixable OS finding in the base.
#   2. The Go `gosu` binary (unpatched Go stdlib findings) is removed, and the entrypoint's single
#      privilege drop uses Alpine's maintained `su-exec` with the same arguments.
# Everything else, including the entrypoint, initdb scripts, volume layout, STOPSIGNAL and the
# server running as `postgres` (uid 70), is the official image's. `apk upgrade` resolves at build
# time, so this image is built once in CI (postgres-image.yml), scanned, and deployed only by the
# published digest.
FROM postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae

RUN set -eux; \
    apk upgrade --no-cache; \
    apk add --no-cache su-exec=0.3-r0; \
    test "$(grep -c gosu /usr/local/bin/docker-entrypoint.sh)" = 1; \
    grep -q 'exec gosu postgres "$BASH_SOURCE" "$@"' /usr/local/bin/docker-entrypoint.sh; \
    sed -i 's/exec gosu postgres /exec su-exec postgres /' /usr/local/bin/docker-entrypoint.sh; \
    test "$(grep -c gosu /usr/local/bin/docker-entrypoint.sh)" = 0; \
    rm -f /usr/local/bin/gosu; \
    ! command -v gosu; \
    test "$(id -u postgres)" = 70; \
    su-exec postgres postgres -V | grep -qx 'postgres (PostgreSQL) 16.16'; \
    apk info -v | sort > /usr/local/share/hamsu-apk-manifest.txt

LABEL org.opencontainers.image.title="hamsu-postgres-hardened" \
      org.opencontainers.image.version="16.16" \
      org.opencontainers.image.base.name="postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae"
