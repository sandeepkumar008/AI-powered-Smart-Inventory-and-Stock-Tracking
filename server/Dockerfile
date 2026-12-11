FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/

RUN npm ci --workspace=@smart-inventory/shared --workspace=@smart-inventory/server

COPY shared ./shared
COPY server ./server

RUN npm run build --workspace=@smart-inventory/shared && npm run build --workspace=@smart-inventory/server

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/

RUN npm ci --omit=dev --workspace=@smart-inventory/shared --workspace=@smart-inventory/server

COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/server/dist ./server/dist

EXPOSE 4000
CMD ["node", "server/dist/index.js"]

