import { z } from "zod";
import {
  TabSchema,
  WorkspaceSchema,
  BookmarkSchema,
  HistoryEntrySchema,
  DownloadSchema,
  SettingsSchema,
  SearchResultSchema,
  PermissionRequestSchema,
  AddonSchema,
  AiChatSchema,
  AiProviderSchema,
  ThemeSchema,
  StoreAppSchema,
  AuthGateStateSchema,
  AuthAccountSchema,
  AuthSignInResultSchema,
  AuthAttemptSchema,
  PermissionGrantSchema,
  ContextMenuItemSchema,
  ProfileSchema,
} from "./browser";

/* ------------------------------ tabs ------------------------------ */

const TabIdInput = z.object({ tabId: z.string() });

export const TabsCreateInputSchema = z.object({
  workspaceId: z.string(),
  url: z.string().optional(),
  active: z.boolean().optional(),
  pinned: z.boolean().optional(),
  background: z.boolean().optional(),
});
export const TabsCreateResultSchema = TabSchema;

export const TabsListInputSchema = z.object({
  workspaceId: z.string().optional(),
});
export const TabsListResultSchema = z.array(TabSchema);

export const TabsActivateResultSchema = TabSchema;

export const TabsNavigateInputSchema = z.object({
  tabId: z.string(),
  url: z.string(),
});

export const TabsUpdateInputSchema = z.object({
  tabId: z.string(),
  patch: z.object({
    title: z.string().optional(),
    url: z.string().optional(),
    favicon: z.string().nullable().optional(),
    isPinned: z.boolean().optional(),
    isMuted: z.boolean().optional(),
    isLoading: z.boolean().optional(),
  }),
});

export const TabsMoveInputSchema = z.object({
  workspaceId: z.string(),
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
});

/**
 * The rectangle (in CSS pixels, relative to the window) where the active tab's
 * WebContentsView should be composited. The chrome reports this so a persistent
 * sidebar can occupy the left edge without covering the page.
 */
export const ContentBoundsSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
});

/* ---------------------------- windows ----------------------------- */

export const WindowsCreateInputSchema = z.object({
  workspaceId: z.string().optional(),
  bounds: z
    .object({
      x: z.number().optional(),
      y: z.number().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
    })
    .optional(),
});
export const WindowsCreateResultSchema = z.object({ windowId: z.number().int() });
export const WindowsCloseResultSchema = z.object({ closed: z.boolean() });

/** Frameless-window chrome needs to know live state to draw its buttons. */
export const WindowStateResultSchema = z.object({
  maximized: z.boolean(),
  fullScreen: z.boolean(),
  focused: z.boolean(),
});
export const WindowsListResultSchema = z.array(
  z.object({
    windowId: z.number().int(),
    workspaceId: z.string(),
    /**
     * The workspace's display name, so the window manager can show something a
     * person recognises instead of a raw id.
     */
    workspaceName: z.string().nullable(),
    focused: z.boolean(),
  }),
);

/* --------------------------- workspaces --------------------------- */

export const WorkspacesCreateInputSchema = z.object({
  profileId: z.string(),
  name: z.string(),
  color: z.string().optional(),
  position: z.number().int().nonnegative().optional(),
});
export const WorkspaceIdInputSchema = z.object({ workspaceId: z.string() });
export const WorkspacesUpdateInputSchema = z.object({
  workspaceId: z.string(),
  patch: z.object({
    name: z.string().optional(),
    color: z.string().optional(),
    icon: z.string().nullable().optional(),
    isPinned: z.boolean().optional(),
  }),
});
export const WorkspacesReorderInputSchema = z.object({
  profileId: z.string(),
  order: z.array(z.string()),
});

/* ---------------------------- bookmarks --------------------------- */

export const BookmarksListResultSchema = z.array(BookmarkSchema);
export const BookmarkCreateInputSchema = z.object({
  parentId: z.string().nullable(),
  title: z.string(),
  url: z.string().nullable(),
  folder: z.boolean().optional(),
});
export const BookmarkUpdateInputSchema = z.object({
  id: z.string(),
  patch: z.object({
    title: z.string().optional(),
    url: z.string().nullable().optional(),
    parentId: z.string().nullable().optional(),
    /** Position among its siblings. Reordering is a swap of two of these. */
    orderIndex: z.number().int().nonnegative().optional(),
  }),
});
export const BookmarkIdInputSchema = z.object({ id: z.string() });

/* ----------------------------- history ---------------------------- */

export const HistorySearchInputSchema = z.object({
  query: z.string(),
  limit: z.number().int().positive().max(500).optional(),
});
export const HistorySearchResultSchema = z.array(HistoryEntrySchema);
export const HistoryIdInputSchema = z.object({ id: z.string() });

/* ---------------------------- downloads --------------------------- */

export const DownloadsListResultSchema = z.array(DownloadSchema);
export const DownloadIdInputSchema = z.object({ id: z.string() });

/*
 * The plaintext password API is gone.
 *
 * The vault replaced it, and it wrote credentials to disk unencrypted. Its
 * schemas went with it so there is no way to reintroduce that path by
 * accident.
 */

/* ----------------------------- dialogs ---------------------------- */

export const DialogsAlertInputSchema = z.object({
  title: z.string(),
  message: z.string(),
});
export const DialogsConfirmInputSchema = z.object({
  title: z.string(),
  message: z.string(),
});
export const DialogsPromptInputSchema = z.object({
  title: z.string(),
  message: z.string(),
  default: z.string().optional(),
});
export const DialogsPromptResultSchema = z.string().nullable();

/* ------------------------------ os/os ----------------------------- */

export const OsInfoResultSchema = z.object({
  platform: z.enum(["win32", "darwin", "linux"]),
  release: z.string(),
  arch: z.enum(["x64", "arm64", "ia32"]),
  cpuCount: z.number().int().positive(),
  totalMemBytes: z.number().nonnegative(),
});

/* ------------------------------ shell ----------------------------- */

export const ShellOpenExternalInputSchema = z.object({
  /** Restricted to http(s) and mailto at the handler; never file:// or custom schemes. */
  url: z.string(),
});
export const ShellOpenPathInputSchema = z.object({ path: z.string() });

/* ------------------------------ search ---------------------------- */

export const SearchQueryInputSchema = z.object({
  query: z.string(),
  limit: z.number().int().positive().max(20).optional(),
});
export const SearchEngineSchema = z.object({
  id: z.string(),
  name: z.string(),
  urlTemplate: z.string(),
});
export type SearchEngine = z.infer<typeof SearchEngineSchema>;

/* ----------------------------- settings --------------------------- */

export const SettingsUpdateInputSchema = z.object({
  patch: SettingsSchema.partial(),
});

/* ------------------------------ addons ---------------------------- */

export const AddonsListResultSchema = z.array(AddonSchema);
export const AddonIdInputSchema = z.object({ id: z.string() });

/* -------------------------- Nexus Store ---------------------------- */

export const StoreInstallResultSchema = z.object({
  id: z.string(),
  installed: z.boolean(),
  installedVersion: z.string().nullable(),
  error: z.string().nullable(),
});

/* --------------------------- pinned links -------------------------- */

export const PinnedLinkSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  position: z.number().int().nonnegative(),
});

/* --------------------------- firewall rules -------------------------- */

export const FirewallRuleSchema = z.object({
  id: z.string(),
  pattern: z.string(),
  isRegex: z.boolean(),
  action: z.enum(["block", "allow"]),
  reason: z.string(),
  createdAt: z.number(),
});
export type FirewallRule = z.infer<typeof FirewallRuleSchema>;

/* --------------------------- dashboard documents -------------------------- */

