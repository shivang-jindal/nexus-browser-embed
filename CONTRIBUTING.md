# Contributing to Nexus

Nexus is a local-first Chromium browser built on Electron: a TypeScript
monorepo with `packages/main`, `packages/preload`, `packages/shared` and a React
renderer in `packages/renderer`.

## Setup

- Node.js >= 20 and npm
- `npm install`
- `npm run dev` - main process and renderer together
- If native modules fail, `npm run rebuild:native`

## Checks

- `npm test` - unit tests (Vitest)
- `npm run test:e2e` - end-to-end tests (Playwright)
- `npm run typecheck` - TypeScript across all packages
- `npm run lint` - ESLint with zero warnings allowed
- `npm run build` - full production build

Run the ones that apply to your change; a pull request should not lower the
baseline of any of them.

## Style

- TypeScript everywhere, strict; match the surrounding naming and structure
- Keep renderer code behind the preload bridge - no Node access in the renderer
- Treat everything fetched from the web as untrusted
- Never commit secrets, signing keys, or user profile data

## Proposing changes

1. Open an issue describing the bug or the feature.
2. Branch from `main` and keep the change focused.
3. Add tests under `tests/` where it makes sense.
4. Open a pull request with the template and link the issue.

## Sign-off

Sign off your commits (`git commit -s`) to certify you wrote the change or have
the right to submit it, per the Developer Certificate of Origin 1.1.
Contributions are accepted under the repository's LICENSE.
