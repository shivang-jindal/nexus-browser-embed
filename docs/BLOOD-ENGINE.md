# Blood headless engine

Nexus can use [Blood Browser](https://github.com/context-dot-dev/blood-browser)
(≤ v0.1.14, MIT) for a narrow set of headless tasks, behind an opt-in setting
(Settings → Performance and memory → **Blood headless engine**, off by
default). This document is the assessment that decision rests on, including
the parts that argue against it.

## What Blood is

A whole browser engine written from scratch in the Blood language, with zero
Chromium inside: its own HTML/CSS/layout/paint, its own JavaScript engine
(interpreter, plus a native JIT tier on supported Linux hosts), its own TLS,
and an automation surface (CLI, HTTP service, CDP, WebDriver, MCP). One
40 MB executable on Windows.

Upstream's published benchmarks (their crawl harness, `chrome-headless-shell`
151 as the control): **29 MB vs 1,011 MB** to crawl 933 pages, 3.8 s vs 14.5 s,
26 MB vs 273 MB on disk, launch-to-picture 20 ms vs 144 ms on a small page.
They caveat it themselves: the gap is biggest on light pages, and Chrome wins
some heavy ones. Our own probe on this machine (Windows x64, v0.1.14):
markdown of example.com in ~1.5 s end-to-end, screenshot ~2.2 s, both through
Nexus's spawn path. The size is one transient process that exits, versus a
Chromium tab renderer (~40–80 MB, kept alive) that never exits until the tab
sleeps.

Conformance, upstream-measured at v0.1.x: test262 99.4%, Playwright-over-CDP
≈97%, but **web-platform-tests ≈71% (testharness) / 67% (reftests)** against
Chromium's near-complete scores. It is a capable scraping/automation engine,
not a Chrome replacement.

## What upstream says about security — verbatim in substance

Their `SECURITY.md` and README are unusually blunt, and Nexus takes them at
their word:

- **"There has been no security audit."** The HTML, CSS, JavaScript, image,
  font and network code is new and unreviewed.
- **"Worker processes are not a sandbox."** Process separation limits crash
  and memory blast radius; it is not a security boundary. *"Don't run pages
  you don't trust on a machine with secrets."*
- **TLS is unaudited.** *"Don't rely on it for secrets."*
- Audio/video don't play; heavy web apps can be slow; bot-walled sites block
  it; Windows gets a sequential CLI only (servers/CDP/MCP need WSL or Docker).
- It is **pre-alpha**, moving fast, fixes only in the latest release.

The architecture does have real strengths — capability-based design (page
code names no host services; the compiler enforces it), arena/index memory
discipline instead of raw pointers, per-page processes with hard limits —
but a good design story is not an audit, and Nexus does not treat it as one.

## The decision

**Blood does not replace Chromium in Nexus. It takes over the tasks that
never needed a full interactive browser in the first place:**

| Task | Engine | Why |
| --- | --- | --- |
| Interactive tabs, typing, media, extensions | Chromium (Electron) | Blood has no GUI embedding, no media, 71% WPT |
| Google sign-in, OAuth pages | Chromium | Secrets + unaudited TLS = no |
| Password vault, autofill, logged-in pages | Chromium | Blood must never see cookies or credentials |
| Reader mode on the open tab | Chromium (in-place) | Already rendered; auth state intact |
| **Bookmark/link preview without opening** | **Blood** | Public page, text out, no tab spent |
| **Thumbnail for a sleeping tab** | **Blood** | No renderer exists; waking one defeats sleeping |
| Screenshots/PDF of *unopened* URLs | Blood (CLI surface exists) | Same shape as previews |

The alternative considered — writing our own engine — was rejected honestly:
a secure browser engine is years of specialised work (Chromium's sandbox,
site isolation, and patch velocity are the product), and a hurried in-house
renderer would be *less* secure than either Chromium or Blood. What Nexus
did build in-house is the part that can actually be made secure: the policy
and spawn layer around Blood (`services/blood-policy.ts`,
`services/blood-engine.ts`).

## How Nexus contains Blood

- **Opt-in, off by default.** `bloodEngineEnabled` gates the IPC handlers;
  with it off, no Blood process can be started from any renderer.
- **CLI child process only.** No `serve`, no CDP/WebDriver/MCP socket, no
  listening port. One short-lived process per task, killed at 30 s.
- **Public http(s) only.** Dangerous schemes refused (same family as the
  navigation guard), credentials-in-URL refused, loopback/private/local
  hosts refused — literal *and* after DNS resolution in the main process.
- **No shell, allowlisted args.** Spawned with an argument array; the only
  commands are markdown/text/links/html/metadata/screenshot, built in
  `buildBloodArgs`. No `eval`/`run`/`serve` path exists in the code.
- **Scrubbed environment.** Allowlisted keys only (PATH, TEMP, …);
  `NODE_OPTIONS`, `NEXUS_*`, and every token are stripped. Blood's update
  notifier and JIT tier are pinned off.
- **Output caps.** 8 MB text / 4 MB screenshot, 2 concurrent tasks. Output
  is rendered to the user as text, never as HTML.
- **Pinned binary.** `npm run fetch:blood` downloads v0.1.14 and verifies
  SHA-256 (`a74897d5…` for the Windows build) against the upstream release
  before keeping it; `NOTICES.txt` + MIT license ship alongside. Discovery
  order: `NEXUS_BLOOD_PATH` → bundled `resources/blood/` → per-user tools →
  PATH. Nexus never downloads Blood silently at runtime.

## Residual risks, stated plainly

- A malicious public page can still attack Blood's parsers/JS engine. The
  blast radius is one short-lived, credential-free child process with a
  scrubbed environment — but "not a sandbox" means a native-code exploit
  there is code execution as the user. That is the price of the feature,
  which is why it is opt-in and why it never touches authenticated pages.
- DNS rebinding: Nexus resolves and checks, then Blood resolves again.
  The race is narrow but real.
- Blood's TLS is unaudited. Previews are unauthenticated GETs of public
  pages; nothing secret crosses them, by construction.
- Pre-alpha churn: Blood may break or change behaviour between releases.
  The pin exists so Nexus upgrades deliberately, with tests, not by drift.
- **Windows Application Control can block the binary outright.** Blood's
  releases are unsigned. On the Windows machine this integration was built
  on (Smart App Control on), Blood initially ran from the npm-extracted
  build (`@context-dot-dev/blood-browser`) — the live engine tests passed
  against it — and then Application Control began refusing *every* copy,
  downloaded or npm-extracted, with `spawn UNKNOWN` / "An Application
  Control policy has blocked this file". The bytes were checksum-identical
  throughout; reputation, not integrity, is the variable. Nexus surfaces
  this as a clear message instead of a raw spawn error (including the
  synchronous-throw form libuv uses here). Until Blood ships signed builds
  or gains reputation, Blood-backed previews simply will not run on
  locked-down Windows machines — that is an OS policy doing its job, and
  Nexus does not try to route around it. On machines without Smart App
  Control (most Linux/macOS setups, Windows with it off), nothing stands
  in the way.

## Using it

1. `npm run fetch:blood` (optional; or install Blood Browser yourself, or
   set `NEXUS_BLOOD_PATH`).
2. Settings → Performance and memory → **Blood headless engine** on.
3. Bookmarks → **Preview** on any bookmark; hover a sleeping tab for its
   thumbnail. Errors (off, not installed, page refused) are shown in place;
   nothing silently falls back to opening a Chromium tab.
