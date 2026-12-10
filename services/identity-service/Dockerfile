FROM node:20-alpine AS build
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

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/services/identity-service
EXPOSE 3001
CMD ["node", "dist/main.js"]
