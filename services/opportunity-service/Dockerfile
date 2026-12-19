FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm \
    /usr/local/bin/npm \
    /usr/local/bin/npx \
    /usr/local/bin/corepack
WORKDIR /app
COPY package.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/shared/tsconfig.json ./packages/shared/
COPY packages/shared/src ./packages/shared/src
COPY services/opportunity-service/package.json ./services/opportunity-service/
COPY services/opportunity-service/tsconfig.json ./services/opportunity-service/
COPY services/opportunity-service/src ./services/opportunity-service/src
RUN npm install -w @hamsu/shared -w @hamsu/opportunity-service
RUN npm run build -w @hamsu/shared && npm run build -w @hamsu/opportunity-service

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm \
    /usr/local/bin/npm \
    /usr/local/bin/npx \
    /usr/local/bin/corepack
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/services/opportunity-service
EXPOSE 3002
CMD ["node", "dist/main.js"]

