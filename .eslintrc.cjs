/* eslint-env node */
module.exports = {
  root: true,
  env: {
    es2022: true,
    browser: true,
    node: true,
  },
  parser: "@typescript-eslint/parser",
  parserOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
    ecmaFeatures: { jsx: true },
    tsconfigRootDir: __dirname,
    project: [
      "./packages/*/tsconfig.json",
    ],
  },
  plugins: [
    "@typescript-eslint",
    "import",
    "react",
    "react-hooks",
  ],
  extends: [
    "eslint:recommended",
    "plugin:@typescript-eslint/recommended",
    "plugin:@typescript-eslint/recommended-requiring-type-checking",
    "plugin:react/recommended",
    "plugin:react-hooks/recommended",
    "plugin:import/recommended",
    /*
      NOT "plugin:import/typescript".

      That preset requires `eslint-import-resolver-typescript`, which is not
      installed. Asking for it anyway made every single file in the repo fail
      with "Resolve error: typescript with invalid interface loaded as
      resolver" - so `npm run lint` reported hundreds of errors that had
      nothing to do with the code, and nobody could tell a real problem from
      the noise.

      The node resolver below resolves the same relative imports.
    */
  ],
  settings: {
    react: { version: "18.2" },
    "import/resolver": {
      node: true,
    },
  },
  overrides: [
    {
      /*
        The scripts folder is plain ESM JavaScript. It is not in any of the
        package tsconfigs, so the typed rules could not parse it and every
        script file was reported as a parsing error.
      */
      files: ["scripts/**/*.mjs"],
      parserOptions: { project: null },
      extends: ["plugin:@typescript-eslint/disable-type-checked"],
    },
    {
      /*
        The main process deliberately uses lazy `require()` calls.

        Several modules import each other in a cycle - the window manager and
        the power service, the request policy and the services it consults.
        A static import at the top of the file resolves the cycle differently
        depending on which module loaded first, which produced real bugs.
        The lazy require breaks the cycle deterministically.
      */
      files: ["packages/main/src/**/*.ts"],
      rules: {
        "@typescript-eslint/no-var-requires": "off",
        "@typescript-eslint/no-require-imports": "off",
      },
    },
  ],
  rules: {
    /*
      console.log is allowed.

      The main process logs to stderr as well as to the rotating diagnostics
      file, and a browser that cannot say what it is doing is a browser that
      cannot be supported. `no-console` with a deny-list of `log` was
      reporting a hundred findings that were all deliberate.
    */
    "no-console": "off",
    "@typescript-eslint/no-unused-vars": [
      "error",
      { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
    ],
    /*
      `typeof import("...")` is allowed.

      It is how a lazily-required module is given its type without a static
      import at the top of the file, which is what the main process uses to
      break its import cycles. The rule's default forbids exactly this
      pattern, so it was reporting fifty-three findings that were all
      deliberate.
    */
    "@typescript-eslint/consistent-type-imports": [
      "error",
      { disallowTypeAnnotations: false },
    ],
    "@typescript-eslint/no-misused-promises": [
      "error",
      { checksVoidReturn: false },
    ],
    "react/react-in-jsx-scope": "off",
    "react/prop-types": "off",
    "import/no-unresolved": "off",
  },
  ignorePatterns: [
    "dist/",
    "node_modules/",
    "*.config.js",
    "*.config.ts",
    "*.cjs",
  ],
};
