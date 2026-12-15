// @ts-check

/**
 * electron-builder configuration.
 *
 * Layout note: main + preload are bundled by esbuild into <root>/dist, and the
 * renderer is bundled by Vite into <root>/dist/renderer. Everything under dist/
 * therefore has to be shipped as-is.
 *
 * @type {import("electron-builder").Configuration}
 */
module.exports = {
  appId: "com.nexus.browser",
  productName: "Nexus",
  copyright: "Copyright (c) Nexus",
  /*
    Update feed domain. This is the SAME default the app exposes in Settings →
    Backend (see DEFAULT_SETTINGS.backendDomain). electron-builder writes the
    feed metadata (latest.yml) that the app's opt-in update check reads from
    `${url}latest.yml`. Point this at your own host when you deploy a backend;
    no request is made by the running app unless the user opts in.
  */
  publish: {
    provider: "generic",
    url: "https://api.nexusbrowser.dev/updates/",
  },
  directories: {
    output: "release",
    buildResources: "build",
  },
  files: [
    "dist/**/*",
    "resources/**/*",
    "package.json",
    "!**/*.map",
  ],
  extraResources: [
    // resources/ is referenced at runtime via process.resourcesPath so that
    // theme packs / mods stay writable and separable from the asar archive.
    { from: "resources", to: "resources", filter: ["**/*"] },
  ],
  asar: true,
  /*
    The icon.

    electron-builder wants a 512x512 PNG for Windows and a 1024x1024 one for
    macOS; it will upscale or downscale as needed. The file is generated from
    resources/brand/nexus-icon.svg by `npm run brand:render`, so the mark
    has exactly one source.
  */
  icon: "resources/icon.png",
  // better-sqlite3 is a native .node addon and cannot live inside asar.
  asarUnpack: ["**/node_modules/better-sqlite3/**"],
  npmRebuild: true,
  electronLanguages: ["en-US"],
  win: {
    target: [
      { target: "nsis", arch: ["x64"] },
      { target: "zip", arch: ["x64"] },
    ],
    artifactName: "${productName}-${version}-${arch}.${ext}",
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: "Nexus",
  },
  mac: {
    target: [{ target: "dmg", arch: ["x64", "arm64"] }],
    category: "public.app-category.productivity",
    artifactName: "${productName}-${version}-${arch}.${ext}",
  },
  linux: {
    target: ["AppImage", "deb"],
    category: "Network;WebBrowser",
    artifactName: "${productName}-${version}-${arch}.${ext}",
  },
};