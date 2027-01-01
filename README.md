# Nexus

A local-first Chromium browser built on Electron, with Google accounts, deep
theming, VPN/tunnel controls, an encrypted password vault, and a set of internal
pages (history, bookmarks, downloads, settings, security, workspaces).

Nexus keeps its data on your machine: browsing history, bookmarks, downloads,
and credentials live in a local SQLite database, and secrets are sealed with
AES-256-GCM.

For headless work that never needs an interactive tab — bookmark previews and
thumbnails for sleeping tabs — Nexus can optionally use the
[Blood Browser](https://github.com/context-dot-dev/blood-browser) engine
behind a hardened, opt-in wrapper (`npm run fetch:blood` installs the pinned,
checksum-verified build). Interactive browsing, sign-in, and the vault stay
on Chromium's sandboxed renderer; see `docs/BLOOD-ENGINE.md` for the
assessment and the rules.

---

## Requirements

- Node.js 20 or newer
- npm 10 or newer
- Windows, macOS, or Linux for development

Native modules (`better-sqlite3`) are rebuilt for Electron during `npm install`
via `electron-builder install-app-deps`.

---

## Getting started

```bash
npm install
npm run build
npm start
```

`npm start` launches the built Electron app in its own process group and
returns immediately. For a live-reload development loop:

```bash
npm run dev
```

It runs the main-process esbuild watcher and the renderer Vite server
concurrently.

---

## Repository layout

```
nexus-browser-embed/
├── packages/
│   ├── main/       Electron main process: windows, tabs, IPC handlers, services
│   ├── preload/    contextBridge API exposed to renderers (window.nexus)
│   ├── renderer/   React UI: browser chrome and internal pages
│   └── shared/     Types, zod schemas and pure utilities shared by all three
├── scripts/        Build, brand, screenshot and verification tooling
├── resources/      Runtime assets (brand art, mods, sounds, themes)
├── build/          electron-builder configuration and packaging assets
├── tests/
│   ├── unit/       Vitest suites (main/preload/shared/renderer helpers)
│   └── e2e/        Playwright smoke specs against the packaged app
├── docs/           Architecture, settings, VPN, backend and brand notes
└── dist/           Build output (main bundle, renderer bundle, preload)
```

The main process is bundled to `dist/main/index.cjs` with esbuild; the renderer
is built by Vite; the preload script is bundled separately and loaded with
`contextIsolation`. The renderer never talks to Node directly - every capability
goes through the typed `window.nexus` API defined in `packages/preload/src/api.ts`
and described in `packages/shared/src/types/nexus-api.ts`.

---

## Scripts

| Script | What it does |
| --- | --- |
| `npm start` | Launch the built app (own process group, returns immediately) |
| `npm run dev` | Watch main + Vite renderer with hot reload |
| `npm run build` | Full build: brand assets, main, preload, shared, renderer, integrity manifest |
| `npm run typecheck` | TypeScript across all four packages |
| `npm run lint` | ESLint with zero warnings allowed |
| `npm test` | Vitest unit suites |
| `npm run test:e2e` | Playwright smoke suite |
| `npm run package` | Build and stage an unpacked app with electron-builder |
| `npm run make` | Build installers for the current platform |
| `npm run audit:features` | Check the feature inventory against the source |

---

## Configuration

Settings are stored through the main process and read by the renderer via
`nexus.settings`. Some behaviour is set by environment variables:

| Variable | Used by |
| --- | --- |
| `NEXUS_GOOGLE_CLIENT_ID` | Google sign-in (accounts, sync) |
| `NEXUS_DEV` | Renderer sourcemaps in development |
| `NEXUS_DEV_SERVER` | Load the renderer from the Vite dev server |
| `NEXUS_E2E` | Test-mode flags for the Playwright suite |

The optional update/sync backend is configured in Settings, not by an
environment variable. See `docs/SETTINGS.md` for which settings are enforced
where, and `docs/BACKEND.md` and `docs/FIREBASE.md` for the hosted pieces.

---

## Testing

Unit tests run in a Node environment with Vitest:

```bash
npm test
```

They cover the main-process services and policies (sessions, download policy,
clear-on-exit, vault backups, IPC trust, auto-lock, tab order, renderer budget),
the preload event bridge, and shared utilities (URL handling, ids, dates,
formatting). The Playwright suite drives the real app:

```bash
npm run test:e2e
```

---

## Documentation

| File | Contents |
| --- | --- |
| `docs/BRAND.md` | Brand system, palettes and artwork |
| `docs/SETTINGS.md` | Which settings are enforced, where, and their limits |
| `docs/VPN.md` | Tunnel, kill switch and split tunnelling |
| `docs/BLOOD-ENGINE.md` | Blood headless engine: assessment, containment rules, residual risks |
| `docs/BACKEND.md` | Optional sync backend |
| `docs/FIREBASE.md` | Firebase project and hosting |
| `docs/FEATURE-INVENTORY.md` | Feature surface summary |

---

## Contributing

- TypeScript everywhere, `strict` on; `npm run typecheck` and `npm run lint`
  must be clean.
- New behaviour needs a test. Pure logic belongs in `packages/shared` or a
  `lib/` module so it can be tested without a DOM.
- One logical change per commit; the commit message explains why, not just what.

---

## Licence

MIT - see `LICENSE`.
