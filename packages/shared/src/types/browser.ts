import { z } from "zod";

/* ------------------------------------------------------------------ *
 * Core identity
 * ------------------------------------------------------------------ */

export const ProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  avatar: z.string().nullable(),
  color: z.string(),
  isDefault: z.boolean(),
  syncEnabled: z.boolean(),
  themeId: z.string().nullable(),
  createdAt: z.coerce.date(),
});
export type Profile = z.infer<typeof ProfileSchema>;

/* ------------------------------------------------------------------ *
 * Tabs
 * ------------------------------------------------------------------ */

export const TabStateSchema = z.enum([
  "unloaded",
  "loading",
  "active",
  "background",
  "crashed",
]);
export type TabState = z.infer<typeof TabStateSchema>;

export const TabSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  url: z.string(),
  title: z.string(),
  favicon: z.string().nullable(),
  state: TabStateSchema,
  isLoading: z.boolean(),
  isPinned: z.boolean(),
  isMuted: z.boolean(),
  isAudible: z.boolean(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  /** Electron WebContentsView id backing this tab; null once discarded. */
  viewId: z.number().nullable(),
  createdAt: z.coerce.date(),
  lastAccessedAt: z.coerce.date(),
});
export type Tab = z.infer<typeof TabSchema>;

/* ------------------------------------------------------------------ *
 * Workspaces (the Arc-style container)
 * ------------------------------------------------------------------ */

