# Hardened Node 26 runtime base (D-132).
# Removes bundled npm (and its vulnerable transitive tar) from production images;
# application images only need the Node runtime.
FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm \
    /usr/local/bin/npm \
    /usr/local/bin/npx \
    /usr/local/bin/corepack
