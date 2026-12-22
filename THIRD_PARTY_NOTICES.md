# 第三方开源组件说明

WebGuide AI 的核心运行依赖均采用宽松开源协议（MIT）。以下列出当前 `v0.0.12` 主要直接依赖的开源组件及其用途：

- **WXT**（0.21.5，MIT）：Chrome / Edge Manifest V3 浏览器扩展构建与打包框架。[许可证](https://github.com/wxt-dev/wxt/blob/main/LICENSE)
- **React / ReactDOM**（19.3.1，MIT）：扩展悬浮卡片/侧栏与观测控制台（`apps/console`）的前端界面库。[许可证](https://github.com/facebook/react/blob/main/LICENSE)
- **Driver.js**（1.12.1，MIT）：网页元素高亮框与引导气泡渲染层；何时显示、撤销和重新定位由扩展核心控制。[许可证](https://github.com/kamranahmedse/driver.js/blob/0163642dc532417ea401684bd26690e2f3283d63/license)
- **Vite**（8.3.8，MIT）：Web 控制台（`apps/console`）与 WXT 底层前端构建工具。[许可证](https://github.com/vitejs/vite/blob/main/LICENSE)
- **Fastify**（5.12.8，MIT）：后端经验治理、托管 AI 网关与控制台 HTTP 服务框架（间接使用 Ajv 做请求校验）。[许可证](https://github.com/fastify/fastify/blob/main/LICENSE) · [Ajv 许可证](https://github.com/ajv-validator/ajv/blob/v8.20.0/LICENSE)
- **mysql2**（3.26.6，MIT）：Node.js 连接 MySQL 8.4 的异步数据库驱动。[许可证](https://github.com/sidorares/node-mysql2/blob/master/License)
- **@redis/client**（6.4.0，MIT）：Node.js 连接 Redis 7.4 的官方客户端，用于目录缓存、Lua 限流与 Streams 队列。[许可证](https://github.com/redis/node-redis/blob/master/LICENSE)

全部直接与间接依赖的精确版本和校验摘要见根目录 [`package-lock.json`](package-lock.json)。早期固定教程原型的依赖记录可在快照查阅：[旧版依赖说明](https://github.com/chuzhitairan/webguide-ai/blob/52a1b0ebd678d3b9ff5da7e50d92ad8f0df02bf4/THIRD_PARTY_NOTICES.md) · [开源研究](research/README.md)。
