FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
# OS security fixes published after the base image was built (image scan blocks on fixable HIGH/CRITICAL)
RUN apk upgrade --no-cache
COPY --from=build /app/dist /usr/share/nginx/html
