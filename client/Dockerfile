FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/

RUN npm ci --workspace=@smart-inventory/shared --workspace=@smart-inventory/client

COPY shared ./shared
COPY client ./client

RUN npm run build --workspace=@smart-inventory/shared && npm run build --workspace=@smart-inventory/client

FROM nginx:1.27-alpine
COPY client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/client/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]

