FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
RUN apk upgrade --no-cache
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/shared/tsconfig.json ./packages/shared/
COPY packages/shared/src ./packages/shared/src
COPY services/identity-service/package.json ./services/identity-service/
COPY services/identity-service/tsconfig.json ./services/identity-service/
COPY services/identity-service/src ./services/identity-service/src
COPY services/identity-service/flyway ./services/identity-service/flyway
# The versions of package-lock.json, which CI tests and scans; a file that does not match it fails the build.
RUN npm ci -w @hamsu/shared -w @hamsu/identity-service
RUN npm run build -w @hamsu/shared && npm run build -w @hamsu/identity-service

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm \
    /usr/local/bin/npm \
    /usr/local/bin/npx \
    /usr/local/bin/corepack
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/services/identity-service
EXPOSE 3001
CMD ["node", "dist/main.js"]
