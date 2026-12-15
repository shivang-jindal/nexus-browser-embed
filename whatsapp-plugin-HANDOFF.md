# WhatsApp Plugin — Handoff Summary

**Bundle:** `@local/whatsapp` v0.5.1
**Status:** Official transport = proven working. Unofficial transport = experimental (unproven real pairing).

---

## 1. Transport selection

The plugin picks one transport at runtime:

1. `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` present → **OFFICIAL** (Meta Cloud API).
2. Else `ENABLE_UNOFFICIAL_WHATSAPP=true` **and** `unofficialAcknowledged: true` → **UNOFFICIAL** (WhatsApp Web).
3. Else → `NO_TRANSPORT`; `getStatus()` reports it, and only send calls raise.

Only the unofficial transport is marked experimental.

---

## 2. Config keys (row Config on the `whatsapp` plugin — not env vars)

| Key | Purpose | Default |
|---|---|---|
| `statePath` | Absolute path to the JSON state file. Enables persistence. | unset → memory only |
| `statusToken` | Bearer token required for `/whatsapp/status`. | unset → loopback-only |
| `unofficialModulePath` | Path to `.whatsapp-deps` (unofficial transport deps). | unset |
| `unofficialDataPath` | Session directory (LocalAuth). Reused to avoid re-scan. | unset |
| `unofficialChromePath` / `unofficialHeadless` | Puppeteer launch options. | unset |
| `unofficialAcknowledged` | Second gate for the unofficial transport. | `false` |
| `ALLOW_WEAK_WEBHOOK_SIGNING` | Dev-only fallback for webhook signing. | `false` |

Example:

```json
{ "statePath": "C:\\Users\\shiva\\.dsh\\whatsapp-state.json" }
```

---

## 3. Status document (`GET /whatsapp/status`)

| Field | Meaning |
|---|---|
| `transport` | `official` \| `unofficial` \| `none` |
| `credentialStore` | `{ available, mode }` — `harness-credential-store` or `environment-only` |
| `credentials.*.source` | Per-key: `store` or `environment` |
| `persisted` | `{ mode, path, saves }` — `json` once `statePath` is set, else `memory` |
| `authMode` | e.g. `loopback-only` |
| `experimental` | `true` only while the unofficial transport is active |
| `webhook` | `{ registered, signingKeySource, weakSigningEnabled }` |
| `session` | `{ state, paired, awaitingQr, dataPath, lastQrAt, readyAt }` — no QR payload exposed |

---

## 4. Security posture

- **Secrets:** harness credential store first, `process.env` fallback. Never in code, `cordis.patch.yml`, `Config`, or logs.
- **Webhook:** signed with the **app secret** (`X-Hub-Signature-256`, HMAC-SHA256). The weak verify-token fallback is off by default and gated.
- **Status route:** loopback-only, optional bearer token.
- **State file:** hashes and counters only — no phone numbers, no message bodies.
- **Anti-abuse:** consent/contact check, per-recipient + daily send caps, dry-run mode, group allowlist, no scraping.
- **Credentials:** re-resolved per operation, so a rotated token reaches the next call.

---

## 5. Known limitations

- **Unofficial transport** is unproven against a real number, violates WhatsApp ToS, and carries ban risk. Experimental until real pairing is validated.
- **Debounced writes (~250 ms):** a hard crash can lose the last fraction of a second of consent changes. Failure mode is a re-opt-in, never a privacy breach.
- **24-hour customer-service window** applies to the official transport only (it is a Business Platform rule).
- **Campaigns** are prompt-based via the session reminder service, not a cron executor.

---

## 6. Restart checklist

1. Set `statePath` on the `whatsapp` row Config.
2. Restart the harness (this activates the deferred-credential fix).
3. Verify `GET /whatsapp/status`:
   - `credentialStore.mode` → `harness-credential-store`
   - `persisted.mode` → `json` (after the first mutation)

---

## 7. Unofficial real-pairing test (optional, on a disposable number)

Run from `whatsapp-plugin/`, outside the sandbox:

```bat
set PUPPETEER_SKIP_DOWNLOAD=true
pnpm install --config.node-linker=hoisted
set ENABLE_UNOFFICIAL_WHATSAPP=true
set CHROME_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe
set WHATSAPP_SESSION_DIR=C:\Users\shiva\whatsapp-session
node examples/self-test.js +1555...
```

Then:

1. Scan the QR from the visible browser (WhatsApp → Linked Devices → Link a Device).
2. `GET /whatsapp/status` → `transport: unofficial`, `session.state: ready`, `session.paired: true`.
3. Restart and re-run → reaches `ready` without a re-scan (session persisted).

**Do not** use a number you cannot afford to lose.
