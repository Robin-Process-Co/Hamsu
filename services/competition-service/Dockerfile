FROM node:20-alpine AS build
WORKDIR /app
COPY package.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/shared/tsconfig.json ./packages/shared/
COPY packages/shared/src ./packages/shared/src
COPY services/competition-service/package.json ./services/competition-service/
COPY services/competition-service/tsconfig.json ./services/competition-service/
COPY services/competition-service/src ./services/competition-service/src
RUN npm install -w @hamsu/shared -w @hamsu/competition-service
RUN npm run build -w @hamsu/shared && npm run build -w @hamsu/competition-service

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/services/competition-service
EXPOSE 3003
CMD ["node", "dist/main.js"]