export const DashboardDocumentSchema = z.object({
  id: z.string(),
  type: z.enum(["doc", "presentation", "form"]),
  title: z.string(),
  content: z.any(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type DashboardDocument = z.infer<typeof DashboardDocumentSchema>;

/* -------------------------- cookie manager ------------------------- */

export const CookieOriginSchema = z.object({
  origin: z.string(),
  cookieCount: z.number().int().nonnegative(),
  hasPersistent: z.boolean(),
});

/* --------------------------- memory panel -------------------------- */

export const MemoryStatsSchema = z.object({
  totalPrivateBytes: z.number().nonnegative(),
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

/** Where the key lives and how many records are sealed under it. */
export const VaultStatusSchema = z.object({
  enabled: z.boolean(),
  backend: z.enum(["safeStorage", "derived"]),
  encryptedSecrets: z.number().int().nonnegative(),
  vaultLocation: z.string(),
});

/* ------------------------------ security ---------------------------- */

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
  findings: z.array(
    z.object({
      id: z.string(),
      severity: z.enum(["info", "warn", "critical"]),
      message: z.string(),
    }),
  ),
});

/** A credential as the renderer sees it: never carries the secret. */
export const PasswordViewSchema = z.object({
  id: z.string(),
  origin: z.string(),
  username: z.string(),
  displayName: z.string().nullable(),
  lastUsedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  masked: z.string(),
});

/* -------------------------------- ai ------------------------------ */

export const AiChatInputSchema = z.object({
  chatId: z.string().nullable(),
  providerId: z.string(),
  model: z.string(),
  messages: z.array(
    z.object({
      role: z.enum(["system", "user", "assistant", "tool"]),
      content: z.string(),
    }),
  ),
  context: z
    .object({
      url: z.string().optional(),
      title: z.string().optional(),
      selection: z.string().optional(),
    })
    .optional(),
});
export const AiChatResultSchema = z.object({ content: z.string() });
export const AiChatsResultSchema = z.array(AiChatSchema);
export const AiProvidersResultSchema = z.array(AiProviderSchema);

/* ------------------------------ themes ---------------------------- */

export const ThemesListResultSchema = z.array(ThemeSchema);
export const ThemeIdInputSchema = z.object({ id: z.string() });

/* ------------------------------- vpn ------------------------------ */

export const VpnStatusSchema = z.object({
  connected: z.boolean(),
  region: z.string(),
  virtualIp: z.string().nullable(),
  since: z.coerce.date().nullable(),
});

/** Tunnel provider configuration. Backed by services/tunnel.ts. */
export const TunnelConfigSchema = z.object({
  mode: z.enum(["off", "proxy", "external-app"]),
  proxyUrl: z.string().nullable(),
  bypass: z.array(z.string()),
  killSwitch: z.boolean(),
  connected: z.boolean(),
  exitLabel: z.string().nullable(),
  lastError: z.string().nullable(),
});

export const TunnelConfigureInputSchema = z.object({
  mode: z.enum(["off", "proxy", "external-app"]),
  proxyUrl: z.string().nullable().optional(),
  bypass: z.array(z.string()).optional(),
  killSwitch: z.boolean().optional(),
});
export const VpnConnectInputSchema = z.object({ region: z.string() });

/* ------------------------------ google ---------------------------- */

export const GoogleStatusSchema = z.object({
  signedIn: z.boolean(),
  email: z.string().nullable(),
  name: z.string().nullable(),
  picture: z.string().nullable(),
});

/* --------------------------- new features --------------------------- */

const TabIdOnlyInputSchema = z.object({ tabId: z.string() });

export const FindInPageInputSchema = z.object({
  query: z.string(),
  forward: z.boolean().optional(),
  findNext: z.boolean().optional(),
});
export const FindInPageResultSchema = z.object({
  active: z.number().int(),
  matches: z.number().int(),
  selection: z.string(),
});

export const SearchAcrossTabsInputSchema = z.object({
  query: z.string(),
  limit: z.number().int().positive().max(50).optional(),
});
export const SearchAcrossTabsResultSchema = z.array(
  z.object({
    tabId: z.string(),
    title: z.string(),
    url: z.string(),
    matches: z.number().int().nonnegative(),
    excerpt: z.string(),
  }),
);

export const ShieldStatsSchema = z.object({
  blocked: z.number().int().nonnegative(),
  rules: z.number().int().nonnegative(),
  listsLoaded: z.number().int().nonnegative(),
  enabled: z.boolean(),
  loading: z.boolean(),
});

export const TabGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  tabIds: z.array(z.string()),
  collapsed: z.boolean(),
});
export const TabGroupInputSchema = z.object({
  name: z.string().optional(),
  color: z.string().optional(),
  tabIds: z.array(z.string()).min(1),
});
export const TabGroupRenameInputSchema = z.object({
  groupId: z.string(),
  name: z.string(),
  color: z.string().optional(),
  collapsed: z.boolean().optional(),
});

export const CaptureResultSchema = z.object({
  path: z.string(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
});

export const ClearDataInputSchema = z.object({
  history: z.boolean().optional(),
  downloads: z.boolean().optional(),
  cookies: z.boolean().optional(),
  cache: z.boolean().optional(),
});

/* ----------------------------- split view ----------------------------- */

export const SplitViewInputSchema = z.object({
  primaryTabId: z.string(),
  secondaryTabId: z.string(),
  /** Fraction of the page area given to the primary tab (0.2 - 0.8). */
  ratio: z.number().min(0.2).max(0.8).optional(),
});

export const SplitViewStateSchema = z.object({
  primaryTabId: z.string().nullable(),
  secondaryTabId: z.string().nullable(),
  ratio: z.number(),
});

/* --------------------------- recently closed --------------------------- */

export const ClosedTabSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  closedAt: z.coerce.date(),
});
export const RecentlyClosedSchema = z.array(ClosedTabSchema);

/* ------------------------------ reader mode ------------------------------ */

/** Main-article content pulled out of a page for distraction-free reading. */
export const ArticleSchema = z.object({
  title: z.string(),
  byline: z.string().nullable(),
  siteName: z.string().nullable(),
  text: z.string(),
  wordCount: z.number().int().nonnegative(),
  url: z.string(),
  /** False when the page is too sparse to be worth reading. */
  readable: z.boolean(),
});

/* ================================================================== *
 * Channel registry
 * ================================================================== */

