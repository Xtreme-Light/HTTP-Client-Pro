import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

const backendUrl = process.env.BACKEND_URL ?? 'http://localhost:8080';
const isTauri = !!process.env.TAURI_ENV_PLATFORM;

// Tauri dev mode: use fixed port, enable strictPort so tauri.conf.json devUrl works
const serverConfig = isTauri
  ? {
      port: 5173,
      strictPort: true,
      // Tauri 模式下不 proxy — 前端通过 IPC 调 Rust，不走 HTTP
    }
  : {
      proxy: {
        '/healthz': { target: backendUrl, changeOrigin: true },
        '/execute': { target: backendUrl, changeOrigin: true },
        '/sse/execute': { target: backendUrl, changeOrigin: true, ws: false },
        '/openapi.json': { target: backendUrl, changeOrigin: true },
        '/docs': { target: backendUrl, changeOrigin: true },
      },
    };

export default defineConfig({
  plugins: [vue()],
  // Tauri 使用相对路径加载资源
  base: isTauri ? './' : '/',
  server: serverConfig,
  // 防止 Vite 缓存干扰 Tauri 的热重载
  clearScreen: false,
  // 显式声明 Tauri 相关依赖，冷启动时一次性预构建，
  // 避免运行中发现新依赖触发 reload 导致 webview 白屏
  optimizeDeps: {
    include: [
      '@tauri-apps/api/core',
      '@tauri-apps/api/window',
      '@tauri-apps/api/webviewWindow',
      '@tauri-apps/api/app',
      '@tauri-apps/api/event',
      '@tauri-apps/plugin-dialog',
    ],
  },
  test: {
    projects: [
      {
        // 内联项目默认不加载这份配置文件，也就拿不到上面的 vue() 插件；extends: true 表示「在根配置的基础上」
        extends: true,
        test: {
          // 单元测试、静态规则、运行时审计：happy-dom，没有布局引擎但快
          name: 'unit',
          environment: 'happy-dom',
          globals: true,
          include: ['src/**/*.test.ts'],
          exclude: ['**/node_modules/**', '**/dist/**', 'src/**/*.browser.test.ts'],
          // Vitest 默认把 .css 请求替换成空串（含 ?raw）；这里放行需要读源码做静态检查的样式表
          css: { include: [/styles\/global\.css/] },
        },
      },
      {
        // 浏览器项目不 extends 根配置（只补上 vue 插件）：根配置里预构建的 Tauri 依赖
        // 在浏览器测试服务里会被重复改写（__vite__injectQuery 重复声明），而界面规则用不到它们
        plugins: [vue()],
        test: {
          // 浏览器规则：真实 Chrome，有布局引擎，才能量元素有没有重叠、溢出、被挡住
          name: 'ui',
          globals: true,
          include: ['src/**/*.browser.test.ts'],
          provider: 'playwright',
          browser: {
            enabled: true,
            headless: true,
            // 失败截图会写进 src/__screenshots__/；界面问题用文字描述得更准，不留图
            screenshotFailures: false,
            // 用机器上装好的 Chrome（UI_BROWSER_CHANNEL 可换，例如 chrome-beta）；不下载浏览器
            provider: playwright({
              launchOptions: { channel: process.env.UI_BROWSER_CHANNEL ?? 'chrome' },
              contextOptions: { viewport: { width: 1200, height: 800 } },
            }),
            instances: [{ browser: 'chromium' }],
            viewport: { width: 1200, height: 800 },
          },
        },
      },
    ],
  },
});
