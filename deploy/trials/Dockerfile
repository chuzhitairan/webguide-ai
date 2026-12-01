ARG NODE_IMAGE=node:24.22.3-bookworm-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY apps/extension/package.json ./apps/extension/
RUN npm ci --workspace @webguide/api --include-workspace-root
COPY apps/api/src ./apps/api/src
RUN npm run build:api && npm prune --omit=dev --workspace @webguide/api

FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/api/package.json ./apps/api/
COPY --from=build /app/apps/api/dist ./apps/api/dist
RUN install -d -o node -g node -m 0750 /data
USER node
CMD ["node", "apps/api/dist/server.js"]
