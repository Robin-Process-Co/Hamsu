FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS nodetool
FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS build
# OS packages are upgraded. The pinned Node toolchain is copied back because
# apk upgrade can remove /usr/local/bin/npm from this image.
RUN apk upgrade --no-cache
COPY --from=nodetool /usr/local /usr/local
WORKDIR /app
COPY admin/package.json admin/package-lock.json* ./
RUN npm install
COPY admin/ ./
RUN npm run build

FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm \
    /usr/local/bin/npm \
    /usr/local/bin/npx \
    /usr/local/bin/corepack
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3100
# Docker sets HOSTNAME to the container id; Next standalone would bind that single
# interface IP. With dual networks (frontend-net + backend-net), DNS often returns
# the other IP first and edge-proxy gets connection refused — listen on all interfaces.
ENV HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# pg is required at runtime for Admin DB sessions (standalone tracing may omit it).
COPY --from=build /app/node_modules/pg /app/node_modules/pg
COPY --from=build /app/node_modules/pg-cloudflare /app/node_modules/pg-cloudflare
COPY --from=build /app/node_modules/pg-connection-string /app/node_modules/pg-connection-string
COPY --from=build /app/node_modules/pg-int8 /app/node_modules/pg-int8
COPY --from=build /app/node_modules/pg-pool /app/node_modules/pg-pool
COPY --from=build /app/node_modules/pg-protocol /app/node_modules/pg-protocol
COPY --from=build /app/node_modules/pg-types /app/node_modules/pg-types
COPY --from=build /app/node_modules/pgpass /app/node_modules/pgpass
COPY --from=build /app/node_modules/postgres-array /app/node_modules/postgres-array
COPY --from=build /app/node_modules/postgres-bytea /app/node_modules/postgres-bytea
COPY --from=build /app/node_modules/postgres-date /app/node_modules/postgres-date
COPY --from=build /app/node_modules/postgres-interval /app/node_modules/postgres-interval
COPY --from=build /app/node_modules/split2 /app/node_modules/split2
COPY --from=build /app/node_modules/xtend /app/node_modules/xtend
# SMTP test-email transport (D-128 controlled test send).
COPY --from=build /app/node_modules/nodemailer /app/node_modules/nodemailer
COPY scripts/admin-recover.mjs ./scripts/admin-recover.mjs
EXPOSE 3100
CMD ["node", "server.js"]
