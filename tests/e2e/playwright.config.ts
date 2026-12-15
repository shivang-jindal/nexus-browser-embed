import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests drive the real Electron app via Playwright's Electron support.
 * The app must be built first (`npm run build`) because _electron.launch()
 * cannot run against an unbundled esbuild graph.
 */
export default defineConfig({
  testDir: "./specs",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  // One worker: each launch spawns a real browser process, and parallel
  // launches contend for the single-instance lock.
  workers: 1,
  // Keep artifacts tiny - these tests launch repeatedly and traces/screenshot
  // captures add up quickly on a constrained disk.
  reporter: [["list"]],
  use: {
    trace: "off",
    screenshot: "off",
    video: "off",
  },
});