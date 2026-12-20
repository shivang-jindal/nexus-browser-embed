# Settings that had to become real

A checkbox that nothing reads is a lie with a label. This is the record of the
settings that were stored (and shown) but not enforced, what now enforces them,
and what they still cannot do.

## Content and spellcheck

| Setting | Enforced in | What it does |
| --- | --- | --- |
| `blockScripts` | `services/content-policy.ts`, called from `services/security.ts` → `siteDecision` | Cancels `script` and `subFrame` requests for every site. |
| `spellcheck` | `services/content-policy.ts` → `session.setSpellCheckerEnabled`, plus `webPreferences.spellcheck` at view creation | Turns the built-in spell checker on or off, live. |

**Honest limits.** Blocking the `script` resource type stops external scripts.
An inline script is part of the document and never appears as a request, so
nothing at the network layer can refuse it - the same limit every browser has.
"Scripts" here means exactly that, not a JavaScript sandbox.

## Downloads

| Setting | Enforced in | What it does |
| --- | --- | --- |
| `askWhereToSave` | `services/download-policy.ts` → `planDownloadSave`, used by the `will-download` listener | Shows the save dialog for each download, defaulting to the download folder. |
| `downloadDir` | same | The folder downloads go to, and the default the save dialog starts in. Chosen with a native directory picker (`downloads:chooseDir`). |

The download page is no longer a snapshot:

- `downloads:cancel` now cancels the live `DownloadItem`, not just its database
  row. Previously the row said "cancelled" while the transfer kept running.
- `downloads:pause` / `downloads:resume` pause and resume the live transfer.
- `downloads:onUpdated` is emitted from the one place that owns the
  `DownloadItem`, so progress, pauses and completions appear while the page is
  open.

**Honest limits.** A row is a record, not a transfer: after a restart, pause
and resume have nothing to act on and say so. There is no cross-restart resume,
and "Clear completed" deletes records only. Electron's state vocabulary
("progressing") is mapped onto the stored states rather than cast into them.

## New tab page

| Setting | Enforced in | What it does |
| --- | --- | --- |
| `newTabUrl` | `services/new-tab.ts` → `newTabTarget`, used by tab creation, the last-tab fallback and window startup | The page a new tab opens on. |

Validated by `@nexus/shared/utils/url` on the way in (the settings field) and on
the way out (the main process): only `http(s)://` URLs and `nexus://` pages that
actually exist are accepted. `javascript:`, `file:`, `data:` and unknown internal
hosts are refused - a new-tab page that runs code on every new tab is a trap,
not a preference.

## Homepage

| Setting | Enforced in | What it does |
| --- | --- | --- |
| `homepage` | `services/startup.ts` → `homepageTarget`, used by `index.ts` when there is no session to restore, and when a window is reopened after the last one closed | The page the browser opens when it starts fresh. |

Same validation as the new-tab URL, for the same reason: it is a value from a
database row that gets navigated to automatically. A restored session still
wins - the homepage is the fallback, not a replacement for "continue where you
left off".

## Clear on exit

| Setting | Enforced in | What it does |
| --- | --- | --- |
| `clearOnExit` | `services/clear-on-exit.ts`, called from `before-quit` in `index.ts` | On quit, clears cookies, site storage, the HTTP cache and HTTP auth for every profile session. |

The quit is held (`event.preventDefault`) until the clearing finishes, then
re-issued. What it deliberately does **not** touch: history, downloads,
bookmarks, open tabs, and the password vault - those are durable user data, and
a toggle called "clear browsing data" should not quietly delete them. If a
session fails to clear, the others still run and the failure is logged.

## Vault

| Setting | Enforced in | What it does |
| --- | --- | --- |
| `vaultEnabled` | `vault:*` handlers | Turns saved-password storage on or off. |
| `vaultAutoLockSeconds` | `services/auto-lock.ts`, checked by `index.ts` against `powerMonitor.getSystemIdleTime()` | Re-locks the app after this many seconds without keyboard or mouse input. 0 disables it. |
| `lockOnSystemSleep` | `services/auto-lock.ts`, wired to `powerMonitor` suspend / lock-screen in `index.ts` | Locks the app when the operating system suspends or the screen locks, which the idle timer cannot see. On by default. |
| `vaultRequireRevealConfirmation` | `vault:reveal` in `handlers/security.ts` via `services/vault-policy.ts` | Shows a native confirmation before a stored secret is decrypted. Declining returns `password: null`; the renderer keeps the mask. |

**Honest limits.** Auto-lock only applies when a passphrase lock is configured
*and* an account with a passphrase exists - locking with no way back in would be
a one-way door. The idle time is the OS's, so it means "the person is away from
the machine", not "the browser is in the background". The suspend / screen-lock
lock uses the OS events directly, so it also fires when the idle timer would
not have; it follows the same one-way-door rule. The reveal confirmation is
enforced in the main process (a native dialog the renderer cannot dismiss), not
drawn by the page.

## Removed: VPN toggles

`vpnEnabled` and `vpnBypassLocal` were removed from Settings and from
`SettingsSchema`. The tunnel has its own configuration on the VPN page - proxy
endpoint, kill switch, bypass list - backed by `vpn:connect` / `vpn:configure`.
A pair of settings toggles could only mirror part of that state, and a second
control over one piece of state is how the two end up disagreeing. The Settings
page now links to the VPN page instead.

## Tests

`tests/unit/download-policy.test.ts`, `tests/unit/content-policy.test.ts`,
`tests/unit/url.test.ts`, `tests/unit/auto-lock.test.ts`,
`tests/unit/clear-on-exit.test.ts` and `tests/unit/vault-policy.test.ts` cover
the decisions above: path selection and filename containment,
Electron-to-app state mapping, the script/frame rule, spellcheck degradation,
new-tab and homepage URL validation, the auto-lock conditions, exit-clearing
(including partial failure), and the reveal-confirmation policy.
