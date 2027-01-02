/**
 * The registry of internal pages.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * There were two independent title maps - one in the renderer, one in the main
 * process - and they had already drifted apart. The renderer's map listed
 * `canvas`, `discover` and `handoff`, none of which had a route: typing them
 * fell through to the new-tab page. There was also nowhere that said "these
 * are the URLs this browser understands", which is exactly what a user wants
 * when they type `nexus://` and wonder what else exists.
 *
 * So the list lives here, once, and both processes read it.
 *
 * THE OTHER LIST
 * --------------
 * `CHROMIUM_INTERNALS` records the Chromium and Edge internal pages, and what
 * becomes of each one in a browser that is built on Electron rather than on
 * Chromium's own browser process. Most of them cannot be replicated, and
 * pretending otherwise would be a lie. The ones that CAN be are the ones worth
 * building, and the ones that crash the renderer are not worth building at
 * all.
 */

/** The group a page is listed under. */
export type InternalPageCategory =
  | "Browser"
  | "Privacy and security"
  | "Your data"
  | "Personalisation"
  | "Add-ons"
  | "Developer"
  | "Chromium internals";

/**
 * What is true about a page.
 *
 * "available"       - Nexus implements it, and the link works.
 * "equivalent"     - a Chromium page Nexus deliberately does not implement,
 *                     but which has a working Nexus equivalent.
 * "unavailable"    - a Chromium page that cannot exist here, with a reason.
 * "excluded"       - deliberately not implemented, and it would be wrong to.
 */
export type InternalPageStatus =
  | "available"
  | "equivalent"
  | "unavailable"
  | "excluded";

export type InternalPage = {
  /** The host part: `nexus://settings` has the id "settings". */
  id: string;
  /** The name shown in the tab strip and on the list. */
  title: string;
  category: InternalPageCategory;
  /** One line describing what the page is for. */
  description: string;
  /** Extra words the search box should match. */
  keywords: string[];
  status: InternalPageStatus;
  /** Alternative ids that resolve to the same page. */
  aliases?: string[];
  /** For the pages that are not available: why. */
  note?: string;
};

/**
 * Every page Nexus actually serves.
 *
 * The order is the order they appear on the list page: the things a person
 * actually wants first, then the developer tools.
 */
