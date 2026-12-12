FROM node:20-alpine AS build
WORKDIR /app
COPY admin/package.json admin/package-lock.json* ./
RUN npm install
COPY admin/ ./
RUN npm run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3100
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
COPY scripts/admin-recover.mjs ./scripts/admin-recover.mjs
EXPOSE 3100
CMD ["node", "server.js"]
