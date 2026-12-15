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

## Tests

`tests/unit/download-policy.test.ts`, `tests/unit/content-policy.test.ts` and
`tests/unit/url.test.ts` cover the decisions above: path selection and filename
containment, Electron-to-app state mapping, the script/frame rule, spellcheck
degradation, and new-tab URL validation.
