import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  // Dev proxy target: VITE_API_TARGET (shell env or .env), default the local studio.
  const target = process.env.VITE_API_TARGET || env.VITE_API_TARGET || "http://127.0.0.1:8000";
  return {
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      port: 5173,
      proxy: {
        // Same-origin from the browser's point of view, so the install-token bootstrap works in dev.
        "/api": { target, changeOrigin: false },
      },
    },
    build: {
      target: "es2022",
      sourcemap: false,
    },
  };
});