export const WorkspaceSchema = z.object({
  id: z.string(),
  profileId: z.string(),
  name: z.string(),
  color: z.string(),
  icon: z.string().nullable(),
  tabIds: z.array(z.string()),
  activeTabId: z.string().nullable(),
  isPinned: z.boolean(),
  position: z.number().int().nonnegative(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

/* ------------------------------------------------------------------ *
 * Bookmarks / history / downloads
 * ------------------------------------------------------------------ */

export const BookmarkSchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  folder: z.boolean(),
  title: z.string(),
  url: z.string().nullable(),
  icon: z.string().nullable(),
  orderIndex: z.number().int(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Bookmark = z.infer<typeof BookmarkSchema>;

export const HistoryEntrySchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  favicon: z.string().nullable(),
  visitedAt: z.coerce.date(),
  visitCount: z.number().int().positive(),
  profileId: z.string(),
});
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

export const DownloadStateSchema = z.enum([
  "pending",
  "downloading",
  "paused",
  "completed",
  "cancelled",
  "interrupted",
]);
export type DownloadState = z.infer<typeof DownloadStateSchema>;

export const DownloadSchema = z.object({
  id: z.string(),
  url: z.string(),
  filename: z.string(),
  path: z.string().nullable(),
  totalBytes: z.number().nonnegative(),
  receivedBytes: z.number().nonnegative(),
  state: DownloadStateSchema,
  mimeType: z.string(),
  createdAt: z.coerce.date(),
  completedAt: z.coerce.date().nullable(),
});
export type Download = z.infer<typeof DownloadSchema>;

/* ------------------------------------------------------------------ *
 * Passwords
 * ------------------------------------------------------------------ */

export const PasswordSchema = z.object({
  id: z.string(),
  origin: z.string(),
  username: z.string(),
  password: z.string(),
  displayName: z.string().nullable(),
  lastUsedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
});
export type Password = z.infer<typeof PasswordSchema>;

/* ------------------------------------------------------------------ *
 * Colour primitives
 *
 * Shared by the settings schema (the accent override) and the theme schema
 * (token colours), and declared before either of them uses them.
 * ------------------------------------------------------------------ */

/** A `#rrggbb` colour - the format a colour input produces. */
export const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "expected #rrggbb");

export const isHexColor = (value: string): boolean =>
  HexColorSchema.safeParse(value).success;

/**
 * The user's accent override, persisted in settings.
 *
 * The empty string is meaningful: it means "no override, use the active
 * theme's own accent". Anything else must be a full six-digit hex colour, so a
 * typo can never be written into the settings store and then injected into
 * `--nx-accent`.
 */
export const AccentColorSchema = z.union([z.literal(""), HexColorSchema]);
export type AccentColor = z.infer<typeof AccentColorSchema>;

/* ------------------------------------------------------------------ *
 * Settings
 * ------------------------------------------------------------------ */

/**
 * New-tab wallpaper.
 *
 * "none" is a deliberate default: an animated background is a taste choice and
 * a browser that animates unprompted is a browser people turn off.
 */
export const WALLPAPERS = [
  { id: "none", name: "Solid", animated: false },
  { id: "aurora", name: "Aurora", animated: true },
  { id: "circuit", name: "Circuit", animated: true },
  { id: "pulse", name: "Pulse", animated: true },
  { id: "matrix", name: "Matrix Rain", animated: true },
  { id: "grid", name: "Drifting Grid", animated: true },
] as const;

export type WallpaperId = (typeof WALLPAPERS)[number]["id"];

export const WallpaperSchema = z.enum([
  "none",
  "aurora",
  "circuit",
  "pulse",
  "matrix",
  "grid",
]);
export const SettingsSchema = z.object({
  searchEngine: z.string(),
  homepage: z.string(),
  newTabUrl: z.string(),
  themeId: z.string(),
  /** User accent override; empty means the theme's own accent. */
  accentColor: AccentColorSchema,
  /** New-tab background. */
  wallpaper: WallpaperSchema,
  /** Freeze new-tab animation for reduced motion or battery. */
  reduceMotion: z.boolean(),
  /** Profile avatar glyph; null derives it from the profile name. */
  avatarGlyph: z.string().nullable(),
  /** Setup has been completed at least once. */
  onboarded: z.boolean(),
  contentBlockingEnabled: z.boolean(),
  blockTrackers: z.boolean(),
  blockScripts: z.boolean(),
  /*
   * `vpnEnabled` and `vpnBypassLocal` were removed.
   *
   * The tunnel is configured on the VPN page, where the proxy endpoint, kill
   * switch and split-tunnelling list live together in one state. A pair of
   * settings toggles could only ever mirror part of that - and a second
   * control over the same state is a way for the two to disagree. The VPN
   * page is the surface that can actually describe what is connected.
   */
  vpnRegion: z.string(),
  downloadDir: z.string().nullable(),
  askWhereToSave: z.boolean(),
  spellcheck: z.boolean(),
  clearOnExit: z.boolean(),
  verticalTabs: z.boolean(),
  sidebarOpen: z.boolean(),
  /** Discard background tab renderers aggressively to save memory. */
  ecoMode: z.boolean(),
  /** Maximum number of live tab renderers per window. */
  ramCap: z.number().int().min(1).max(40),
  /**
   * Minutes a background tab may sit idle before it is put to sleep.
   *
   * 0 disables the behaviour entirely. Sleeping a tab frees its renderer
   * process outright, which is the single largest saving available - a tab
   * that is asleep costs nothing but a line in the strip.
   *
   * Fractional values are allowed so the threshold can be exercised without
   * waiting minutes for it.
   */
  autoSleepMinutes: z.number().min(0).max(240),
  /**
   * Low power mode.
   *
   * Drops the expensive visual effects (frosted glass, large blurs) and
   * shortens the idle sleep. The frosted panels are the most expensive thing
   * the chrome draws: a backdrop blur has to re-read and re-blur whatever is
   * behind it on every frame the page changes.
   */
  lowPowerMode: z.boolean(),
  /**
   * Use the Blood headless engine (see docs/BLOOD-ENGINE.md) for
   * unauthenticated previews and sleeping-tab thumbnails, so those tasks do
   * not need a Chromium tab renderer at all.
   *
   * Off by default, deliberately: Blood is pre-alpha, unaudited, and says so
   * itself. It is never used for interactive tabs, sign-in, the vault, or
   * any page that needs the user's cookies - those stay on Chromium's
   * sandboxed renderer. Turning this on only ever spends a short-lived,
   * credential-free child process on a public http(s) address.
   */
  bloodEngineEnabled: z.boolean(),

  /* ------------------------- transport security ------------------------- */
  /** Rewrite http:// navigations to https:// before they leave. */
  httpsUpgrade: z.boolean(),
  /** Refuse to load sub-resources over plain http from an https page. */
  blockMixedContent: z.boolean(),
  /** Refuse all http:// sub-resources, not just mixed ones. */
  blockInsecureContent: z.boolean(),
  /** Send Referer with no origin, origin-only, or the full URL. */
  referrerPolicy: z.enum(["no-referrer", "origin", "strict-origin-when-cross-origin"]),
  /** Attach Sec-GPC / DNT on every navigation. */
  sendDoNotTrack: z.boolean(),
  /** Strip the origin from WebRTC so the real IP is not exposed. */
  blockWebRTC: z.boolean(),
  /** Require secure context for camera, mic, geolocation and notifications. */
  requireSecureContextForSensitiveApi: z.boolean(),

  /* ------------------------------ cookies ------------------------------ */
  /** allow | block-third-party | block-all. */
  cookiePolicy: z.enum(["allow", "block-third-party", "block-all"]),

  /* ------------------------------- vault ------------------------------- */
  /** Store saved passwords encrypted at rest. */
  vaultEnabled: z.boolean(),
  /** Seconds before an idle vault re-locks. 0 disables auto-lock. */
  vaultAutoLockSeconds: z.number().int().min(0).max(86_400),
  /** Re-lock when the OS suspends or the screen locks. */
  lockOnSystemSleep: z.boolean(),
  /** Show a reveal confirmation before a stored password is decrypted. */
  vaultRequireRevealConfirmation: z.boolean(),

  /* ------------------------------ privacy ------------------------------ */
  /** Show a pop-up when Nexus detects a possible privacy leak
   *  (a credential revealed, an autofill fill, or a sensitive URL
   *  written to disk). Can be disabled in Settings. */
  privacyNotificationsEnabled: z.boolean(),

  /* ---------------------------- tor ---------------------------- */
  /** Route private-window traffic through the local Tor proxy (SOCKS5). */
  torEnabled: z.boolean(),
  /** Tor SOCKS5 proxy endpoint. Defaults to 127.0.0.1:9050 (the Tor Browser
   *  default). Set empty to disable Tor routing entirely. */
  torProxy: z.string().nullable(),

  /* ------------------------- fingerprinting -------------------------- */
  /** Add noise to canvas and audio context readbacks so sites cannot
   *  build a stable device fingerprint. */
  fingerprintingProtection: z.boolean(),

  /** Reduce the User-Agent string to a generic value so sites cannot
   *  identify the OS, version, or architecture. */
  reduceUserAgent: z.boolean(),

  /* ------------------------------ storage ------------------------------ */
  /** Cap on cached bytes; 0 keeps the default. */
  storageCacheLimitBytes: z.number().int().min(0),

  /* ----------------------------- developer ----------------------------- */
  /**
   * Allow the built-in inspector.
   *
   * Off by default in a packaged build, always on in development. This is a
   * deliberate trade: a browser that cannot be inspected cannot be supported,
   * so the capability exists and is gated rather than removed.
   */
  devToolsEnabled: z.boolean(),
  /** Log main-process diagnostics to a rotating file. */
  verboseLogging: z.boolean(),

  /* --------------------------- backend / updates --------------------------- */
  /**
   * Base domain for the optional update + sync backend. This is a hostname
   * only (no scheme or path); endpoints are derived from it. It is a sensible
   * default that can be pointed at a self-hosted server. No request is ever
   * made to it unless the matching opt-in flag below is enabled.
   */
  backendDomain: z.string(),
  /** Master switch. Off by default - Nexus is local-first and silent. */
  backendEnabled: z.boolean(),
  /** Allow checking the update feed on the backend domain. */
  backendUpdateEnabled: z.boolean(),
  /** Allow account/history sync against the backend domain. */
  backendSyncEnabled: z.boolean(),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  searchEngine: "google",
  homepage: "nexus://newtab",
  newTabUrl: "nexus://newtab",
  themeId: "nexus-obsidian",
  accentColor: "",
  wallpaper: "aurora",
  reduceMotion: false,
  avatarGlyph: null,
  onboarded: true,
  contentBlockingEnabled: true,
  blockTrackers: true,
  blockScripts: false,
  vpnRegion: "auto",
  downloadDir: null,
  askWhereToSave: true,
  spellcheck: true,
  clearOnExit: false,
  verticalTabs: false,
  sidebarOpen: true,
  ecoMode: false,
  ramCap: 5,
  autoSleepMinutes: 5,
  lowPowerMode: false,
  bloodEngineEnabled: false,
  devToolsEnabled: false,
  verboseLogging: false,
  httpsUpgrade: true,
  blockMixedContent: true,
  blockInsecureContent: false,
  referrerPolicy: "strict-origin-when-cross-origin",
  sendDoNotTrack: true,
  blockWebRTC: true,
  requireSecureContextForSensitiveApi: true,
  cookiePolicy: "block-third-party",
  vaultEnabled: true,
  vaultAutoLockSeconds: 300,
  lockOnSystemSleep: true,
  vaultRequireRevealConfirmation: true,
  privacyNotificationsEnabled: true,
  torEnabled: false,
  torProxy: "127.0.0.1:9050",
  fingerprintingProtection: true,
  reduceUserAgent: false,
  storageCacheLimitBytes: 268_435_456,
  backendDomain: "api.nexusbrowser.dev",
  backendEnabled: false,
  backendUpdateEnabled: false,
  backendSyncEnabled: false,
};

/** Security posture, as reported to the UI and asserted in tests. */
export const SecurityPostureSchema = z.object({
  vaultEnabled: z.boolean(),
  vaultBackend: z.enum(["safeStorage", "derived"]),
  vaultLocked: z.boolean(),
  encryptedSecrets: z.number().int().nonnegative(),
  httpsUpgrade: z.boolean(),
  blockMixedContent: z.boolean(),
  blockInsecureContent: z.boolean(),
  blockWebRTC: z.boolean(),
  cookiePolicy: z.enum(["allow", "block-third-party", "block-all"]),
  referrerPolicy: z.string(),
  sendDoNotTrack: z.boolean(),
  /** Human-readable findings, already scored. */
  findings: z.array(
    z.object({
      id: z.string(),
      severity: z.enum(["info", "warn", "critical"]),
      message: z.string(),
    }),
  ),
  torEnabled: z.boolean(),
  fingerprintingProtection: z.boolean(),
  reduceUserAgent: z.boolean(),
  contentBlockingEnabled: z.boolean(),
  blockTrackers: z.boolean(),
});
export type SecurityPosture = z.infer<typeof SecurityPostureSchema>;

/** Live process / memory telemetry for the Nexus control panel. */
export const MemoryStatsSchema = z.object({
  /** Sum of private bytes across all Chromium processes, in bytes. */
  totalPrivateBytes: z.number().nonnegative(),
  /** Sum of shared working-set bytes, in bytes. */
  totalSharedBytes: z.number().nonnegative(),
  processCount: z.number().int().nonnegative(),
  rendererCount: z.number().int().nonnegative(),
  openTabs: z.number().int().nonnegative(),
  warmRenderers: z.number().int().nonnegative(),
  ramCap: z.number().int().nonnegative(),
  ecoMode: z.boolean(),
  systemTotalBytes: z.number().nonnegative(),
  systemFreeBytes: z.number().nonnegative(),
});

/* ------------------------------------------------------------------ *
 * Page context menu
 * ------------------------------------------------------------------ */

export const ContextMenuItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** "normal" | "danger" | "checkbox". */
  kind: z.enum(["normal", "danger", "checkbox"]).default("normal"),
  checked: z.boolean().default(false),
  disabled: z.boolean().default(false),
  /** Accelerator text shown right-aligned, e.g. "Ctrl+Shift+T". */
  accelerator: z.string().nullable().default(null),
});