export const IpcChannelSchema = {
  /* tabs */
  "tabs:create": { input: TabsCreateInputSchema, result: TabsCreateResultSchema },
  "tabs:list": { input: TabsListInputSchema, result: TabsListResultSchema },
  "tabs:activate": { input: TabIdInput, result: TabsActivateResultSchema },
  "tabs:close": { input: TabIdInput, result: TabsCreateResultSchema.nullable() },
  "tabs:navigate": { input: TabsNavigateInputSchema, result: z.void() },
  "tabs:reload": { input: TabIdInput.partial(), result: z.void() },
  "tabs:goBack": { input: TabIdInput.partial(), result: z.void() },
  "tabs:goForward": { input: TabIdInput.partial(), result: z.void() },
  "tabs:update": { input: TabsUpdateInputSchema, result: z.void() },
  "tabs:move": { input: TabsMoveInputSchema, result: z.array(TabSchema) },
  "tabs:setContentBounds": { input: ContentBoundsSchema, result: z.void() },
  "tabs:pin": { input: TabIdInput, result: z.void() },
  "tabs:mute": { input: TabIdInput, result: z.void() },

  /* windows */
  "windows:create": { input: WindowsCreateInputSchema, result: WindowsCreateResultSchema },
  "windows:close": { input: z.object({ windowId: z.number().int() }), result: WindowsCloseResultSchema },
  "windows:list": { input: z.void(), result: WindowsListResultSchema },
  "windows:minimize": { input: z.void(), result: z.void() },
  "windows:toggleMaximize": { input: z.void(), result: WindowStateResultSchema },
  "windows:focus": { input: z.object({ windowId: z.number().int() }), result: z.void() },
  "windows:tile": { input: z.void(), result: z.void() },
  "windows:cascade": { input: z.void(), result: z.void() },
  /** Snap a window to a screen edge. */
  "windows:snap": {
    input: z.object({
      edge: z.enum(["left", "right", "top", "bottom", "maximize"]),
    }),
    result: z.void(),
  },

  /* workspaces */
  "workspaces:list": { input: z.object({ profileId: z.string() }), result: z.array(WorkspaceSchema) },
  "workspaces:create": { input: WorkspacesCreateInputSchema, result: WorkspaceSchema },
  "workspaces:update": { input: WorkspacesUpdateInputSchema, result: WorkspaceSchema },
  "workspaces:switch": { input: WorkspaceIdInputSchema, result: WorkspaceSchema },
  "workspaces:delete": { input: WorkspaceIdInputSchema, result: z.void() },
  "workspaces:reorder": { input: WorkspacesReorderInputSchema, result: z.array(WorkspaceSchema) },

  /* bookmarks */
  "bookmarks:list": { input: z.void(), result: BookmarksListResultSchema },
  "bookmarks:create": { input: BookmarkCreateInputSchema, result: BookmarkSchema },
  "bookmarks:update": { input: BookmarkUpdateInputSchema, result: BookmarkSchema },
  "bookmarks:delete": { input: BookmarkIdInputSchema, result: z.void() },

  /* history */
  "history:search": { input: HistorySearchInputSchema, result: HistorySearchResultSchema },
  "history:delete": { input: HistoryIdInputSchema, result: z.void() },
  "history:clear": { input: z.void(), result: z.void() },

  /* downloads */
  "downloads:list": { input: z.void(), result: DownloadsListResultSchema },
  "downloads:clear": { input: z.void(), result: z.void() },
  "downloads:cancel": { input: DownloadIdInputSchema, result: z.void() },
  "downloads:pause": { input: DownloadIdInputSchema, result: DownloadSchema },
  "downloads:resume": { input: DownloadIdInputSchema, result: DownloadSchema },
  "downloads:chooseDir": {
    input: z.void(),
    result: z.object({ path: z.string().nullable() }),
  },
  "downloads:open": { input: DownloadIdInputSchema, result: z.void() },

  /*
   * The `passwords:*` channels are gone.
   *
   * They wrote credentials in PLAINTEXT. The vault replaced them, and leaving
   * them registered meant a second, worse route for a password to reach the
   * disk - one that skipped the encryption entirely.
   */

  /* dialogs */
  "dialogs:alert": { input: DialogsAlertInputSchema, result: z.void() },
  "dialogs:confirm": { input: DialogsConfirmInputSchema, result: z.boolean() },
  "dialogs:prompt": { input: DialogsPromptInputSchema, result: DialogsPromptResultSchema },

  /* os / shell */
  "os:info": { input: z.void(), result: OsInfoResultSchema },
  "shell:openExternal": { input: ShellOpenExternalInputSchema, result: z.void() },
  "shell:openPath": { input: ShellOpenPathInputSchema, result: z.void() },

  /* -------------------------------- vpn -------------------------------- */
  /**
   * Everything needed to connect a provider the user already pays for.
   *
   * Nexus cannot raise a tunnel - that needs a privileged driver - so these
   * are directory, parse and handoff operations. The commands they return are
   * shown to the user rather than executed: spawning a VPN client from the
   * browser process would let a downloaded file reconfigure the machine's
   * networking with no confirmation.
   */
  "vpn:catalog": {
    input: z.void(),
    result: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        freeTier: z.string(),
        protocols: z.array(
          z.enum(["wireguard", "openvpn", "ikev2", "l2tp", "pptp", "socks5", "warp"]),
        ),
        whereToFind: z.string(),
        note: z.string().optional(),
        site: z.string(),
      }),
    ),
  },
  /** Everything installed that could raise a tunnel on this machine. */
  "vpn:tools": {
    input: z.void(),
    result: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        kind: z.enum(["cli", "gui", "os"]),
        found: z.boolean(),
        path: z.string().nullable(),
        version: z.string().nullable(),
        platforms: z.array(z.enum(["win32", "darwin", "linux"])),
        hint: z.string(),
      }),
    ),
  },
  /** Parse a WireGuard / OpenVPN / IKEv2 profile. Secrets are never returned. */
  "vpn:parseProfile": {
    input: z.object({ file: z.string() }),
    result: z.object({
      file: z.string(),
      protocol: z.enum(["wireguard", "openvpn", "ikev2", "l2tp", "pptp", "socks5", "warp"]),
      name: z.string(),
      remote: z.string().nullable(),
      summary: z.array(z.string()),
      hasCredential: z.boolean(),
      /** Which provider this endpoint belongs to, when it can be told. */
      source: z.enum(["proton", "unknown"]),
      warnings: z.array(z.string()),
    }),
  },
  /** The exact steps and commands to connect this profile on this machine. */
  "vpn:plan": {
    input: z.object({ file: z.string() }),
    result: z.object({
      target: z.object({ id: z.string(), name: z.string() }).nullable(),
      steps: z.array(
        z.object({
          n: z.number().int(),
          title: z.string(),
          command: z.string().nullable(),
          why: z.string(),
          optional: z.boolean().optional(),
        }),
      ),
      blockers: z.array(z.string()),
      notes: z.array(z.string()),
    }),
  },
  /* ------------------------------ proton ------------------------------ */
  /**
   * What is actually possible on this machine for Proton VPN.
   *
   * A browser cannot raise a VPN tunnel itself - that needs a privileged
   * kernel driver. This reports what tooling exists so the UI can be honest
   * rather than showing a connected state that protects nothing.
   */
  "proton:status": {
    input: z.void(),
    result: z.object({
      clients: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          found: z.boolean(),
          path: z.string().nullable(),
        }),
      ),
      proxies: z.array(z.object({ port: z.number().int(), open: z.boolean() })),
      suggestedProxy: z.string().nullable(),
      canRaiseTunnel: z.boolean(),
      verdict: z.string(),
    }),
  },
  /* ---------------------------- profiles ---------------------------- */
  "profiles:list": { input: z.void(), result: z.array(ProfileSchema) },
  "profiles:create": {
    input: z.object({
      name: z.string(),
      email: z.string().nullable().optional(),
      avatar: z.string().nullable().optional(),
      color: z.string().nullable().optional(),
      themeId: z.string().nullable().optional(),
    }),
    result: ProfileSchema,
  },
  "profiles:update": {
    input: z.object({
      id: z.string(),
      patch: z.object({
        name: z.string().optional(),
        email: z.string().nullable().optional(),
        avatar: z.string().nullable().optional(),
        color: z.string().optional(),
        syncEnabled: z.boolean().optional(),
        themeId: z.string().nullable().optional(),
      }),
    }),
    result: ProfileSchema,
  },
  "profiles:delete": { input: z.object({ id: z.string() }), result: z.void() },
  /**
   * Switch to a profile.
   *
   * The target needs its own session partition, theme and vault, none of which
   * can be swapped inside a live window - so a window is opened for it and the
   * current one is closed.
   */
  "profiles:switch": { input: z.object({ id: z.string() }), result: ProfileSchema },
  /* search */
  "search:query": { input: SearchQueryInputSchema, result: z.array(SearchResultSchema) },
  "search:engines": { input: z.void(), result: z.array(SearchEngineSchema) },
  "search:addEngine": {
    input: z.object({ name: z.string(), urlTemplate: z.string() }),
    result: SearchEngineSchema,
  },
  "search:removeEngine": { input: AddonIdInputSchema, result: z.void() },

  /* settings */
  "settings:get": { input: z.void(), result: SettingsSchema },
  "settings:update": { input: SettingsUpdateInputSchema, result: SettingsSchema },

  /* addons */
  "addons:list": { input: z.void(), result: AddonsListResultSchema },
  "addons:setEnabled": { input: z.object({ id: z.string(), enabled: z.boolean() }), result: AddonSchema },
  "addons:uninstall": { input: AddonIdInputSchema, result: z.void() },
  "addons:install": {
    input: z.object({ dir: z.string() }),
    result: z.object({
      id: z.string(),
      name: z.string(),
      version: z.string(),
      description: z.string().nullable(),
      author: z.string(),
      permissions: z.array(z.string()),
      contentScripts: z.number().int().nonnegative(),
      backgroundDeclared: z.boolean(),
    }),
  },
  /** Inspect a folder without installing it. */
  "addons:inspect": {
    input: z.object({ dir: z.string() }),
    result: z.object({
      name: z.string(),
      version: z.string(),
      description: z.string().nullable(),
      permissions: z.array(z.string()),
      contentScripts: z.number().int().nonnegative(),
      backgroundDeclared: z.boolean(),
    }),
  },

  /* ------------------------------- Nexus Store ------------------------------ */
  "store:list": { input: z.void(), result: z.array(StoreAppSchema) },
  "store:install": {
    input: z.object({ id: z.string() }),
    result: StoreInstallResultSchema,
  },
  "store:uninstall": { input: AddonIdInputSchema, result: StoreInstallResultSchema },
  "store:launch": { input: AddonIdInputSchema, result: z.void() },

  /* --------------------------- pinned rail links ---------------------------- */
  "pinned:list": { input: z.void(), result: z.array(PinnedLinkSchema) },
  "pinned:add": {
    input: z.object({ title: z.string(), url: z.string() }),
    result: PinnedLinkSchema,
  },
  "pinned:remove": { input: AddonIdInputSchema, result: z.void() },
  "pinned:reorder": {
    input: z.object({ order: z.array(z.string()) }),
    result: z.array(PinnedLinkSchema),
  },
  "dashboard:list": {
    input: z.void(),
    result: z.object({ documents: z.array(DashboardDocumentSchema) }),
  },
  "dashboard:listByType": {
    input: z.object({ type: z.enum(["doc", "presentation", "form"]) }),
    result: z.object({ documents: z.array(DashboardDocumentSchema) }),
  },
  "dashboard:get": {
    input: z.object({ id: z.string() }),
    result: z.object({ document: DashboardDocumentSchema.nullable() }),
  },
  "dashboard:create": {
    input: z.object({
      type: z.enum(["doc", "presentation", "form"]),
      title: z.string().min(1).max(200),
      content: z.any().optional(),
    }),
    result: z.object({ document: DashboardDocumentSchema }),
  },
  "dashboard:update": {
    input: z.object({
      id: z.string(),
      title: z.string().min(1).max(200).optional(),
      content: z.any().optional(),
    }),
    result: z.object({ document: DashboardDocumentSchema }),
  },
  "dashboard:delete": {
    input: z.object({ id: z.string() }),
    result: z.object({ ok: z.boolean() }),
  },
  "dashboard:counts": {
    input: z.void(),
    result: z.object({
      doc: z.number().int(),
      presentation: z.number().int(),
      form: z.number().int(),
    }),
  },

  /* ------------------------------ firewall ------------------------------ */
  "firewall:list": { input: z.void(), result: z.array(FirewallRuleSchema) },
  "firewall:add": {
    input: z.object({
      pattern: z.string(),
      isRegex: z.boolean(),
      action: z.enum(["block", "allow"]),
      reason: z.string().optional(),
    }),
    result: FirewallRuleSchema,
  },
  "firewall:remove": { input: z.object({ id: z.string() }), result: z.object({ ok: z.boolean() }) },
  "firewall:check": {
    input: z.object({ url: z.string() }),
    result: z.object({ action: z.enum(["block", "allow"]) }),
  },

  /* -------------------------------- tor -------------------------------- */
  "tor:status": {
    input: z.void(),
    result: z.object({
      enabled: z.boolean(),
      proxy: z.string().nullable(),
    }),
  },

  /* --------------------------- fingerprinting --------------------------- */
  "fingerprinting:status": {
    input: z.void(),
    result: z.object({
      enabled: z.boolean(),
      reduceUserAgent: z.boolean(),
    }),
  },

  /* ----------------------------- cookie manager ----------------------------- */
  "cookies:origins": { input: z.void(), result: z.array(CookieOriginSchema) },
  "cookies:clearOrigin": {
    input: z.object({ origin: z.string() }),
    result: z.array(CookieOriginSchema),
  },
  "cookies:clearAll": { input: z.void(), result: z.array(CookieOriginSchema) },

  /* ------------------------------ memory panel ------------------------------ */
  "system:memory": { input: z.void(), result: MemoryStatsSchema },

  /* --------------------------- developer pages ----------------------------- */
  /**
   * What is running.
   *
   * The `chrome://version` equivalent. Every number here is read from the
   * process at the moment it is asked for, not baked into a constant.
   */
  "system:version": {
    input: z.void(),
    result: z.object({
      app: z.string(),
      electron: z.string(),
      chrome: z.string(),
      node: z.string(),
      v8: z.string(),
      platform: z.string(),
      arch: z.string(),
      release: z.string(),
      locale: z.string(),
      userAgent: z.string(),
    }),
  },
  /**
   * The graphics stack.
   *
   * The `chrome://gpu` equivalent, built on Electron's own public API rather
   * than Chromium's internal page, which does not exist here.
   */
  "system:gpu": {
    input: z.void(),
    result: z.object({
      /** Feature-by-feature status, e.g. "webgl": "enabled_software". */
      features: z.record(z.string(), z.string()),
      /** The adapter, when one could be identified. */
      vendor: z.string().nullable(),
      renderer: z.string().nullable(),
      device: z.string().nullable(),
      driverVersion: z.string().nullable(),
      /** False when the browser is running without a GPU. */
      hardwareAcceleration: z.boolean(),
    }),
  },
  /**
   * The request log.
   *
   * The `chrome://net-internals` equivalent: every request the browser has
   * made, newest first, with the status and the time it took.
   */
  "net:log": {
    input: z.void(),
    result: z.array(
      z.object({
        id: z.number().int(),
        url: z.string(),
        method: z.string(),
        status: z.number().int().nullable(),
        resourceType: z.string(),
        /** Milliseconds from the request starting to the response arriving. */
        durationMs: z.number().int().nullable(),
        /** Set when the request failed rather than completing. */
        error: z.string().nullable(),
        /** True when the request was refused before it left the machine. */
        blocked: z.boolean(),
        at: z.number().int(),
      }),
    ),
  },
  "net:clearLog": { input: z.void(), result: z.void() },

  /* ------------------------- per-site display -------------------------- */
  /**
   * The zoom and layout preferences for a site.
   *
   * The zoom is remembered per HOST, not per tab and not per session: a
   * site you always want bigger stays bigger when you come back to it next
   * week.
   */
  "site:setZoom": {
    input: z.object({ host: z.string(), zoom: z.number() }),
    result: z.object({
      origin: z.string(),
      zoom: z.number(),
      desktop: z.boolean(),
    }),
  },
  "site:setDesktop": {
    input: z.object({ host: z.string(), desktop: z.boolean() }),
    result: z.object({
      origin: z.string(),
      zoom: z.number(),
      desktop: z.boolean(),
    }),
  },
  "site:listDisplay": {
    input: z.void(),
    result: z.array(
      z.object({
        origin: z.string(),
        zoom: z.number(),
        desktop: z.boolean(),
      }),
    ),
  },
  "site:clearDisplay": {
    input: z.object({ host: z.string().optional() }),
    result: z.void(),
  },
  /**
   * The zoom currently in force for a tab.
   *
   * `zoom` is what is stored for the site; `live` is what the page is
   * actually at right now. They differ while a page is loading, and the
   * chrome shows the live one - a badge that says 200% while the page is
   * at 100% is worse than no badge.
   */
  "zoom:forTab": {
    input: z.object({ tabId: z.string() }),
    result: z.object({
      host: z.string(),
      zoom: z.number(),
      desktop: z.boolean(),
      live: z.number(),
    }),
  },
  /**
   * Change a tab's zoom.
   *
   * The host is optional because the tab's own page decides it; a tab on
   * an internal page has no host and cannot be zoomed.
   */
  "zoom:set": {
    input: z.object({ tabId: z.string(), zoom: z.number() }),
    result: z.object({
      host: z.string(),
      zoom: z.number(),
      desktop: z.boolean(),
    }),
  },
  /**
   * Step the zoom one notch, up or down.
   *
   * The steps live next to the clamp and the bounds, in the service that
   * owns them, so the renderer never has to know them.
   */
  "zoom:step": {
    input: z.object({
      tabId: z.string(),
      direction: z.enum(["in", "out"]),
    }),
    result: z.object({
      host: z.string(),
      zoom: z.number(),
      desktop: z.boolean(),
    }),
  },
  /** Put a tab back to the browser's own size. */
  "zoom:reset": {
    input: z.object({ tabId: z.string() }),
    result: z.object({
      host: z.string(),
      zoom: z.number(),
      desktop: z.boolean(),
    }),
  },

  /* ---------------------------- task manager --------------------------- */
  /**
   * Every process the browser is running, with the tab each one belongs to.
   *
   * Chrome's Shift+Esc task manager. A tab is a renderer process, so the
   * two can be put side by side honestly - which is the only way a task
   * manager is worth having.
   */
  "system:processes": {
    input: z.void(),
    result: z.array(
      z.object({
        pid: z.number().int(),
        /** "Tab", "Browser", "GPU", "Utility" - Electron's own names. */
        type: z.string(),
        title: z.string(),
        url: z.string(),
        /** The tab this process is rendering, if it is one. */
        tabId: z.string().nullable(),
        /** Working set, in bytes. */
        memoryBytes: z.number().int(),
        /** CPU time used since the process started, in seconds. */
        cpuSeconds: z.number(),
        /** Percentage of one core, averaged over the last sample. */
        cpuPercent: z.number(),
      }),
    ),
  },

  /* --------------------------- context menu --------------------------- */
  /* --------------------------------- auth --------------------------------- */
  /**
   * The sign-in gate.
   *
   * A local passphrase lock and a Google identity are separate things and are
   * modelled separately on purpose. The lock proves only that the person at the
   * keyboard knows a secret on this machine - it is NOT identity verification,
   * and the UI never calls it "signed in" for that reason.
   */
  "auth:state": {
    input: z.void(),
    result: z.object({
      locked: z.boolean(),
      requiresLocalUnlock: z.boolean(),
      hasGoogleIdentity: z.boolean(),
      accounts: z.number().int(),
    }),
  },
  "auth:accounts": { input: z.void(), result: z.array(AuthAccountSchema) },
  /** Proof-of-human arithmetic. The answer is never part of the response. */
  "auth:challenge": {
    input: z.void(),
    result: z.object({
      id: z.string(),
      a: z.number().int(),
      b: z.number().int(),
      op: z.enum(["+", "-"]),
    }),
  },
  "auth:createAccount": {
    input: z.object({
      email: z.string().max(254),
      password: z.string().max(512),
      name: z.string().max(120),
      challengeId: z.string(),
      challengeAnswer: z.number().int(),
    }),
    result: z.discriminatedUnion("ok", [
      z.object({ ok: z.literal(true), account: AuthAccountSchema }),
      z.object({ ok: z.literal(false), reason: z.string() }),
    ]),
  },
  "auth:signIn": {
    input: z.object({ email: z.string().max(254), password: z.string().max(512) }),
    result: AuthSignInResultSchema,
  },
  "auth:unlock": {
    input: z.object({ email: z.string().max(254), password: z.string().max(512) }),
    result: AuthSignInResultSchema,
  },
  "auth:signOut": { input: z.void(), result: AuthGateStateSchema },
  "auth:setLock": {
    input: z.object({
      enabled: z.boolean(),
      email: z.string().max(254).optional(),
      password: z.string().max(512).optional(),
    }),
    result: z.discriminatedUnion("ok", [
      z.object({ ok: z.literal(true) }),
      z.object({ ok: z.literal(false), reason: z.string() }),
    ]),
  },
  "auth:setGoogleIdentity": {
    input: z.object({ email: z.string().max(254), name: z.string().max(120) }),
    result: z.object({ email: z.string(), name: z.string() }),
  },
  "auth:googleIdentity": {
    input: z.void(),
    result: z.object({ email: z.string(), name: z.string() }).nullable(),
  },
  "auth:deleteAccount": {
    input: z.object({ email: z.string().max(254) }),
    result: AuthGateStateSchema,
  },
  "auth:passwordProblem": {
    input: z.object({ password: z.string().max(512) }),
    result: z.string().nullable(),
  },
  /** Shown in the app, because there is no mail server to send it. */
  "auth:localVerificationCode": {
    input: z.object({ email: z.string().max(254) }),
    result: z.string().nullable(),
  },
  "auth:confirmVerification": {
    input: z.object({ email: z.string().max(254), code: z.string().max(12) }),
    result: z.boolean(),
  },
  "auth:attempts": { input: z.void(), result: z.array(AuthAttemptSchema) },
  /** Throws while locked. The single choke point for the gate. */
  "auth:requireUnlocked": { input: z.void(), result: z.literal(true) },
  /* ---------------------------- page actions ---------------------------- */
  /**
   * Actions that must reach the active PAGE, not the chrome shell.
   *
   * The chrome is a React app; sending "copy" to it would copy the tab strip.
   * These forward to the active tab's WebContents so the standard clipboard
   * and view shortcuts do what a user expects.
   */
  "page:edit": {
    input: z.object({
      op: z.enum(["copy", "cut", "paste", "selectAll"]),
    }),
    result: z.void(),
  },
  "page:zoom": {
    input: z.object({ action: z.enum(["in", "out", "reset"]) }),
    /**
     * The new zoom.
     *
     * `level` is Chromium's discrete zoom step, kept for compatibility;
     * `zoom` is the actual factor, which is what the chrome shows.
     */
    result: z.object({ level: z.number(), zoom: z.number() }),
  },
  "page:print": { input: z.void(), result: z.void() },
  /** Renders the page to PDF and writes it where the user chooses. */
  "page:savePdf": {
    input: z.object({ suggestedName: z.string().optional() }),
    result: z.object({ saved: z.boolean(), path: z.string().nullable() }),
  },
  "page:reloadHard": { input: z.void(), result: z.void() },
  "page:stop": { input: z.void(), result: z.void() },
  "page:contextMenu": {
    input: z.object({ menuId: z.string(), itemId: z.string() }),
    result: z.void(),
  },

  /* ----------------------------- autofill ----------------------------- */
  "autofill:accept": {
    input: z.object({ offerId: z.string() }),
    result: z.object({ filled: z.boolean() }),
  },
  "autofill:dismiss": {
    input: z.object({ offerId: z.string() }),
    result: z.void(),
  },
  "autofill:save": {
    input: z.object({ offerId: z.string() }),
    result: z.object({ saved: z.boolean() }),
  },

