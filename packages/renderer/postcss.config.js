import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Vite runs with root = packages/renderer, so Tailwind would otherwise look for
 * a config in this folder. Point it at the single shared config instead of
 * duplicating the design tokens.
 */
export default {
  plugins: {
    tailwindcss: {
      config: path.resolve(here, "../../tailwind.config.js"),
    },
    autoprefixer: {},
  },
};