# Hardened Redis: official 7.4.12 + Alpine package upgrades (D-132), as for the edge nginx.
# Redis itself is not an Alpine package here, so the upgrade leaves it alone; the build checks that.
FROM redis:7.4.12-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe
RUN apk upgrade --no-cache && redis-server --version | grep -qF 'v=7.4.12 '
