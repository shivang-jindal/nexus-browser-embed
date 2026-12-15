import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const entry = (name: string) => path.resolve(__dirname, name);

export default defineConfig({
  plugins: [react()],
  // Relative base so the same bundle works from file:// and from nexus://.
  base: "./",
  root: ".",
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: "../../dist/renderer",
    emptyOutDir: true,
    /**
     * Source maps are a development affordance, not a shipping artefact.
     *
     * `true` emitted full maps into dist/, which handed anyone who opened the
     * folder the original, unobfuscated TypeScript - making any effort at
     * protecting the code purely cosmetic. Production builds ship hidden maps
     * that are not written to disk at all.
     */
    sourcemap: process.env.NEXUS_DEV === "1" ? "inline" : false,
    minify: "esbuild",
    // Drop the readable identifier names that make reverse-engineering cheap.
    terserOptions: undefined,
    target: "chrome120",
    rollupOptions: {
      input: {
        // The chrome shell (tab strip, omnibox, sidebar).
        index: entry("index.html"),
        // Internal pages rendered inside a tab (new tab, settings, ...).
        internal: entry("internal.html"),
      },
    },
  },
  resolve: {
    alias: {
      "@nexus/shared": path.resolve(__dirname, "../shared/src"),
      "@": path.resolve(__dirname, "src"),
    },
  },
});