# This stage is used when running fast (base image)
FROM node:20-alpine AS base
WORKDIR /app
EXPOSE 80

# This stage is used to build the app
FROM node:20-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# This stage is used to publish the app to be copied to the final stage
FROM build AS publish
RUN npm prune --production

# This stage is used in production
FROM base AS final
WORKDIR /app
# Fonts for server-side SVG text rendering (sharp) used by the brand-template
# featured images. DejaVu covers Latin; Noto Bengali (best-effort) covers Bangla.
RUN apk add --no-cache fontconfig ttf-dejavu \
 && (apk add --no-cache font-noto-bengali font-noto || true) \
 && fc-cache -f
COPY --from=publish /src .
CMD ["npx", "next", "start", "-p", "80"]
