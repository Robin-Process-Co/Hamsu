FROM node:20-alpine AS build
WORKDIR /app
COPY package.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/shared/tsconfig.json ./packages/shared/
COPY packages/shared/src ./packages/shared/src
COPY services/audit-service/package.json ./services/audit-service/
COPY services/audit-service/tsconfig.json ./services/audit-service/
COPY services/audit-service/src ./services/audit-service/src
RUN npm install -w @hamsu/shared -w @hamsu/audit-service
RUN npm run build -w @hamsu/shared && npm run build -w @hamsu/audit-service

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/services/audit-service
EXPOSE 3006
CMD ["node", "dist/main.js"]