/* ---------------------------- permissions ---------------------------- */
  "permission:pending": { input: z.void(), result: z.array(PermissionRequestSchema) },
  "permission:answer": {
    input: z.object({
      requestId: z.string(),
      granted: z.boolean(),
      /** Persist for this origin, or answer just this once. */
      remember: z.boolean(),
    }),
    result: z.object({ answered: z.boolean() }),
  },
  "permission:grants": { input: z.void(), result: z.array(PermissionGrantSchema) },
  "permission:forget": {
    input: z.object({ origin: z.string().nullable() }),
    result: z.object({ cleared: z.number().int().nonnegative() }),
  },

  /* ------------------------------- vault ------------------------------------ */
  "vault:status": { input: z.void(), result: VaultStatusSchema },
  "vault:list": { input: z.void(), result: z.array(PasswordViewSchema) },
  "vault:create": {
    input: z.object({
      origin: z.string(),
      username: z.string(),
      password: z.string(),
      displayName: z.string().nullable().optional(),
    }),
    result: PasswordViewSchema,
  },
  "vault:update": {
    input: z.object({
      id: z.string(),
      patch: z.object({
        username: z.string().optional(),
        password: z.string().optional(),
        displayName: z.string().nullable().optional(),
      }),
    }),
    result: PasswordViewSchema,
  },
  "vault:delete": { input: AddonIdInputSchema, result: z.void() },
  /** Decrypts exactly one credential. Never returns a list of secrets. */
  "vault:reveal": {
    input: AddonIdInputSchema,
    /*
     * `password: null` means the reveal was declined at the confirmation
     * prompt - not an error, and not an empty password (the vault refuses to
     * store those). The renderer keeps the mask when it sees null.
     */
    result: z.object({ password: z.string().nullable() }),
  },
  /*
   * Is there a saved credential for this site, and what is its username?
   *
   * The PASSWORD IS NOT IN THIS RESPONSE, on purpose. The renderer needs to
   * know whether to offer a fill; the fill itself happens inside the main
   * process. A channel that returned { username, password } would put every
   * stored secret in the renderer's hands, which is the one thing the vault is
   * built to prevent.
   */
  "vault:forOrigin": {
    input: z.object({ origin: z.string() }),
    result: z.object({ username: z.string() }).nullable(),
  },
  "vault:rotateKey": {
    input: z.void(),
    result: z.object({ reencrypted: z.number().int().nonnegative() }),
  },
  "vault:export": {
    input: z.object({ passphrase: z.string().min(1) }),
    result: z.object({ file: z.string() }),
  },
  "vault:import": {
    input: z.object({ file: z.string(), passphrase: z.string().min(1) }),
    result: z.object({ imported: z.number().int().nonnegative() }),
  },
  "vault:destroy": { input: z.void(), result: z.void() },

  /* ------------------------------- security --------------------------------- */
  "security:posture": { input: z.void(), result: SecurityPostureSchema },
  "security:sites": {
    input: z.void(),
    result: z.array(
      z.object({
        origin: z.string(),
        allow_scripts: z.number().int(),
        allow_media: z.number().int(),
        allow_notifications: z.number().int(),
        blocked: z.number().int(),
      }),
    ),
  },
  "security:setSite": {
    input: z.object({
      origin: z.string(),
      allowScripts: z.boolean().optional(),
      allowMedia: z.boolean().optional(),
      allowNotifications: z.boolean().optional(),
      blocked: z.boolean().optional(),
    }),
    result: z.void(),
  },
  "security:clearSites": {
    input: z.object({ origin: z.string().optional() }),
    result: z.void(),
  },
  "security:revealStorage": { input: z.void(), result: z.object({ path: z.string() }) },
  /* ----------------------------- tab sleeping ----------------------------- */
  /**
   * Hibernate a tab: free its renderer process.
   *
   * The tab stays in the strip and keeps its place in the history, but nothing
   * is running behind it. Activating it rebuilds the view and reloads the
   * page. This is what the memory panel's "warm renderer cap" has always
   * claimed to do.
   */
  "tabs:hibernate": { input: z.object({ tabId: z.string() }), result: z.void() },
  "tabs:wake": { input: z.object({ tabId: z.string() }), result: z.void() },
  /**
   * A live thumbnail of a tab, as a JPEG data URL.
   *
   * Null means "could not capture it" - a tab that has never painted, a
   * sleeping tab, or a page Chromium refused to rasterise. The caller shows
   * the title instead, so a failure degrades rather than breaks.
   */
  "tabs:thumbnail": {
    input: z.object({ tabId: z.string() }),
    result: z.string().nullable(),
  },
  /** Pin a tab against automatic hibernation. */
  "tabs:setSleeping": {
    input: z.object({ tabId: z.string(), pinned: z.boolean() }),
    result: z.void(),
  },
  /** Which tabs are hibernated, and which are pinned against it. */
  "tabs:sleeping": {
    input: z.void(),
    result: z.array(
      z.object({
        tabId: z.string(),
        title: z.string(),
        url: z.string(),
        /** Hibernated: the renderer is gone. */
        asleep: z.boolean(),
        /** Pinned: will not be hibernated automatically. */
        pinned: z.boolean(),
      }),
    ),
  },
  /* ------------------------------- power use ------------------------------ */
  /**
   * Put every idle background tab to sleep, right now.
   *
   * The automatic sweep does this on a timer; this is the manual version,
   * for the user who knows they are done with a batch of tabs and does not
   * want to wait for the next tick. Returns how many tabs were put to sleep.
   */
  "power:sweep": { input: z.void(), result: z.number().int() },

  /* ------------------------------- zen mode ------------------------------- */  /**
   * Hide the chrome and leave just the page.
   *
   * A reading mode that is not a different page: the tab stays the tab, the
   * history stays the history, and Escape brings everything back.
   */
  "zen:state": { input: z.void(), result: z.object({ active: z.boolean() }) },
  "zen:set": { input: z.object({ active: z.boolean() }), result: z.void() },
  /**
   * The effective permissions for ONE origin.
   *
   * The omnibox's site panel needs to know what is currently allowed for the
   * page in front of the user, not the whole table. `security:sites` lists
   * every origin ever recorded, which is the wrong shape for a menu that shows
   * four toggles.
   */
  "security:site": {
    input: z.object({ origin: z.string() }),
    result: z.object({
      origin: z.string(),
      /** True when nothing has been recorded for this origin. */
      isDefault: z.boolean(),
      allowScripts: z.boolean(),
      allowMedia: z.boolean(),
      allowNotifications: z.boolean(),
      blocked: z.boolean(),
    }),
  },

  /* ------------------------------ devtools ----------------------------- */
  "devtools:state": {
    input: z.void(),
    result: z.object({
      allowed: z.boolean(),
      open: z.boolean(),
      /** True when the shipped bundles failed their integrity check. */
      integrityOk: z.boolean(),
      integrityChecked: z.number().int().nonnegative(),
      integrityDetail: z.array(z.string()),
    }),
  },
  "devtools:open": {
    input: z.object({ tabId: z.string().nullable() }),
    result: z.object({ opened: z.boolean(), reason: z.string().nullable() }),
  },
  "devtools:close": { input: z.void(), result: z.void() },
  "devtools:toggle": {
    input: z.object({ tabId: z.string().nullable() }),
    result: z.object({ opened: z.boolean(), reason: z.string().nullable() }),
  },
  /**
   * CSS audit of one web tab (the `nexus://css` page): rule/declaration
   * counts, !important and repeated-property totals, per-sheet detail and
   * plain observations. Counts readable stylesheets only; cross-origin
   * sheets are reported as inaccessible, never guessed at.
   */
  "devtools:cssAudit": {
    input: z.object({ tabId: z.string() }),
    result: z.object({
      url: z.string(),
      title: z.string(),
      sheetCount: z.number().int().nonnegative(),
      inaccessibleSheets: z.number().int().nonnegative(),
      totalBytes: z.number().int().nonnegative(),
      ruleCount: z.number().int().nonnegative(),
      declarationCount: z.number().int().nonnegative(),
      importantCount: z.number().int().nonnegative(),
      duplicateDeclarations: z.number().int().nonnegative(),
      emptyRules: z.number().int().nonnegative(),
      mediaQueries: z.number().int().nonnegative(),
      keyframes: z.number().int().nonnegative(),
      inlineStyleCount: z.number().int().nonnegative(),
      elementCount: z.number().int().nonnegative(),
      classCount: z.number().int().nonnegative(),
      idCount: z.number().int().nonnegative(),
      unusedClassSelectors: z.number().int().nonnegative(),
      unusedIdSelectors: z.number().int().nonnegative(),
      sheets: z.array(
        z.object({
          href: z.string().nullable(),
          bytes: z.number().int().nonnegative(),
          ruleCount: z.number().int().nonnegative(),
          declarationCount: z.number().int().nonnegative(),
          importantCount: z.number().int().nonnegative(),
          duplicateDeclarations: z.number().int().nonnegative(),
        }),
      ),
      findings: z.array(z.string()),
    }),
  },
  /** Save the tab's rendered HTML, or every readable stylesheet as one CSS file. */
  "devtools:exportPage": {
    input: z.object({ tabId: z.string(), kind: z.enum(["html", "css"]) }),
    result: z.object({ saved: z.boolean(), path: z.string().nullable() }),
  },
  /** Navigation timing + slowest/largest resources of one web tab (`nexus://perf`). */
  "devtools:perf": {
    input: z.object({ tabId: z.string() }),
    result: z.object({
      url: z.string(),
      title: z.string(),
      responseStart: z.number().nullable(),
      domContentLoaded: z.number().nullable(),
      loadEvent: z.number().nullable(),
      duration: z.number().nullable(),
      resourceCount: z.number().int().nonnegative(),
      totalTransferBytes: z.number().int().nonnegative(),
      slowest: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          duration: z.number().nonnegative(),
          transferSize: z.number().int().nonnegative(),
        }),
      ),
      largest: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          duration: z.number().nonnegative(),
          transferSize: z.number().int().nonnegative(),
        }),
      ),
    }),
  },
  /** local/session storage sizes + cookie names/lengths of one web tab (`nexus://storage`). Values never cross IPC. */
  "devtools:storage": {
    input: z.object({ tabId: z.string() }),
    result: z.object({
      url: z.string(),
      title: z.string(),
      local: z.object({
        entryCount: z.number().int().nonnegative(),
        totalBytes: z.number().int().nonnegative(),
        largest: z.array(z.object({ key: z.string(), bytes: z.number().int().nonnegative() })),
      }),
      session: z.object({
        entryCount: z.number().int().nonnegative(),
        totalBytes: z.number().int().nonnegative(),
        largest: z.array(z.object({ key: z.string(), bytes: z.number().int().nonnegative() })),
      }),
      cookieCount: z.number().int().nonnegative(),
      cookieBytes: z.number().int().nonnegative(),
      cookies: z.array(z.object({ name: z.string(), bytes: z.number().int().nonnegative() })),
    }),
  },
  /** Rendered HTML of one web tab for the `nexus://source` viewer (byte-capped). */
  "devtools:pageSource": {
    input: z.object({ tabId: z.string() }),
    result: z.object({
      url: z.string(),
      title: z.string(),
      source: z.string(),
      truncated: z.boolean(),
      totalBytes: z.number().int().nonnegative(),
      lineCount: z.number().int().nonnegative(),
    }),
  },
  /** Save ONE stylesheet from the audit (index into the audit's sheet list). */
  "devtools:exportCssSheet": {
    input: z.object({ tabId: z.string(), sheetIndex: z.number().int().nonnegative() }),
    result: z.object({ saved: z.boolean(), path: z.string().nullable() }),
  },

  /* ai */
  "ai:chat": {
    input: AiChatInputSchema,
    result: z.object({
      content: z.string(),
      /**
       * The id of the chat this exchange was recorded against.
       *
       * The renderer needs it to continue the conversation: without it every
       * message starts a NEW chat, so the history fills with one-message
       * fragments and the user cannot go back to anything they said.
       */
      chatId: z.string(),
    }),
  },
  "ai:chats": { input: z.void(), result: AiChatsResultSchema },
  "ai:providers": { input: z.void(), result: AiProvidersResultSchema },

  /* Grid Search (find across open tabs) */
  "search:acrossTabs": { input: SearchAcrossTabsInputSchema, result: SearchAcrossTabsResultSchema },

  /* Nexus Shield (content blocker) */
  "shield:stats": { input: z.void(), result: ShieldStatsSchema },
  "shield:reload": { input: z.void(), result: ShieldStatsSchema },
  "shield:setEnabled": { input: z.object({ enabled: z.boolean() }), result: ShieldStatsSchema },

  /* find in page */
  "tabs:find": { input: FindInPageInputSchema, result: FindInPageResultSchema },
  "tabs:findStop": { input: z.void(), result: z.void() },

  /* split view - two tabs share the page area */
  "tabs:setSplitView": { input: SplitViewInputSchema, result: SplitViewStateSchema },
  "tabs:clearSplitView": { input: z.void(), result: SplitViewStateSchema },
  "tabs:getSplitView": { input: z.void(), result: SplitViewStateSchema },

  /* recently closed */
  "tabs:recentlyClosed": { input: z.void(), result: RecentlyClosedSchema },
  "tabs:reopenClosed": { input: z.void(), result: TabSchema },
  "tabs:clearRecentlyClosed": { input: z.void(), result: z.void() },

  /* reader mode */
  "tabs:extractArticle": { input: TabIdOnlyInputSchema, result: ArticleSchema },
  "tabs:openReader": { input: TabIdOnlyInputSchema, result: TabSchema },

  /* tab groups ("spaces" inside a workspace) */
  "tabs:group": { input: TabGroupInputSchema, result: TabGroupSchema },
  "tabs:listGroups": { input: z.void(), result: z.array(TabGroupSchema) },
  "tabs:ungroup": { input: TabIdOnlyInputSchema, result: z.array(TabSchema) },
  "tabs:renameGroup": { input: TabGroupRenameInputSchema, result: TabGroupSchema },

  /* Capture (screenshot) */
  "capture:page": { input: z.void(), result: CaptureResultSchema },
  "capture:viewport": { input: z.void(), result: CaptureResultSchema },

  /* clear browsing data */
  "data:clear": { input: ClearDataInputSchema, result: z.void() },

  /* bookmark portability */
  "bookmarks:export": { input: z.void(), result: z.object({ html: z.string() }) },
  "bookmarks:import": { input: z.object({ html: z.string() }), result: z.object({ imported: z.number().int().nonnegative() }) },

  /* themes */
  "themes:list": { input: z.void(), result: ThemesListResultSchema },
  "themes:apply": { input: ThemeIdInputSchema, result: ThemeSchema },

  /* vpn */
  "vpn:status": { input: z.void(), result: TunnelConfigSchema },
  "vpn:connect": { input: VpnConnectInputSchema, result: TunnelConfigSchema },
  "vpn:disconnect": { input: z.void(), result: TunnelConfigSchema },
  "vpn:configure": { input: TunnelConfigureInputSchema, result: TunnelConfigSchema },

  /* google account */
  /**
   * The configured OAuth client id.
   *
   * The renderer cannot run the Google popup without this, so it has to be
   * readable through a channel - previously it existed only inside the main
   * process, which meant a correctly configured client was unreachable.
   */
  "google:clientId": {
    input: z.void(),
    result: z.object({
      clientId: z.string().nullable(),
      /** Where the current value came from, so the UI can explain itself. */
      source: z.enum(["env", "settings", "unset"]),
    }),
  },
  /** Store a client id from the UI, or clear it with an empty string. */
  "google:setClientId": {
    input: z.object({ clientId: z.string().max(400) }),
    result: z.object({ clientId: z.string().nullable() }),
  },
  /**
   * The client secret, for a DESKTOP app client.
   *
   * A desktop client comes with a secret and the token exchange needs it; a
   * web client has none. It is stored ENCRYPTED and never sent back to the
   * renderer - the UI is only told whether one is configured.
   */
  "google:setClientSecret": {
    input: z.object({ clientSecret: z.string().max(400) }),
    result: z.object({ configured: z.boolean() }),
  },
  /**
   * The URL the last sign-in attempt requested.
   *
   * A sign-in can fail for reasons the user cannot act on, and Google's error
   * is terse. This says what was actually sent, so the two can be compared.
   */
  "google:lastAttempt": {
    input: z.void(),
    result: z.object({ url: z.string().nullable() }),
  },
  "google:hasClientSecret": {
    input: z.void(),
    result: z.object({ configured: z.boolean() }),
  },
  /**
   * The redirect URI the client must be registered against.
   *
   * Google only sends the code to a URI registered EXACTLY, port included, so
   * this is published to be copied rather than derived.
   */
  "google:redirectUri": {
    input: z.void(),
    result: z.object({ redirectUri: z.string(), where: z.string() }),
  },
  /**
   * Start the OAuth flow.
   *
   * Main opens Google's consent screen in a modal window, exchanges the code
   * itself using PKCE, verifies the token audience and stores the session. No
   * token is ever handed to the renderer, and no remote script is loaded into
   * the chrome.
   */
  "google:beginSignIn": {
    input: z.void(),
    result: z.object({ signedIn: z.literal(true), email: z.string().optional() }),
  },  "google:status": { input: z.void(), result: GoogleStatusSchema },
  "google:signOut": { input: z.void(), result: GoogleStatusSchema },

  /* -------------------------- backend / updates / sync ------------------------- */
  "backend:status": {
    input: z.void(),
    result: z.object({
      domain: z.string(),
      enabled: z.boolean(),
      updateEnabled: z.boolean(),
      syncEnabled: z.boolean(),
      endpoints: z.object({
        update: z.string(),
        sync: z.string(),
      }),
      /** True when the domain is syntactically valid and safe to use. */
      valid: z.boolean(),
    }),
  },
  "backend:setDomain": {
    input: z.object({ domain: z.string() }),
    result: z.object({
      ok: z.boolean(),
      reason: z.string().optional(),
      domain: z.string(),
    }),
  },
  "backend:setEnabled": {
    input: z.object({
      enabled: z.boolean().optional(),
      updateEnabled: z.boolean().optional(),
      syncEnabled: z.boolean().optional(),
    }),
    result: z.object({ ok: z.boolean() }),
  },
  "backend:checkUpdate": {
    input: z.void(),
    result: z.object({
      /** null when checks are disabled or no request was made. */
      available: z.boolean().nullable(),
      version: z.string().optional(),
      url: z.string().optional(),
      reason: z.string().optional(),
    }),
  },
  "backend:syncStatus": {
    input: z.void(),
    result: z.object({
      enabled: z.boolean(),
      lastSyncAt: z.number().nullable(),
      status: z.enum(["idle", "synced", "error"]),
    }),
  },
} as const;

