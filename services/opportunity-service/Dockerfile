FROM node:20-alpine AS build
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

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/services/opportunity-service
EXPOSE 3002
CMD ["node", "dist/main.js"]
