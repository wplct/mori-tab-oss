import { defineConfig } from "vite";
// 浏览器单页直接打包客户端组件，无需保留 React 服务端边界指令。
export default defineConfig({
  build: {
    rolldownOptions: {
      onwarn(warning, warn) {
        if (
          warning.code === "MODULE_LEVEL_DIRECTIVE" &&
          warning.message.includes("use client")
        )
          return;
        warn(warning);
      },
    },
  },
  server: { proxy: { "/api": "http://127.0.0.1:18276" } },
});