export const INTERNAL_PAGES: readonly InternalPage[] = [
  {
    id: "newtab",
    title: "New Tab",
    category: "Browser",
    description:
      "The page a new tab opens on. Tiles for the sites you visit, a search box, and the time.",
    keywords: ["start", "home", "tiles", "grid"],
    status: "available",
  },
  {
    id: "settings",
    title: "Settings",
    category: "Browser",
    description:
      "Everything about how Nexus behaves: search engine, downloads, privacy, performance, and the vault.",
    keywords: ["preferences", "options", "configuration", "config"],
    status: "available",
  },
  {
    id: "history",
    title: "History",
    category: "Your data",
    description: "Every page you have visited, with search and deletion.",
    keywords: ["visited", "timeline", "recent"],
    status: "available",
  },
  {
    id: "bookmarks",
    title: "Bookmarks",
    category: "Your data",
    description: "Saved pages, in folders, with import and export.",
    keywords: ["favourites", "favorites", "saved", "starred"],
    status: "available",
  },
  {
    id: "downloads",
    title: "Downloads",
    category: "Your data",
    description: "Current and past downloads, with the folder they are saved in.",
    keywords: ["files", "saved files"],
    status: "available",
  },
  {
    id: "data",
    title: "Data & Privacy",
    category: "Privacy and security",
    description:
      "Clear browsing data, cookies, site permissions, and the vault's own data - all in one place.",
    keywords: ["cookies", "clear", "privacy", "delete"],
    status: "available",
  },
  {
    id: "passwords",
    title: "Passwords",
    category: "Privacy and security",
    description:
      "The encrypted vault. Saved credentials, generated passwords, and the key that protects them.",
    keywords: ["vault", "credentials", "logins", "password manager"],
    status: "available",
  },
  {
    id: "security",
    title: "Security",
    category: "Privacy and security",
    description:
      "The security posture of the browser: what is on, what is off, and what each switch actually does.",
    keywords: ["posture", "https", "cookies", "webcam", "permissions", "audit"],
    status: "available",
  },
  {
    id: "shield",
    title: "Nexus Shield",
    category: "Privacy and security",
    description:
      "The ad and tracker blocker. What it is blocking, which lists it is using, and how many requests it has stopped.",
    keywords: ["adblock", "tracker", "blocker", "ads", "filter list"],
    status: "available",
  },
  {
    id: "vpn",
    title: "VPN",
    category: "Privacy and security",
    description:
      "Tunnel configuration: providers, local profiles, the kill switch, and split tunnelling.",
    keywords: ["tunnel", "proxy", "kill switch", "proton", "windscribe"],
    status: "available",
    aliases: ["proton"],
  },
  {
    id: "profiles",
    title: "Profiles",
    category: "Privacy and security",
    description:
      "Separate identities. Each profile has its own cookies, logins, extensions and history.",
    keywords: ["accounts", "people", "incognito", "guest"],
    status: "available",
  },
  {
    id: "themes",
    title: "Themes & Wallpaper",
    category: "Personalisation",
    description: "The colour scheme, the accent, and the new-tab background.",
    keywords: ["appearance", "dark", "light", "colour", "color", "skin", "background"],
    status: "available",
  },
  {
    id: "workspaces",
    title: "Spaces",
    category: "Personalisation",
    description: "Workspaces: separate sets of tabs and groups, switched from the right rail.",
    keywords: ["workspaces", "groups", "tabs"],
    status: "available",
  },
  {
    id: "addons",
    title: "Add-ons",
    category: "Add-ons",
    description: "Extensions, and the plugins that are installed locally.",
    keywords: ["extensions", "plugins", "install"],
    status: "available",
  },
  {
    id: "ai",
    title: "Assistant",
    category: "Browser",
    description: "The built-in assistant, the providers behind it, and your past conversations.",
    keywords: ["chat", "ai", "assistant", "llm", "gpt", "claude", "gemini"],
    status: "available",
  },
  {
    id: "welcome",
    title: "Welcome",
    category: "Browser",
    description: "The first-run guide.",
    keywords: ["onboarding", "setup", "first run", "tour"],
    status: "available",
  },
  {
    id: "urls",
    title: "Internal Pages",
    category: "Browser",
    description:
      "This list. Every `nexus://` address the browser understands, and what became of Chromium's own.",
    keywords: ["chrome urls", "edge urls", "internal", "list", "about", "debug"],
    status: "available",
  },
  {
    id: "brand",
    title: "Brand",
    category: "Browser",
    description:
      "The brand book: the mark, the palette, the themes, the rules, and the files.",
    keywords: ["logo", "identity", "mark", "palette", "design", "typography"],
    status: "available",
  },
  {
    id: "tasks",
    title: "Task Manager",
    category: "Developer",
    description:
      "Every process the browser is running, and the tab each one belongs to.",
    keywords: ["processes", "cpu", "memory", "end task", "shift escape"],
    status: "available",
  },
  {
    id: "version",
    title: "Version",
    category: "Developer",
    description:
      "What is running: the Nexus version, the Electron version, the Chromium version, and the platform.",
    keywords: ["about", "build", "chromium", "electron", "user agent"],
    status: "available",
  },
  {
    id: "gpu",
    title: "GPU",
    category: "Developer",
    description:
      "What the graphics hardware is doing, and which features it has and has not got.",
    keywords: ["graphics", "hardware acceleration", "rendering", "webgl"],
    status: "available",
  },
  {
    id: "dashboard",
    title: "Dashboard",
    category: "Your data",
    description:
      "Documents, presentations, and forms created inside Nexus. Your words stay on this machine.",
    keywords: ["documents", "docs", "presentations", "forms", "files", "create"],
    status: "available",
  },
  {
    id: "doc",
    title: "Document",
    category: "Your data",
    description:
      "A document stored locally in your Nexus dashboard.",
    keywords: ["document", "writing", "notes", "editor"],
    status: "available",
  },
  {
    id: "presentation",
    title: "Presentation",
    category: "Your data",
    description:
      "A slide deck stored locally in your Nexus dashboard.",
    keywords: ["slides", "deck", "presentation", "present"],
    status: "available",
  },
  {
    id: "form",
    title: "Form",
    category: "Your data",
    description:
      "A form stored locally in your Nexus dashboard.",
    keywords: ["form", "survey", "questions", "responses"],
    status: "available",
  },
  {
    id: "documents",
    title: "Documents",
    category: "Your data",
    description:
      "All of your locally stored documents in one list, with search and quick create.",
    keywords: ["docs", "writing", "notes", "text", "list"],
    status: "available",
  },
  {
    id: "presentations",
    title: "Presentations",
    category: "Your data",
    description:
      "All of your slide decks in one list. Open one to edit or present it.",
    keywords: ["slides", "decks", "present", "list"],
    status: "available",
  },
  {
    id: "forms",
    title: "Forms",
    category: "Your data",
    description:
      "All of your forms in one list. Open one to edit it or review responses.",
    keywords: ["surveys", "questionnaires", "responses", "list"],
    status: "available",
  },
  {
    id: "recent",
    title: "Recent documents",
    category: "Your data",
    description:
      "Everything you edited lately, across documents, presentations and forms.",
    keywords: ["activity", "latest", "edited", "updated", "history"],
    status: "available",
  },
  {
    id: "templates",
    title: "Templates",
    category: "Your data",
    description:
      "Starter documents, slide decks and forms you can turn into your own with one click.",
    keywords: ["starter", "gallery", "new", "create", "blank", "sample"],
    status: "available",
  },
  {
    id: "net",
    title: "Network Log",
    category: "Developer",
    description:
      "Every request the browser makes, live, with its status and the time it took.",
    keywords: ["net internals", "requests", "network", "traffic", "dns"],
    status: "available",
  },
  {
    id: "css",
    title: "CSS Audit",
    category: "Developer",
    description:
      "Measure a page's CSS: rule and declaration counts, !important use, repeated properties, per-stylesheet sizes — and export the page HTML or all of its CSS.",
    keywords: ["css", "styles", "stylesheet", "audit", "inspect", "lint"],
    status: "available",
  },
  {
    id: "source",
    title: "Page Source",
    category: "Developer",
    description:
      "The rendered HTML of a website tab, searchable line by line — the document as the browser built it, not the file the server sent.",
    keywords: ["html", "source", "view-source", "markup", "inspect"],
    status: "available",
  },
  {
    id: "perf",
    title: "Performance",
    category: "Developer",
    description:
      "How long a page took: navigation timing and the slowest, largest resources it loaded.",
    keywords: ["performance", "timing", "slow", "resources", "load time", "speed"],
    status: "available",
  },
  {
    id: "storage",
    title: "Storage",
    category: "Developer",
    description:
      "What a page has stored locally: localStorage and sessionStorage sizes by key, and cookie names with sizes. Values are never read out.",
    keywords: ["storage", "localstorage", "sessionstorage", "cookies", "quota", "indexeddb"],
    status: "available",
  },
];

