import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    globals: false,
    reporters: ["default"],
    /*
     * The id test runs 20,000 iterations of three assertions to prove a
     * property rather than spot-check it. That is minutes of `expect` calls on
     * a slow machine and seconds on a fast one, so the default 5 s limit is a
     * machine-speed test rather than a correctness one.
     */
    testTimeout: 120_000,
  },
  resolve: {
    alias: {
      "@nexus/shared": path.resolve(__dirname, "../../packages/shared/src"),
    },
  },
});