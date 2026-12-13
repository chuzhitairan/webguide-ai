ARG NODE_IMAGE=node:24.22.3-bookworm-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY apps/extension/package.json ./apps/extension/
COPY apps/console/package.json ./apps/console/
COPY packages/shared/package.json ./packages/shared/
COPY packages/model-client/package.json ./packages/model-client/
RUN npm ci --workspace @webguide/api --include-workspace-root
COPY apps/api/src ./apps/api/src
COPY packages/ ./packages/
RUN npm run build:api

FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/extension/package.json ./apps/extension/
COPY apps/console/package.json ./apps/console/
COPY packages/shared/package.json packages/shared/experience-catalog.json ./packages/shared/
COPY packages/model-client/package.json ./packages/model-client/
# 在新的阶段只安装服务运行需要的依赖，构建和测试工具留在上一个阶段。
RUN npm ci --omit=dev --workspace @webguide/api
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/model-client/dist ./packages/model-client/dist
RUN install -d -o node -g node -m 0750 /data
USER node
CMD ["node", "apps/api/dist/server.js"]