export const ContextMenuPayloadSchema = z.object({
  /** Monotonic id so two menus never race. */
  menuId: z.string(),
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  /** What the right-click landed on. */
  kind: z.enum(["page", "link", "image", "selection", "input", "media"]),
  linkUrl: z.string().nullable(),
  pageUrl: z.string(),
  pageTitle: z.string(),
  /** The right-click target's own text, when it has any. */
  labelText: z.string().nullable(),
  selectionText: z.string().nullable(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
});

export type ContextMenuItem = z.infer<typeof ContextMenuItemSchema>;
export type ContextMenuPayload = z.infer<typeof ContextMenuPayloadSchema>;

/* ------------------------------------------------------------------ *
 * Autofill
 * ------------------------------------------------------------------ */

/**
 * A login form was detected and the vault holds a matching credential.
 *
 * Nothing is written until the user accepts, and the page is never told this
 * exists.
 */
export const AutofillOfferSchema = z.object({
  offerId: z.string(),
  origin: z.string(),
  username: z.string(),
  /** True once a fill has been performed for this offer. */
  filled: z.boolean().default(false),
});

export type AutofillOffer = z.infer<typeof AutofillOfferSchema>;

/**
 * A login was submitted and the vault has no entry for it.
 *
 * The password is deliberately absent: it stays in the main process, held
 * against the view, and is only written if the user accepts.
 */
export const SavePasswordOfferSchema = z.object({
  offerId: z.string(),
  origin: z.string(),
  username: z.string(),
});

export type SavePasswordOffer = z.infer<typeof SavePasswordOfferSchema>;

/* ------------------------------------------------------------------ *
 * Nexus Store - indie apps and games
 * ------------------------------------------------------------------ */

export const AuthGateStateSchema = z.object({
  locked: z.boolean(),
  /** A local passphrase exists and is what is holding the gate shut. */
  requiresLocalUnlock: z.boolean(),
  hasGoogleIdentity: z.boolean(),
  accounts: z.number().int(),
});

export const AuthAccountSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  provider: z.enum(["local", "google"]),
  hasPassword: z.boolean(),
  emailVerified: z.boolean(),
  createdAt: z.coerce.date(),
  lastSignInAt: z.coerce.date().nullable(),
  failedAttempts: z.number().int(),
  lockedUntil: z.coerce.date().nullable(),
});