/** Push channels: main -> renderer only. Never invoked by the renderer. */
export const IpcEventSchema = {
  "tabs:onUpdated": { payload: TabSchema },
  "tabs:onRemoved": { payload: z.object({ tabId: z.string(), workspaceId: z.string() }) },
  "tabs:onReordered": { payload: z.array(TabSchema) },
  /**
   * A tab was put to sleep or woken.
   *
   * The renderer needs to know because the state is visible - a sleeping tab
   * shows a moon in the strip - and because activating a sleeping tab has to
   * rebuild it. Without this the strip would keep showing a stale marker.
   */
  "tabs:onSleepChanged": {
    payload: z.object({ tabId: z.string(), asleep: z.boolean() }),
  },
  "windows:onFocus": { payload: z.object({ windowId: z.number().int() }) },
  "workspaces:onSwitched": { payload: WorkspaceSchema },
  "permission:onRequest": { payload: PermissionRequestSchema },
  "page:onAutofillOffer": {
    payload: z.object({
      offerId: z.string(),
      origin: z.string(),
      username: z.string(),
    }),
  },
  "page:onAutofillFilled": {
    payload: z.object({ origin: z.string(), username: z.string() }),
  },
  "page:onSaveOffer": {
    payload: z.object({
      offerId: z.string(),
      origin: z.string(),
      username: z.string(),
    }),
  },

  /**
   * A navigation was refused by the scheme guard.
   *
   * The page asked to go somewhere the browser will not follow (for example a
   * `javascript:` or `file:` link). Without this the click simply did
   * nothing and the user had no way to tell a blocked link from a broken one.
   * The URL is not included: it came from the page.
   */
  "page:onNavigationBlocked": {
    payload: z.object({
      /** Already-worded reason, built next to the decision itself. */
      reason: z.string(),
    }),
  },

  "page:onContextMenu": {
    payload: z.object({
      menuId: z.string(),
      x: z.number().int(),
      y: z.number().int(),
      kind: z.enum(["page", "link", "image", "selection", "input", "media"]),
      linkUrl: z.string().nullable(),
      pageUrl: z.string(),
      pageTitle: z.string(),
      labelText: z.string(),
      selectionText: z.string(),
      canGoBack: z.boolean(),
      canGoForward: z.boolean(),
      items: z.array(ContextMenuItemSchema),
    }),
  },
  /*
   * `page:onFindResult` is gone.
   *
   * Nothing ever emitted it: `tabs:find` returns the counts directly, so the
   * event was a second, unused path to the same answer. An event nobody sends
   * is a contract that lies about what the app does.
   */
  "settings:onChanged": { payload: SettingsSchema },
  /**
   * A possible privacy leak was detected - a credential revealed, an
   * autofill fill, or a sensitive URL written to disk. The chrome shows a
   * pop-up when `privacyNotificationsEnabled` is on.
   */
  "privacy:leak": {
    payload: z.object({
      kind: z.enum([
        "credential-revealed",
        "credential-filled",
        "sensitive-url",
        "insecure-connection",
      ]),
      origin: z.string(),
      detail: z.string(),
      at: z.number().int(),
    }),
  },
  /** Zen mode is per window, so the chrome is told directly. */
  "zen:onChanged": { payload: z.object({ active: z.boolean() }) },
  /**
   * A download started, progressed, paused, resumed or finished.
   *
   * Emitted from the one place that owns the DownloadItem, so the downloads
   * page can show live progress instead of a snapshot taken when it opened.
   */
  "downloads:onUpdated": { payload: DownloadSchema },
  /*
   * `addon:onInstalled` and `vpn:onStatus` are gone.
   *
   * Nothing ever emitted either of them, so they were promises in the
   * contract that the app never kept. A contract that lists events nobody
   * sends is a contract that lies about what the app does.
   */
} as const;

