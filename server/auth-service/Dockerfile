# Build stage: bundle the service into a single file so the runtime image
# carries no node_modules.
FROM node:24.21.0-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Runtime stage: distroless (no shell, no package manager), non-root.
FROM gcr.io/distroless/nodejs24-debian13
WORKDIR /app
COPY --from=build /app/dist/server.mjs /app/dist/server.mjs.map ./
ENV NODE_ENV=production
USER nonroot
EXPOSE 3000
# A small heap is plenty for one endpoint and keeps the VPS budget in check.
CMD ["--max-old-space-size=48", "--enable-source-maps", "server.mjs"]