/**
 * The Chromium and Edge internal pages, and what happens to each one here.
 *
 * GROUPED BY KIND, because that is the useful unit. Listing ninety
 * individual hostnames as ninety rows of "not available" would be accurate
 * and unreadable; grouping them says the same thing in a form someone can
 * act on.
 */
export type ChromiumInternalsGroup = {
  kind: string;
  /** What these pages are. */
  what: string;
  /** What Nexus does about them. */
  outcome: string;
  /** The hosts, for reference. */
  hosts: string[];
};

/**
 * The crash and hang pages.
 *
 * These are listed so the page can say plainly that they are not here, and
 * why. They are never linked, never routed, and never reachable.
 */
export const EXCLUDED_DEBUG_URLS: readonly string[] = [
  "badcastcrash",
  "inducebrowsercrashforrealz",
  "inducebrowserdcheckforrealz",
  "uithreadhang",
  "crash/browser/member-dereference-after-free",
  "crash/browser/heap-overflow",
  "crash/browser/use-after-free",
  "crash/browser/heap-underflow",
  "crash/gpu/member-dereference-after-free",
  "crash/gpu/heap-overflow",
  "crash/gpu/use-after-free",
  "crash/gpu/heap-underflow",
  "crash/renderer/member-dereference-after-free",
  "crash/renderer/heap-overflow",
  "crash/renderer/use-after-free",
  "crash/renderer/heap-underflow",
  "crash",
  "crash/rust",
  "crashdump",
  "kill",
  "hang",
  "shorthang",
  "gpuclean",
  "gpucrash",
  "gpuhang",
  "memory-exhaust",
  "memory-pressure-critical",
  "memory-pressure-moderate",
  "inducebrowserheapcorruption",
  "crash/cfg",
  "heapcorruptioncrash",
  "webuijserror",
  "quit",
  "restart",
  "crashintegrity",
];