export const AuthSignInResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), account: AuthAccountSchema }),
  z.object({
    ok: z.literal(false),
    reason: z.string(),
    lockedUntil: z.coerce.date().nullable(),
    attemptsLeft: z.number().int(),
  }),
]);

export const AuthAttemptSchema = z.object({
  id: z.string(),
  email: z.string(),
  at: z.coerce.date(),
  ok: z.boolean(),
  reason: z.string().nullable(),
});

export const StoreAppSchema = z.object({
  id: z.string(),
  name: z.string(),
  developer: z.string(),
  /** "game" | "app" | "tool". */
  category: z.enum(["game", "app", "tool"]),
  summary: z.string(),
  version: z.string(),
  /** Bytes of the packaged payload. */
  sizeBytes: z.number().nonnegative(),
  /** Store listing URL. A remote app opens this unless it has a payload. */
  url: z.string(),
  /** Optional local bundle under the app directory. */
  entry: z.string().nullable(),
  rating: z.number().min(0).max(5),
  downloads: z.number().int().nonnegative(),
  tags: z.array(z.string()),
  /**
   * This listing is a bundled sample, not real software. The shipped
   * catalogue is placeholder data, so the store surface has to say so rather
   * than presenting invented apps as downloadable.
   */
  placeholder: z.boolean(),
  installed: z.boolean(),
  installedVersion: z.string().nullable(),
});
export type StoreApp = z.infer<typeof StoreAppSchema>;

