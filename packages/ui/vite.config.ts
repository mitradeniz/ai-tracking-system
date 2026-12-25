import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    // A file with an address of its own, which changes with what is in it: after an update no window shows an old copy.
    assetsInlineLimit: (file) => (file.endsWith("logo.svg") ? false : undefined),
  },
  server: {
    port: 5317,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4317",
        changeOrigin: true,
      },
    },
  },
});
