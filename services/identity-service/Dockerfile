FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS build
RUN apk upgrade --no-cache
WORKDIR /app
COPY package.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/shared/tsconfig.json ./packages/shared/
COPY packages/shared/src ./packages/shared/src
COPY services/identity-service/package.json ./services/identity-service/
COPY services/identity-service/tsconfig.json ./services/identity-service/
COPY services/identity-service/src ./services/identity-service/src
COPY services/identity-service/flyway ./services/identity-service/flyway
RUN npm install -w @hamsu/shared -w @hamsu/identity-service
RUN npm run build -w @hamsu/shared && npm run build -w @hamsu/identity-service

FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e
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
