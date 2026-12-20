# Hardened certbot for the main app-hamsu.com certificate (D-132, D-135).
# Official certbot v5.12.1 (latest stable, 2026-12-17) pinned by Docker Hub index digest.
# Upstream lags Alpine package fixes (busybox, ssl_client, sqlite-libs, zlib).
# pip vendors setuptools 70.3.0 metadata, and the bundled uv/uvx binaries embed rsa 0.9.10.
# certbot does not use pip, uv or uvx at runtime, so they are removed instead of patched.
FROM certbot/certbot:v5.12.1@sha256:413b8d8eecba42541b89c2e0fa9bcc858ac110447371a7f4fd79b789283344dc
RUN apk upgrade --no-cache \
 && python3 -m pip uninstall --yes pip \
 && rm -f /usr/local/bin/uv /usr/local/bin/uvx /tmp/uv-*.lock
