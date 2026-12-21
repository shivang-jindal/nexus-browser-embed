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
AES-256-GCM sealing, extension and addon loading, tunnel/VPN controls, and the
auto-update path. Out of scope: attacks that require an already-compromised
machine, or vulnerabilities in upstream Chromium that are reported to Google.