export const StoreInstallResultSchema = z.object({
  id: z.string(),
  installed: z.boolean(),
  installedVersion: z.string().nullable(),
  /** Set when the install failed; shown inline rather than thrown. */
  error: z.string().nullable(),
});

/* ------------------------------------------------------------------ *
 * Pinned rail shortcuts
 * ------------------------------------------------------------------ */

export const PinnedLinkSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  position: z.number().int().nonnegative(),
});
export type PinnedLink = z.infer<typeof PinnedLinkSchema>;

/* ------------------------------------------------------------------ *
 * Cookie manager
 * ------------------------------------------------------------------ */

export const CookieOriginSchema = z.object({
  origin: z.string(),
  cookieCount: z.number().int().nonnegative(),
  /** True when any cookie on this origin is persistent (has an expiry). */
  hasPersistent: z.boolean(),
});
export type CookieOrigin = z.infer<typeof CookieOriginSchema>;

/* ------------------------------------------------------------------ *
 * Search
 * ------------------------------------------------------------------ */

export const SearchProviderSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Template containing %s, e.g. "https://www.google.com/search?q=%s". */
  urlTemplate: z.string(),
  favicon: z.string().nullable(),
});
export type SearchProvider = z.infer<typeof SearchProviderSchema>;

export const SearchResultSchema = z.object({
  title: z.string(),
  url: z.string(),
  description: z.string().nullable(),
  favicon: z.string().nullable(),
  /**
   * "internal" - one of the browser's own pages, offered when the person
   * starts typing `nexus://`. It is a suggestion like any other, so it
   * travels in the same list and the same keyboard handling.
   */
  kind: z.enum(["history", "bookmark", "engine", "suggestion", "internal"]),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

/* ------------------------------------------------------------------ *
 * Permissions
 * ------------------------------------------------------------------ */

export const PermissionRequestSchema = z.object({
  requestId: z.string(),
  origin: z.string(),
  permission: z.enum([
    "media",
    "geolocation",
    "notifications",
    "clipboard-read",
    "midi",
    "camera",
    "microphone",
    "display-capture",
    "openExternal",
    "fullscreen",
    "idle-detection",
    "pointerLock",
    "background-sync",
    "window-management",
  ]),
  /** Which of camera/microphone were asked for, for a precise prompt. */
  mediaTypes: z.array(z.enum(["video", "audio"])),
  detail: z.string().nullable(),
});
export type PermissionRequest = z.infer<typeof PermissionRequestSchema>;

/** A stored decision, surfaced so the user can review and revoke it. */
export const PermissionGrantSchema = z.object({
  origin: z.string(),
  permission: z.string(),
  granted: z.boolean(),
});
export type PermissionGrant = z.infer<typeof PermissionGrantSchema>;

/* ------------------------------------------------------------------ *
 * Addons (extensions + mods)
 * ------------------------------------------------------------------ */

export const AddonSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  description: z.string().nullable(),
  author: z.string(),
  enabled: z.boolean(),
  permissions: z.array(z.string()),
  /** Folder an unpacked extension was loaded from; null for built-ins. */
  source: z.string().nullable(),
  installedAt: z.coerce.date(),
});
export type Addon = z.infer<typeof AddonSchema>;

/* ------------------------------------------------------------------ *
 * AI
 * ------------------------------------------------------------------ */

export const AiChatMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.string(),
  createdAt: z.coerce.date(),
});
export type AiChatMessage = z.infer<typeof AiChatMessageSchema>;

export const AiChatSchema = z.object({
  id: z.string(),
  workspaceId: z.string().nullable(),
  title: z.string(),
  providerId: z.string(),
  model: z.string(),
  messages: z.array(AiChatMessageSchema),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type AiChat = z.infer<typeof AiChatSchema>;

export const AiProviderSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(["openai-compatible", "anthropic", "google", "ollama", "custom"]),
  baseUrl: z.string().nullable(),
  apiKey: z.string().nullable(),
  defaultModel: z.string().nullable(),
  enabled: z.boolean(),
});
export type AiProvider = z.infer<typeof AiProviderSchema>;

