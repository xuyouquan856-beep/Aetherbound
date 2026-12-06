import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import { resolve } from "node:path";

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: {
      index: resolve("src/main/index.ts"),
      "backup-task": resolve("src/main/backup-task.ts"),
      "legacy-publication-task": resolve("src/main/legacy-publication-task.ts"),
      "reader-compute-task": resolve("src/main/reader-compute-task.ts"),
    } } },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ["zod"] })],
    build: {
      rollupOptions: {
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    plugins: [react()],
    build: { rollupOptions: { input: {
      index: resolve("src/renderer/index.html"),
      epubRunner: resolve("src/renderer/epub-runner.html"),
    } } },
  },
});
