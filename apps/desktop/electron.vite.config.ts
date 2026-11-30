import { defineConfig } from "electron-vite";

// Only the main process is built here; the UI is the Expo web app (apps/mobile).
export default defineConfig({
  main: {},
  // The window is sandboxed, and sandboxed preloads must be CommonJS: an ES-module
  // preload fails to load, and the UI then has no desktop bridge (notifications, lock).
  preload: {
    build: {
      rollupOptions: {
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
});
