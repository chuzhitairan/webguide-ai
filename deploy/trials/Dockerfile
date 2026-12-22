# 后端 API 服务的生产 Docker 镜像构建清单（采用“多阶段构建”，同时供 API 和后台 Worker 容器复用）。
# 构建上下文为仓库根目录，执行方式见 deploy/trials/README.md。

# 可通过 --build-arg NODE_IMAGE=... 替换镜像源，默认固定为项目锁定的 Node 24 LTS 精简 Linux 镜像。
ARG NODE_IMAGE=node:24.22.3-bookworm-slim

# ==================== 第一阶段：构建车间（AS build） ====================
# 在此阶段安装包括 TypeScript 编译器在内的开发依赖，把 .ts 源码编译成 dist/*.js。
# 这一阶段产生的多余工具不会进入最终上线镜像，避免镜像臃肿和扩大攻击面。
FROM ${NODE_IMAGE} AS build
WORKDIR /app

# 先只复制 package*.json 和根 tsconfig 再装依赖：
# 利用 Docker 分层缓存机制，只要依赖清单没变，改业务代码时无需重新下载 node_modules。
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY apps/extension/package.json ./apps/extension/
COPY apps/console/package.json ./apps/console/
COPY packages/shared/package.json ./packages/shared/
COPY packages/model-client/package.json ./packages/model-client/

# 用 npm ci 严格按锁文件安装构建 @webguide/api 所需的全部依赖（含 devDependencies）。
RUN npm ci --workspace @webguide/api --include-workspace-root

# 复制后端与共享包源码并编译输出 dist/（build:api 会按项目引用先编 packages 再编 apps/api）。
COPY apps/api/src ./apps/api/src
COPY packages/ ./packages/
RUN npm run build:api

# ==================== 第二阶段：生产运行镜像（精装成品） ====================
# 重新从干净的基础镜像出发，只带走“运行程序必需的最少文件”。
FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app

# 复制工作区清单（含静态预置经验文件 experience-catalog.json），供 npm 还原 workspace 软链接。
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/extension/package.json ./apps/extension/
COPY apps/console/package.json ./apps/console/
COPY packages/shared/package.json packages/shared/experience-catalog.json ./packages/shared/
COPY packages/model-client/package.json ./packages/model-client/

# 仅安装生产运行依赖（--omit=dev 会跳过 TypeScript、Vitest、Playwright 等开发和测试工具）。
RUN npm ci --omit=dev --workspace @webguide/api

# 只从第一阶段搬运编译好的 JavaScript 产物，不带走任何 .ts 源码和编译器。
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/model-client/dist ./packages/model-client/dist

# 提前建好旧版 SQLite 数据挂载目录并授权给普通账号 node，最小权限原则：禁止以 root 运行服务。
RUN install -d -o node -g node -m 0750 /data
USER node

# 默认启动 HTTP API 服务；后台 Worker 容器会复用同一镜像并将此命令覆盖为 governance/worker.js。
CMD ["node", "apps/api/dist/server.js"]
