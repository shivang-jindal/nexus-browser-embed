# Security Policy

## Supported versions

Only the latest release on `main` is supported with security fixes.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub Security Advisories:

1. Open https://github.com/shivang-jindal/nexus-browser-embed/security/advisories
2. Click **Report a vulnerability**
3. Include affected version/commit, impact, and reproduction steps

You should get an acknowledgement within a few days. Please give us time to
release a fix before publishing details.

## What never to post publicly

- Signing keys, API tokens, or `.env` contents
- The contents of a user's SQLite profile (history, bookmarks, downloads)
- Saved passwords or anything from the encrypted vault
- Working exploit details before a fix is available

If a secret is exposed in an issue or commit, rotate it immediately.

## Scope

In scope: renderer/preload isolation, IPC validation, navigation and
`webContents` hardening, permission handling, the password vault and its
AES-256-GCM sealing, extension and addon loading, tunnel/VPN controls, the
auto-update path, and the opt-in Blood headless engine (its URL policy,
argument allowlist, environment scrubbing, and pinned-binary verification —
see `docs/BLOOD-ENGINE.md`). Out of scope: attacks that require an
already-compromised machine, vulnerabilities in upstream Chromium that are
reported to Google, and vulnerabilities in Blood Browser itself, which are
reported upstream through its private vulnerability reporting
(https://github.com/context-dot-dev/blood-browser/security) — Nexus pins a
verified build and never silently upgrades it.
