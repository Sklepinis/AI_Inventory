FROM node:22-alpine AS build
WORKDIR /app
# exact versions from the lock file (the barcode decoder's code and WebAssembly must match)
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