export const CHROMIUM_INTERNALS: readonly ChromiumInternalsGroup[] = [
  {
    kind: "Crash and hang pages",
    what:
      "Pages that deliberately crash the browser process, the GPU process or the renderer, or that hang a thread on purpose.",
    outcome:
      "Not implemented, and not going to be. A page whose entire purpose is to crash the browser is a page that can be reached by a hostile page, by a mistyped URL, or by a bug in a link - and a browser that can be crashed on demand is a browser that can be crashed by anyone.",
    hosts: [...EXCLUDED_DEBUG_URLS],
  },
  {
    kind: "Browser-process internals",
    what:
      "The browser process's own state: the flag set, the local state file, the policy, the component updater, the process list.",
    outcome:
      "Not replicable. These read Chromium's own browser-process internals, and Nexus has no browser process - it runs on Electron, whose UI is a set of ordinary web pages. The parts that matter to a person are provided another way: Nexus has its own settings, its own extension policy, and a memory panel that reports live process telemetry.",
    hosts: [
      "flags",
      "local-state",
      "policy",
      "components",
      "updater",
      "process-internals",
      "conflicts",
      "management",
      "terms",
      "credits",
      "modules",
      "inspect",
      "tracing",
      "histograms",
      "ukm",
      "metrics-internals",
      "optimization-guide-internals",
      "on-device-internals",
      "device-log",
      "launch-source",
      "pre-launch-fre",
      "app-service-internals",
      "application-guard-internals",
      "actor-internals",
      "agent-internals",
      "mam-internals",
      "enp",
      "predictors",
      "media-engagement",
      "site-engagement",
      "user-actions",
      "security-diagnostics",
      "data-viewer",
      "network-errors",
      "compat",
      "prefs-internals",
      "suggest-internals",
      "omnibox",
      "omnibox/aim-eligibility",
      "contextual-cueing-internals",
      "critical-actions-internals",
      "subresource-filter-internals",
      "quota-internals",
      "push-internals",
      "sync-internals",
      "signin-internals",
      "edge-dlp-internals",
      "connectors-internals",
      "commerce-internals",
      "wallet",
      "wallet/passwords",
      "cross-device-signin-qr-bubble",
      "tab-search.top-chrome",
      "tabs-from-other-devices.top-chrome",
      "organizer-panel.top-chrome",
      "webui-toolbar.top-chrome",
      "webui-browser",
      "1js-internals",
      "about",
      "accessibility",
      "apps",
      "skills",
      "extensions",
      "extensions-internals",
      "favorites",
      "download-internals",
      "print",
      "system",
      "about:flags",
    ],
  },
  {
    kind: "Protocol and storage internals",
    what:
      "Low-level views of the network stack, the storage layer and the renderer processes.",
    outcome:
      "Most of these need Chromium's internal debugging channels, which Electron does not expose. The two that a person would actually want - what the network is doing, and what the GPU is doing - are provided as `nexus://net` and `nexus://gpu`, built on Electron's own public APIs.",
    hosts: [
      "net-internals",
      "net-export",
      "http-cache",
      "indexeddb-internals",
      "blob-internals",
      "serviceworker-internals",
      "cache-storage-internals",
      "shared-array-buffer",
      "storage-partitions",
      "autofill-internals",
      "password-manager-internals",
      "sandbox",
      "interstitials",
      "media-internals",
      "webrtc-internals",
      "webrtc-logs",
      "webxr-internals",
      "webnn-internals",
      "web-app-internals",
      "usb-internals",
      "bluetooth-internals",
      "extension-internals",
      "view-http-cache",
      "discards",
      "downloads-internals",
    ],
  },
  {
    kind: "Page and layout internals",
    what:
      "The rendering pipeline: the compositor, the DOM and layout trees, the page's own debugging views.",
    outcome:
      "Not replicable as pages. Chromium's own DevTools is present and is the right tool for all of this, and it is reachable from Nexus with F12 - with the inspection policy applied.",
    hosts: [
      "inspect",
      "view-http-cache",
      "renderer-internals",
      "cc-internals",
      "paint-internals",
      "layout-internals",
      "layer-tree",
      "frames",
      "dom",
      "ngl",
      "ngl-debug",
      "blink-internals",
      "devtools",
    ],
  },
  {
    kind: "Product surfaces that already exist here",
    what:
      "Pages Edge ships as its own - downloads, history, extensions, the new tab page, the omnibox - which a browser has to implement itself.",
    outcome:
      "Implemented, under the Nexus name and in the Nexus design. This is the same set of things the Edge list is showing, not Chromium internals.",
    hosts: [
      "downloads",
      "history",
      "extensions",
      "favorites",
      "newtab",
      "omnibox",
      "edge-urls",
      "print",
      "system",
    ],
  },
];

/** The pages Nexus actually serves, keyed by id. */
export const INTERNAL_PAGE_BY_ID: ReadonlyMap<string, InternalPage> = new Map(
  INTERNAL_PAGES.map((p) => [p.id, p]),
);

/** Every id that resolves to a page, including aliases. */
export const INTERNAL_PAGE_ALIASES: ReadonlyMap<string, string> = new Map(
  INTERNAL_PAGES.flatMap((p) => [
    [p.id, p.id] as const,
    ...(p.aliases ?? []).map((a) => [a, p.id] as const),
  ]),
);

/**
 * Every address the protocol handler will serve.
 *
 * The handler 404s anything not in here, so this has to be the complete set
 * - a page that exists in the registry but not here is a page that does not
 * exist as far as the browser is concerned.
 */
export const INTERNAL_PAGE_IDS: readonly string[] = [
  ...INTERNAL_PAGES.map((p) => p.id),
  ...INTERNAL_PAGES.flatMap((p) => p.aliases ?? []),
];

/**
 * Tab-strip titles, derived from the registry.
 *
 * Both the renderer and the main process used to keep their own copy of
 * this, and they had already drifted. Now there is one.
 */
export const INTERNAL_PAGE_TITLES: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    INTERNAL_PAGES.map((p) => [p.id, p.title]),
  ),
);