/* ------------------------------------------------------------------ *
 * Theming
 * ------------------------------------------------------------------ */

/**
 * Tokens are consumed by Tailwind as `rgb(var(--nx-bg) / <alpha-value>)`, so
 * each colour MUST be three space-separated 0-255 integers. Validating this
 * stops a theme author from writing `--nx-bg: #0b0d12` and silently breaking
 * every colour in the app.
 *
 * The component range is part of the pattern: a triplet like `300 0 0` is
 * well-formed text but not a colour, and CSS would clamp it to something the
 * author never chose.
 */
const RGB_COMPONENT = "(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
export const rgbTriplet = z
  .string()
  .regex(
    new RegExp(`^${RGB_COMPONENT} ${RGB_COMPONENT} ${RGB_COMPONENT}$`),
    "expected 'R G B' with 0-255 components",
  );

export const ThemeColorTokenSchema = rgbTriplet;

/**
 * Accent swatches offered next to the custom colour picker.
 *
 * Every entry is a `#rrggbb` string - the same shape the custom picker and the
 * settings schema accept - so the presets and the manual path go through one
 * validator rather than two.
 */
export const ACCENT_PRESETS = [
  { id: "nexus", name: "Nexus Green", hex: "#00e676" },
  { id: "emerald", name: "Emerald", hex: "#10b981" },
  { id: "cyan", name: "Cyan", hex: "#22d3ee" },
  { id: "azure", name: "Azure", hex: "#4f8cff" },
  { id: "violet", name: "Violet", hex: "#a78bfa" },
  { id: "amber", name: "Amber", hex: "#ffc400" },
  { id: "crimson", name: "Crimson", hex: "#ff4a6c" },
  { id: "rose", name: "Rose", hex: "#f472b6" },
] as const;

export const ThemeTokenSchema = z.object({
  bg: rgbTriplet,
  surface: rgbTriplet,
  surface2: rgbTriplet,
  border: rgbTriplet,
  fg: rgbTriplet,
  fgMuted: rgbTriplet,
  accent: rgbTriplet,
  accent2: rgbTriplet,
  success: rgbTriplet,
  warning: rgbTriplet,
  danger: rgbTriplet,
  shadowSm: z.string(),
  shadowMd: z.string(),
  shadowLg: z.string(),
  shadowGlow: z.string(),
  radiusSm: z.string(),
  radiusMd: z.string(),
  radiusLg: z.string(),
  radiusXl: z.string(),
  easeSnappy: z.string(),
  easeBouncy: z.string(),
  easeSmooth: z.string(),
});
export type ThemeTokens = z.infer<typeof ThemeTokenSchema>;

export const ThemeVariantSchema = z.enum(["dark", "light"]);
export type ThemeVariant = z.infer<typeof ThemeVariantSchema>;

export const ThemeSchema = z.object({
  id: z.string(),
  name: z.string(),
  variant: ThemeVariantSchema,
  author: z.string(),
  description: z.string().nullable(),
  tokens: ThemeTokenSchema,
});
export type Theme = z.infer<typeof ThemeSchema>;

/** The shipped green/black identity. */
export const NEXUS_NOCTURNE_TOKENS: ThemeTokens = {
  bg: "4 7 6",
  surface: "10 16 15",
  surface2: "17 27 25",
  border: "28 52 45",
  fg: "226 244 234",
  fgMuted: "126 160 144",
  accent: "0 230 118",
  accent2: "0 255 170",
  success: "0 230 118",
  warning: "255 196 0",
  danger: "255 74 108",
  shadowSm: "0 1px 2px rgb(0 0 0 / 0.5)",
  shadowMd: "0 6px 18px rgb(0 0 0 / 0.5)",
  shadowLg: "0 22px 60px rgb(0 0 0 / 0.62)",
  shadowGlow: "0 0 0 1px rgb(0 230 118 / 0.32), 0 0 26px rgb(0 230 118 / 0.16)",
  radiusSm: "6px",
  radiusMd: "10px",
  radiusLg: "16px",
  radiusXl: "22px",
  easeSnappy: "cubic-bezier(0.16, 1, 0.3, 1)",
  easeBouncy: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  easeSmooth: "cubic-bezier(0.4, 0, 0.2, 1)",
};

/**
 * "Vertex" - the deep matrix green.
 *
 * The id is kept so profiles that already stored it keep working; the tokens
 * are now entirely green/black. Previously this was a blue identity and it
 * was the only source of cool colour in the app.
 */
