# Control-tower web app: build with Node, serve with nginx (SPA fallback + /api reverse proxy incl. WebSocket).
# Build context is ./web; ./infra/web is passed as the named context "webinfra" (docker-compose.yml).
FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_API_BASE=/api/v1
ARG VITE_MAP_STYLE_URL=https://tiles.openfreemap.org/styles/liberty
ENV VITE_API_BASE=$VITE_API_BASE VITE_MAP_STYLE_URL=$VITE_MAP_STYLE_URL
RUN npm run build

FROM nginx:1.27-alpine
COPY --from=build /src/dist /usr/share/nginx/html
COPY --from=webinfra nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