export type IpcChannelName = keyof typeof IpcChannelSchema;
export type IpcEventName = keyof typeof IpcEventSchema;

export type IpcInput<Ch extends IpcChannelName> = z.infer<
  (typeof IpcChannelSchema)[Ch]["input"]
>;
export type IpcResult<Ch extends IpcChannelName> = z.infer<
  (typeof IpcChannelSchema)[Ch]["result"]
>;

export type IpcEventPayload<Ev extends IpcEventName> = z.infer<
  (typeof IpcEventSchema)[Ev]["payload"]
>;

/* ================================================================== *
 * Renderer-facing API
 * ================================================================== */

type Invoke<Ch extends IpcChannelName> = (
  input: IpcInput<Ch>,
) => Promise<IpcResult<Ch>>;

export type NexusApi = {
  tabs: {
    create: Invoke<"tabs:create">;
    list: Invoke<"tabs:list">;
    activate: Invoke<"tabs:activate">;
    close: Invoke<"tabs:close">;
    navigate: Invoke<"tabs:navigate">;
    reload: Invoke<"tabs:reload">;
    goBack: Invoke<"tabs:goBack">;
    goForward: Invoke<"tabs:goForward">;
    update: Invoke<"tabs:update">;
    move: Invoke<"tabs:move">;
    setContentBounds: Invoke<"tabs:setContentBounds">;
    pin: Invoke<"tabs:pin">;
    mute: Invoke<"tabs:mute">;
    hibernate: Invoke<"tabs:hibernate">;
    wake: Invoke<"tabs:wake">;
    thumbnail: Invoke<"tabs:thumbnail">;
    setSleeping: Invoke<"tabs:setSleeping">;
    sleeping(): Promise<IpcResult<"tabs:sleeping">>;
    find: Invoke<"tabs:find">;
    findStop(): Promise<IpcResult<"tabs:findStop">>;
    setSplitView: Invoke<"tabs:setSplitView">;
    clearSplitView(): Promise<IpcResult<"tabs:clearSplitView">>;
    getSplitView(): Promise<IpcResult<"tabs:getSplitView">>;
    recentlyClosed(): Promise<IpcResult<"tabs:recentlyClosed">>;
    reopenClosed(): Promise<IpcResult<"tabs:reopenClosed">>;
    clearRecentlyClosed(): Promise<IpcResult<"tabs:clearRecentlyClosed">>;
    extractArticle: Invoke<"tabs:extractArticle">;
    openReader: Invoke<"tabs:openReader">;
    group: Invoke<"tabs:group">;
    listGroups(): Promise<IpcResult<"tabs:listGroups">>;
    ungroup: Invoke<"tabs:ungroup">;
    renameGroup: Invoke<"tabs:renameGroup">;
  };
  windows: {
    create: Invoke<"windows:create">;
    close: Invoke<"windows:close">;
    list(): Promise<IpcResult<"windows:list">>;
    minimize(): Promise<IpcResult<"windows:minimize">>;
    toggleMaximize(): Promise<IpcResult<"windows:toggleMaximize">>;
    focus: Invoke<"windows:focus">;
    tile(): Promise<IpcResult<"windows:tile">>;
    cascade(): Promise<IpcResult<"windows:cascade">>;
    snap: Invoke<"windows:snap">;
  };
  workspaces: {
    list: Invoke<"workspaces:list">;
    create: Invoke<"workspaces:create">;
    update: Invoke<"workspaces:update">;
    switch: Invoke<"workspaces:switch">;
    delete: Invoke<"workspaces:delete">;
    reorder: Invoke<"workspaces:reorder">;
  };
  bookmarks: {
    list(): Promise<IpcResult<"bookmarks:list">>;
    create: Invoke<"bookmarks:create">;
    update: Invoke<"bookmarks:update">;
    delete: Invoke<"bookmarks:delete">;
    exportHtml(): Promise<IpcResult<"bookmarks:export">>;
    importHtml: Invoke<"bookmarks:import">;
  };
  history: {
    search: Invoke<"history:search">;
    delete: Invoke<"history:delete">;
    clear(): Promise<IpcResult<"history:clear">>;
  };
  downloads: {
    list(): Promise<IpcResult<"downloads:list">>;
    clear(): Promise<IpcResult<"downloads:clear">>;
    cancel: Invoke<"downloads:cancel">;
    pause: Invoke<"downloads:pause">;
    resume: Invoke<"downloads:resume">;
    chooseDir(): Promise<IpcResult<"downloads:chooseDir">>;
    open: Invoke<"downloads:open">;
  };
  dialogs: {
    alert: Invoke<"dialogs:alert">;
    confirm: Invoke<"dialogs:confirm">;
    prompt: Invoke<"dialogs:prompt">;
  };
  os: { info(): Promise<IpcResult<"os:info">> };
  shell: {
    openExternal: Invoke<"shell:openExternal">;
    openPath: Invoke<"shell:openPath">;
  };
  proton: {
    status(): Promise<IpcResult<"proton:status">>;
  };
  profiles: {
    list(): Promise<IpcResult<"profiles:list">>;
    create: Invoke<"profiles:create">;
    update: Invoke<"profiles:update">;
    delete: Invoke<"profiles:delete">;
    switchTo: Invoke<"profiles:switch">;
  };
  search: {
    query: Invoke<"search:query">;
    engines(): Promise<IpcResult<"search:engines">>;
    addEngine: Invoke<"search:addEngine">;
    removeEngine: Invoke<"search:removeEngine">;
    acrossTabs: Invoke<"search:acrossTabs">;
  };
  shield: {
    stats(): Promise<IpcResult<"shield:stats">>;
    reload(): Promise<IpcResult<"shield:reload">>;
    setEnabled: Invoke<"shield:setEnabled">;
  };
  capture: {
    page(): Promise<IpcResult<"capture:page">>;
    viewport(): Promise<IpcResult<"capture:viewport">>;
  };
  data: { clear: Invoke<"data:clear"> };
  settings: {
    get(): Promise<IpcResult<"settings:get">>;
    update: Invoke<"settings:update">;
  };
  addons: {
    list(): Promise<IpcResult<"addons:list">>;
    setEnabled: Invoke<"addons:setEnabled">;
    uninstall: Invoke<"addons:uninstall">;
    install: Invoke<"addons:install">;
    inspect: Invoke<"addons:inspect">;
  };
  store: {
    list(): Promise<IpcResult<"store:list">>;
    install: Invoke<"store:install">;
    uninstall: Invoke<"store:uninstall">;
    launch: Invoke<"store:launch">;
  };
  pinned: {
    list(): Promise<IpcResult<"pinned:list">>;
    add: Invoke<"pinned:add">;
    remove: Invoke<"pinned:remove">;
    reorder: Invoke<"pinned:reorder">;
  };
  dashboard: {
    list(): Promise<IpcResult<"dashboard:list">>;
    listByType: Invoke<"dashboard:listByType">;
    get: Invoke<"dashboard:get">;
    create: Invoke<"dashboard:create">;
    update: Invoke<"dashboard:update">;
    delete: Invoke<"dashboard:delete">;
    counts(): Promise<IpcResult<"dashboard:counts">>;
  };
  firewall: {
    list(): Promise<IpcResult<"firewall:list">>;
    add: Invoke<"firewall:add">;
    remove: Invoke<"firewall:remove">;
    check: Invoke<"firewall:check">;
  };
  tor: {
    status(): Promise<IpcResult<"tor:status">>;
  };
  fingerprinting: {
    status(): Promise<IpcResult<"fingerprinting:status">>;
  };
  cookies: {
    origins(): Promise<IpcResult<"cookies:origins">>;
    clearOrigin: Invoke<"cookies:clearOrigin">;
    clearAll(): Promise<IpcResult<"cookies:clearAll">>;
  };
  system: {
    memory(): Promise<IpcResult<"system:memory">>;
    version(): Promise<IpcResult<"system:version">>;
    gpu(): Promise<IpcResult<"system:gpu">>;
    processes(): Promise<IpcResult<"system:processes">>;
  };
  net: {
    log(): Promise<IpcResult<"net:log">>;
    clearLog(): Promise<IpcResult<"net:clearLog">>;
  };
  site: {
    setZoom: Invoke<"site:setZoom">;
    setDesktop: Invoke<"site:setDesktop">;
    listDisplay(): Promise<IpcResult<"site:listDisplay">>;
    clearDisplay: Invoke<"site:clearDisplay">;
  };
  zoom: {
    forTab: Invoke<"zoom:forTab">;
    set: Invoke<"zoom:set">;
    step: Invoke<"zoom:step">;
    reset: Invoke<"zoom:reset">;
  };
  vault: {
    status(): Promise<IpcResult<"vault:status">>;
    list(): Promise<IpcResult<"vault:list">>;
    create: Invoke<"vault:create">;
    update: Invoke<"vault:update">;
    delete: Invoke<"vault:delete">;
    reveal: Invoke<"vault:reveal">;
    forOrigin: Invoke<"vault:forOrigin">;
    rotateKey(): Promise<IpcResult<"vault:rotateKey">>;
    export: Invoke<"vault:export">;
    import: Invoke<"vault:import">;
    destroy(): Promise<IpcResult<"vault:destroy">>;
  };
  security: {
    posture(): Promise<IpcResult<"security:posture">>;
    sites(): Promise<IpcResult<"security:sites">>;
    site: Invoke<"security:site">;
    setSite: Invoke<"security:setSite">;
    clearSites: Invoke<"security:clearSites">;
    revealStorage(): Promise<IpcResult<"security:revealStorage">>;
  };
  zen: {
    state(): Promise<IpcResult<"zen:state">>;
    set: Invoke<"zen:set">;
  };
  power: {
    sweep(): Promise<IpcResult<"power:sweep">>;
  };
  permission: {
    pending(): Promise<IpcResult<"permission:pending">>;
    answer: Invoke<"permission:answer">;
    grants(): Promise<IpcResult<"permission:grants">>;
    forget: Invoke<"permission:forget">;
  };
  page: {
    edit: Invoke<"page:edit">
    zoom: Invoke<"page:zoom">
    print(): Promise<IpcResult<"page:print">>;
    savePdf: Invoke<"page:savePdf">
    reloadHard(): Promise<IpcResult<"page:reloadHard">>;
    stop(): Promise<IpcResult<"page:stop">>;
    contextMenu: Invoke<"page:contextMenu">;
  };
  autofill: {
    accept: Invoke<"autofill:accept">;
    dismiss: Invoke<"autofill:dismiss">;
    save: Invoke<"autofill:save">;
  };
  devtools: {
    state(): Promise<IpcResult<"devtools:state">>;
    open: Invoke<"devtools:open">;
    close(): Promise<IpcResult<"devtools:close">>;
    toggle: Invoke<"devtools:toggle">;
    cssAudit: Invoke<"devtools:cssAudit">;
    exportPage: Invoke<"devtools:exportPage">;
    exportCssSheet: Invoke<"devtools:exportCssSheet">;
    pageSource: Invoke<"devtools:pageSource">;
    perf: Invoke<"devtools:perf">;
    storage: Invoke<"devtools:storage">;
  };
  ai: {
    chat: Invoke<"ai:chat">;
    chats(): Promise<IpcResult<"ai:chats">>;
    providers(): Promise<IpcResult<"ai:providers">>;
  };
  themes: {
    list(): Promise<IpcResult<"themes:list">>;
    apply: Invoke<"themes:apply">;
  };
  vpn: {
    catalog(): Promise<IpcResult<"vpn:catalog">>;
    tools(): Promise<IpcResult<"vpn:tools">>;
    parseProfile: Invoke<"vpn:parseProfile">;
    plan: Invoke<"vpn:plan">;
    status(): Promise<IpcResult<"vpn:status">>;
    connect: Invoke<"vpn:connect">;
    disconnect(): Promise<IpcResult<"vpn:disconnect">>;
    configure: Invoke<"vpn:configure">;
  };
  auth: {
    state(): Promise<IpcResult<"auth:state">>;
    accounts(): Promise<IpcResult<"auth:accounts">>;
    challenge(): Promise<IpcResult<"auth:challenge">>;
    createAccount: Invoke<"auth:createAccount">;
    signIn: Invoke<"auth:signIn">;
    unlock: Invoke<"auth:unlock">;
    signOut(): Promise<IpcResult<"auth:signOut">>;
    setLock: Invoke<"auth:setLock">;
    setGoogleIdentity: Invoke<"auth:setGoogleIdentity">;
    googleIdentity(): Promise<IpcResult<"auth:googleIdentity">>;
    deleteAccount: Invoke<"auth:deleteAccount">;
    passwordProblem: Invoke<"auth:passwordProblem">;
    localVerificationCode: Invoke<"auth:localVerificationCode">;
    confirmVerification: Invoke<"auth:confirmVerification">;
    attempts(): Promise<IpcResult<"auth:attempts">>;
    requireUnlocked(): Promise<IpcResult<"auth:requireUnlocked">>;
  };
  google: {
    clientId(): Promise<IpcResult<"google:clientId">>;
    beginSignIn(): Promise<IpcResult<"google:beginSignIn">>;
    setClientId: Invoke<"google:setClientId">;
    setClientSecret: Invoke<"google:setClientSecret">;
    hasClientSecret(): Promise<IpcResult<"google:hasClientSecret">>;
    lastAttempt(): Promise<IpcResult<"google:lastAttempt">>;
    redirectUri(): Promise<IpcResult<"google:redirectUri">>;
    status(): Promise<IpcResult<"google:status">>;
    signOut(): Promise<IpcResult<"google:signOut">>;
  };
  /** Optional update + sync backend. All calls are inert until opted in. */
  backend: {
    status(): Promise<IpcResult<"backend:status">>;
    setDomain: Invoke<"backend:setDomain">;
    setEnabled: Invoke<"backend:setEnabled">;
    checkUpdate(): Promise<IpcResult<"backend:checkUpdate">>;
    syncStatus(): Promise<IpcResult<"backend:syncStatus">>;
  };
  events: {
    on<Ev extends IpcEventName>(
      event: Ev,
      handler: (payload: IpcEventPayload<Ev>) => void,
    ): () => void;
  };
  env: {
    isDev: boolean;
    appVersion: string;
    platform: string;
  };
};

declare global {
  interface Window {
    nexus: NexusApi;
  }
}
