const path = require("node:path");

// Tailwind resolves `content` globs against process.cwd(), and Vite/PostCSS run
// with cwd = packages/renderer. Anchor the globs to this config file so the
// build finds the same sources no matter who invokes it.
const from = (p) => path.join(__dirname, p);

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    from("packages/renderer/index.html"),
    from("packages/renderer/internal.html"),
    from("packages/renderer/src/**/*.{ts,tsx}"),
    from("packages/shared/src/**/*.{ts,tsx}"),
  ],
  theme: {
    extend: {
      // NOTE: the spacing scale is deliberately NOT overridden here.
      //
      // It used to be replaced with an 8pt grid (`9` = 72px). Every height in
      // the codebase was written against Tailwind's default 4pt scale, so the
      // override silently doubled every `h-*`, `p-*` and `gap-*` in the app -
      // which is why inputs and the omnibox rendered roughly twice the size
      // anyone reading the markup would expect. Defaults are 0.25rem steps;
      // anything that genuinely needs an exact pixel size uses an arbitrary
      // value such as `h-[42px]`.
      fontFamily: {
        sans: ["var(--nx-font-sans)"],
        mono: ["var(--nx-font-mono)"],
      },
      colors: {
        bg: "rgb(var(--nx-bg) / <alpha-value>)",
        surface: "rgb(var(--nx-surface) / <alpha-value>)",
        "surface-2": "rgb(var(--nx-surface-2) / <alpha-value>)",
        border: "rgb(var(--nx-border) / <alpha-value>)",
        fg: "rgb(var(--nx-fg) / <alpha-value>)",
        "fg-muted": "rgb(var(--nx-fg-muted) / <alpha-value>)",
        accent: "rgb(var(--nx-accent) / <alpha-value>)",
        "accent-2": "rgb(var(--nx-accent-2) / <alpha-value>)",
        success: "rgb(var(--nx-success) / <alpha-value>)",
        warning: "rgb(var(--nx-warning) / <alpha-value>)",
        danger: "rgb(var(--nx-danger) / <alpha-value>)",
      },
      borderRadius: {
        sm: "var(--nx-radius-sm)",
        md: "var(--nx-radius-md)",
        lg: "var(--nx-radius-lg)",
        xl: "var(--nx-radius-xl)",
      },
      boxShadow: {
        sm: "var(--nx-shadow-sm)",
        md: "var(--nx-shadow-md)",
        lg: "var(--nx-shadow-lg)",
        glow: "var(--nx-shadow-glow)",
      },
      transitionTimingFunction: {
        snappy: "var(--nx-ease-snappy)",
        bouncy: "var(--nx-ease-bouncy)",
        smooth: "var(--nx-ease-smooth)",
      },
    },
  },
  plugins: [],
};