export const NEXUS_VERTEX_TOKENS: ThemeTokens = {
  bg: "2 6 4",
  surface: "8 16 11",
  surface2: "14 26 17",
  border: "24 50 32",
  fg: "216 240 220",
  fgMuted: "104 148 116",
  accent: "0 190 84",
  accent2: "0 240 140",
  success: "0 220 110",
  warning: "255 208 0",
  danger: "255 80 110",
  shadowSm: "0 0 0 1px rgb(0 190 84 / 0.14), 0 1px 2px rgb(0 0 0 / 0.65)",
  shadowMd: "0 0 26px rgb(0 190 84 / 0.16), 0 8px 26px rgb(0 0 0 / 0.62)",
  shadowLg: "0 0 52px rgb(0 190 84 / 0.22), 0 26px 70px rgb(0 0 0 / 0.7)",
  shadowGlow: "0 0 0 1px rgb(0 190 84 / 0.55), 0 0 22px rgb(0 190 84 / 0.32), 0 0 48px rgb(0 240 140 / 0.16)",
  radiusSm: "4px",
  radiusMd: "8px",
  radiusLg: "12px",
  radiusXl: "18px",
  easeSnappy: "cubic-bezier(0.16, 1, 0.3, 1)",
  easeBouncy: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  easeSmooth: "cubic-bezier(0.65, 0, 0.35, 1)",
};

/**
 * "Obsidian" - the monochrome identity, and the default.
 *
 * Black and white, in the way OpenAI's interface is: a near-black field, a
 * hairline grey for edges, and white for anything that matters. The accent
 * IS the foreground, so "emphasis" stops being a colour and becomes a
 * question of weight and contrast.
 *
 * The three semantic colours are the only chroma in the palette, and they
 * are deliberately desaturated. A browser has to be able to say "this is
 * blocked" and "this is fine" at a glance, and doing that with a red that
 * shouts would undo the whole point of the theme. So the red is quiet, and
 * it is used only where it means something.
 *
 * Because every colour in the application is a token, switching to this
 * theme restyles the entire product - every glow, every gradient, every
 * hairline - without a single component being touched.
 */
export const NEXUS_OBSIDIAN_TOKENS: ThemeTokens = {
  bg: "10 10 10",
  surface: "20 20 20",
  surface2: "28 28 28",
  border: "44 44 44",
  fg: "245 245 245",
  fgMuted: "140 140 140",
  accent: "255 255 255",
  accent2: "214 214 214",
  success: "126 186 145",
  warning: "212 176 96",
  danger: "214 112 120",
  shadowSm: "0 1px 2px rgb(0 0 0 / 0.6)",
  shadowMd: "0 8px 24px rgb(0 0 0 / 0.6)",
  shadowLg: "0 28px 72px rgb(0 0 0 / 0.72)",
  shadowGlow: "0 0 0 1px rgb(255 255 255 / 0.22), 0 0 24px rgb(255 255 255 / 0.08)",
  radiusSm: "6px",
  radiusMd: "10px",
  radiusLg: "14px",
  radiusXl: "20px",
  easeSnappy: "cubic-bezier(0.16, 1, 0.3, 1)",
  easeBouncy: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  easeSmooth: "cubic-bezier(0.4, 0, 0.2, 1)",
};

/**
 * "Apex" - the flagship green identity.
 *
 * Two greens rather than green-and-blue: accent is a bright emerald and
 * accent2 is a lime, so layered glows still read as depth without any cool
 * colour entering the palette.
 */
export const NEXUS_APEX_TOKENS: ThemeTokens = {
  bg: "3 6 4",
  surface: "9 15 12",
  surface2: "16 26 19",
  border: "27 50 36",
  fg: "222 244 226",
  fgMuted: "118 155 128",
  accent: "0 245 140",
  accent2: "176 255 60",
  success: "0 245 140",
  warning: "255 200 0",
  danger: "255 72 112",
  shadowSm: "0 0 0 1px rgb(0 245 140 / 0.13), 0 1px 3px rgb(0 0 0 / 0.65)",
  shadowMd: "0 0 28px rgb(0 245 140 / 0.15), 0 10px 30px rgb(0 0 12 / 0.6)",
  shadowLg: "0 0 56px rgb(0 245 140 / 0.2), 0 0 110px rgb(176 255 60 / 0.12), 0 28px 76px rgb(0 0 0 / 0.72)",
  shadowGlow: "0 0 0 1px rgb(0 245 140 / 0.5), 0 0 20px rgb(0 245 140 / 0.32), 0 0 52px rgb(176 255 60 / 0.18)",
  radiusSm: "5px",
  radiusMd: "9px",
  radiusLg: "15px",
  radiusXl: "20px",
  easeSnappy: "cubic-bezier(0.16, 1, 0.3, 1)",
  easeBouncy: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  easeSmooth: "cubic-bezier(0.5, 0, 0.2, 1)",
};

