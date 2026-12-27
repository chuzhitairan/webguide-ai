// 控制台作为子路径 SPA 部署在 /console/ 下，需将 Vite 静态资源基础前缀设为 /console/。
import { defineConfig } from 'vite';

export default defineConfig({ base: '/console/' });
