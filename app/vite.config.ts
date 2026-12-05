import { defineConfig } from "vite";
import { resolve } from "path";

// Multi-page build: every game is its own page with its own entry, sharing only the SDK.
export default defineConfig({
  root: __dirname,
  server: { host: true, fs: { allow: [resolve(__dirname, "..")] } },
  build: {
    outDir: "dist",
    rollupOptions: {
      input: {
        index: resolve(__dirname, "index.html"),
        mine: resolve(__dirname, "mine.html"),
        forge: resolve(__dirname, "forge.html"),
        battle: resolve(__dirname, "battle.html"),
        td: resolve(__dirname, "td.html"),
        dashboard: resolve(__dirname, "dashboard.html"),
        market: resolve(__dirname, "market.html"),
      },
    },
  },
});