/**
 * "Daylight" - the clean light identity.
 *
 * A near-white field with a faint green cast, white raised surfaces and a
 * deep green accent. The accent is deliberately dark rather than the
 * fluorescent green of the dark themes: on a light field a bright green is
 * barely visible, and the same hue at ~35% lightness clears the 4.5:1 text
 * contrast bar on all three surfaces instead of failing it.
 */
export const NEXUS_DAYLIGHT_TOKENS: ThemeTokens = {
  bg: "250 251 250",
  surface: "255 255 255",
  surface2: "240 244 241",
  border: "196 205 199",
  fg: "16 24 20",
  fgMuted: "82 96 89",
  accent: "0 128 64",
  accent2: "0 110 100",
  success: "0 122 61",
  warning: "146 64 14",
  danger: "190 18 60",
  shadowSm: "0 1px 2px rgb(16 24 20 / 0.08)",
  shadowMd: "0 6px 18px rgb(16 24 20 / 0.1), 0 2px 6px rgb(16 24 20 / 0.06)",
  shadowLg: "0 22px 60px rgb(16 24 20 / 0.14), 0 8px 24px rgb(16 24 20 / 0.08)",
  shadowGlow: "0 0 0 1px rgb(0 128 64 / 0.3), 0 0 26px rgb(0 128 64 / 0.14)",
  radiusSm: "6px",
  radiusMd: "10px",
  radiusLg: "16px",
  radiusXl: "22px",
  easeSnappy: "cubic-bezier(0.16, 1, 0.3, 1)",
  easeBouncy: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  easeSmooth: "cubic-bezier(0.4, 0, 0.2, 1)",
};

/**
 * "Paper" - the warm neutral light identity.
 *
 * Newsprint rather than glass: a warm off-white field, cream raised surfaces
 * and an ink-brown accent. Every colour carries a little of the same warmth
 * so nothing reads as a cool grey left over from the dark themes, and the
 * browns are dark enough that the accent still works as a text colour.
 */
export const NEXUS_PAPER_TOKENS: ThemeTokens = {
  bg: "246 242 235",
  surface: "252 249 243",
  surface2: "238 232 221",
  border: "203 193 176",
  fg: "48 42 32",
  fgMuted: "104 92 72",
  accent: "140 70 20",
  accent2: "94 61 34",
  success: "36 110 60",
  warning: "146 80 0",
  danger: "172 32 48",
  shadowSm: "0 1px 2px rgb(60 48 30 / 0.1)",
  shadowMd: "0 6px 18px rgb(60 48 30 / 0.12), 0 2px 6px rgb(60 48 30 / 0.07)",
  shadowLg: "0 22px 60px rgb(60 48 30 / 0.16), 0 8px 24px rgb(60 48 30 / 0.09)",
  shadowGlow: "0 0 0 1px rgb(140 70 20 / 0.3), 0 0 26px rgb(140 70 20 / 0.14)",
  radiusSm: "5px",
  radiusMd: "9px",
  radiusLg: "14px",
  radiusXl: "20px",
  easeSnappy: "cubic-bezier(0.16, 1, 0.3, 1)",
  easeBouncy: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  easeSmooth: "cubic-bezier(0.4, 0, 0.2, 1)",
};

/** Every theme that ships with the app, in menu order. */
export const SHIPPED_THEMES: ReadonlyArray<{
  id: string;
  name: string;
  description: string;
  variant: ThemeVariant;
  tokens: ThemeTokens;
}> = [
  {
    id: "nexus-obsidian",
    name: "Obsidian",
    description: "Black and white. The Nexus identity, in monochrome.",
    variant: "dark",
    tokens: NEXUS_OBSIDIAN_TOKENS,
  },
  {
    id: "nexus-apex",
    name: "Apex",
    description: "Emerald and lime on black - the original Nexus identity.",
    variant: "dark",
    tokens: NEXUS_APEX_TOKENS,
  },
  {
    id: "nexus-nocturne",
    name: "Nocturne",
    description: "The classic Nexus green-on-black.",
    variant: "dark",
    tokens: NEXUS_NOCTURNE_TOKENS,
  },
  {
    id: "nexus-vertex",
    name: "Vertex",
    description: "Deep matrix green, darker and lower contrast.",
    variant: "dark",
    tokens: NEXUS_VERTEX_TOKENS,
  },
  {
    id: "nexus-daylight",
    name: "Daylight",
    description: "Clean, high-contrast light theme with a deep green accent.",
    variant: "light",
    tokens: NEXUS_DAYLIGHT_TOKENS,
  },
  {
    id: "nexus-paper",
    name: "Paper",
    description: "Warm neutral light theme - newsprint instead of glass.",
    variant: "light",
    tokens: NEXUS_PAPER_TOKENS,
  },
];
