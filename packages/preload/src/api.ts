import { contextBridge, ipcRenderer } from "electron";
import {
  IpcChannelSchema,
  IpcEventSchema,
  type IpcChannelName,
  type IpcEventName,
  type IpcEventPayload,
  type IpcInput,
  type IpcResult,
  type NexusApi,
} from "@nexus/shared/types/nexus-api";

type Listener = (payload: unknown) => void;

/**
 * Invoke a main-process channel.
 *
 * Input is validated before sending and the result is validated on return, so a
 * compromised or buggy main process cannot hand the renderer a shape it does
 * not expect.
 */
async function invoke<Ch extends IpcChannelName>(
  channel: Ch,
  input: IpcInput<Ch>,
): Promise<IpcResult<Ch>> {
  const schema = IpcChannelSchema[channel];
  if (!schema) throw new Error(`Unknown IPC channel: ${channel}`);

  const parsed = schema.input.safeParse(input);
  if (!parsed.success) {
    throw new TypeError(`Invalid input for ${channel}: ${parsed.error.message}`);
  }

  const result: unknown = await ipcRenderer.invoke(channel, parsed.data);

  const out = schema.result.safeParse(result);
  if (!out.success) {
    throw new TypeError(`Invalid result for ${channel}: ${out.error.message}`);
  }
  return out.data as IpcResult<Ch>;
}

/**
 * Subscribe to a main -> renderer event.
 *
 * The returned unsubscribe owns exactly the `wrapped` listener this call
 * registered. It used to look the listener up in a shared map keyed by the
 * caller's handler, so subscribing the same handler twice overwrote the first
 * entry and left its ipcRenderer listener behind forever.
 */
function on<Ev extends IpcEventName>(
  event: Ev,
  handler: (payload: IpcEventPayload<Ev>) => void,
): () => void {
  const schema = IpcEventSchema[event];
  if (!schema) throw new Error(`Unknown IPC event: ${event}`);

  const cast = handler as Listener;
  const wrapped = (_e: unknown, payload: unknown): void => {
    const parsed = schema.payload.safeParse(payload);
    // Malformed events are dropped rather than allowed to corrupt UI state.
    if (parsed.success) cast(parsed.data);
  };

  ipcRenderer.on(event, wrapped);

  return () => {
    ipcRenderer.removeListener(event, wrapped);
  };
}

export const env = {
  isDev: process.env.NODE_ENV !== "production",
  appVersion: process.env.NX_APP_VERSION ?? "0.0.0",
  platform: process.platform,
};

export const api: NexusApi = {
  tabs: {
    create: (i) => invoke("tabs:create", i),
    list: (i) => invoke("tabs:list", i),
    activate: (i) => invoke("tabs:activate", i),
    close: (i) => invoke("tabs:close", i),
    navigate: (i) => invoke("tabs:navigate", i),
    reload: (i) => invoke("tabs:reload", i),
    goBack: (i) => invoke("tabs:goBack", i),
    goForward: (i) => invoke("tabs:goForward", i),
    update: (i) => invoke("tabs:update", i),
    move: (i) => invoke("tabs:move", i),
    setContentBounds: (i) => invoke("tabs:setContentBounds", i),
    pin: (i) => invoke("tabs:pin", i),
    mute: (i) => invoke("tabs:mute", i),
    hibernate: (i) => invoke("tabs:hibernate", i),
    wake: (i) => invoke("tabs:wake", i),
    thumbnail: (i) => invoke("tabs:thumbnail", i),
    setSleeping: (i) => invoke("tabs:setSleeping", i),
    sleeping: () => invoke("tabs:sleeping", undefined),
    find: (i) => invoke("tabs:find", i),
    findStop: () => invoke("tabs:findStop", undefined),
    setSplitView: (i) => invoke("tabs:setSplitView", i),
    clearSplitView: () => invoke("tabs:clearSplitView", undefined),
    getSplitView: () => invoke("tabs:getSplitView", undefined),
    recentlyClosed: () => invoke("tabs:recentlyClosed", undefined),
    reopenClosed: () => invoke("tabs:reopenClosed", undefined),
    clearRecentlyClosed: () => invoke("tabs:clearRecentlyClosed", undefined),
    extractArticle: (i) => invoke("tabs:extractArticle", i),
    openReader: (i) => invoke("tabs:openReader", i),
    group: (i) => invoke("tabs:group", i),
    ungroup: (i) => invoke("tabs:ungroup", i),
    listGroups: () => invoke("tabs:listGroups", undefined),
    renameGroup: (i) => invoke("tabs:renameGroup", i),
  },
  windows: {
    create: (i) => invoke("windows:create", i),
    close: (i) => invoke("windows:close", i),
    list: () => invoke("windows:list", undefined),
    minimize: () => invoke("windows:minimize", undefined),
    toggleMaximize: () => invoke("windows:toggleMaximize", undefined),
    focus: (i) => invoke("windows:focus", i),
    tile: () => invoke("windows:tile", undefined),
    cascade: () => invoke("windows:cascade", undefined),
    snap: (i) => invoke("windows:snap", i),
  },
  workspaces: {
    list: (i) => invoke("workspaces:list", i),
    create: (i) => invoke("workspaces:create", i),
    update: (i) => invoke("workspaces:update", i),
    switch: (i) => invoke("workspaces:switch", i),
    delete: (i) => invoke("workspaces:delete", i),
    reorder: (i) => invoke("workspaces:reorder", i),
  },
  bookmarks: {
    list: () => invoke("bookmarks:list", undefined),
    create: (i) => invoke("bookmarks:create", i),
    update: (i) => invoke("bookmarks:update", i),
    delete: (i) => invoke("bookmarks:delete", i),
    exportHtml: () => invoke("bookmarks:export", undefined),
    importHtml: (i) => invoke("bookmarks:import", i),
  },
  history: {
    search: (i) => invoke("history:search", i),
    delete: (i) => invoke("history:delete", i),
    clear: () => invoke("history:clear", undefined),
  },
  downloads: {
    list: () => invoke("downloads:list", undefined),
    clear: () => invoke("downloads:clear", undefined),
    cancel: (i) => invoke("downloads:cancel", i),
    pause: (i) => invoke("downloads:pause", i),
    resume: (i) => invoke("downloads:resume", i),
    chooseDir: () => invoke("downloads:chooseDir", undefined),
    open: (i) => invoke("downloads:open", i),
  },
  dialogs: {
    alert: (i) => invoke("dialogs:alert", i),
    confirm: (i) => invoke("dialogs:confirm", i),
    prompt: (i) => invoke("dialogs:prompt", i),
  },
  os: { info: () => invoke("os:info", undefined) },
  shell: {
    openExternal: (i) => invoke("shell:openExternal", i),
    openPath: (i) => invoke("shell:openPath", i),
  },
  proton: {
    status: () => invoke("proton:status", undefined),
  },
  profiles: {
    list: () => invoke("profiles:list", undefined),
    create: (i) => invoke("profiles:create", i),
    update: (i) => invoke("profiles:update", i),
    delete: (i) => invoke("profiles:delete", i),
    switchTo: (i) => invoke("profiles:switch", i),
  },
  search: {
    query: (i) => invoke("search:query", i),
    engines: () => invoke("search:engines", undefined),
    addEngine: (i) => invoke("search:addEngine", i),
    removeEngine: (i) => invoke("search:removeEngine", i),
    acrossTabs: (i) => invoke("search:acrossTabs", i),
  },
  shield: {
    stats: () => invoke("shield:stats", undefined),
    reload: () => invoke("shield:reload", undefined),
    setEnabled: (i) => invoke("shield:setEnabled", i),
  },
  capture: {
    page: () => invoke("capture:page", undefined),
    viewport: () => invoke("capture:viewport", undefined),
  },
  data: { clear: (i) => invoke("data:clear", i) },
  settings: {
    get: () => invoke("settings:get", undefined),
    update: (i) => invoke("settings:update", i),
  },
  addons: {
    list: () => invoke("addons:list", undefined),
    setEnabled: (i) => invoke("addons:setEnabled", i),
    uninstall: (i) => invoke("addons:uninstall", i),
    install: (i) => invoke("addons:install", i),
    inspect: (i) => invoke("addons:inspect", i),
  },
  ai: {
    chat: (i) => invoke("ai:chat", i),
    chats: () => invoke("ai:chats", undefined),
    providers: () => invoke("ai:providers", undefined),
  },
  themes: {
    list: () => invoke("themes:list", undefined),
    apply: (i) => invoke("themes:apply", i),
  },
  vpn: {
    catalog: () => invoke("vpn:catalog", undefined),
    tools: () => invoke("vpn:tools", undefined),
    parseProfile: (i) => invoke("vpn:parseProfile", i),
    plan: (i) => invoke("vpn:plan", i),
    status: () => invoke("vpn:status", undefined),
    connect: (i) => invoke("vpn:connect", i),
    disconnect: () => invoke("vpn:disconnect", undefined),
    configure: (i) => invoke("vpn:configure", i),
  },

  store: {
    list: () => invoke("store:list", undefined),
    install: (i) => invoke("store:install", i),
    uninstall: (i) => invoke("store:uninstall", i),
    launch: (i) => invoke("store:launch", i),
  },

  pinned: {
    list: () => invoke("pinned:list", undefined),
    add: (i) => invoke("pinned:add", i),
    remove: (i) => invoke("pinned:remove", i),
    reorder: (i) => invoke("pinned:reorder", i),
  },
  dashboard: {
    list: () => invoke("dashboard:list", undefined),
    listByType: (i) => invoke("dashboard:listByType", i),
    get: (i) => invoke("dashboard:get", i),
    create: (i) => invoke("dashboard:create", i),
    update: (i) => invoke("dashboard:update", i),
    delete: (i) => invoke("dashboard:delete", i),
    counts: () => invoke("dashboard:counts", undefined),
  },
  firewall: {
    list: () => invoke("firewall:list", undefined),
    add: (i) => invoke("firewall:add", i),
    remove: (i) => invoke("firewall:remove", i),
    check: (i) => invoke("firewall:check", i),
  },
  tor: {
    status: () => invoke("tor:status", undefined),
  },
  fingerprinting: {
    status: () => invoke("fingerprinting:status", undefined),
  },

  cookies: {
    origins: () => invoke("cookies:origins", undefined),
    clearOrigin: (i) => invoke("cookies:clearOrigin", i),
    clearAll: () => invoke("cookies:clearAll", undefined),
  },

  system: {
    memory: () => invoke("system:memory", undefined),
    version: () => invoke("system:version", undefined),
    gpu: () => invoke("system:gpu", undefined),
    processes: () => invoke("system:processes", undefined),
  },
  net: {
    log: () => invoke("net:log", undefined),
    clearLog: () => invoke("net:clearLog", undefined),
  },
  site: {
    setZoom: (i) => invoke("site:setZoom", i),
    setDesktop: (i) => invoke("site:setDesktop", i),
    listDisplay: () => invoke("site:listDisplay", undefined),
    clearDisplay: (i) => invoke("site:clearDisplay", i),
  },
  zoom: {
    forTab: (i) => invoke("zoom:forTab", i),
    set: (i) => invoke("zoom:set", i),
    step: (i) => invoke("zoom:step", i),
    reset: (i) => invoke("zoom:reset", i),
  },

  vault: {
    status: () => invoke("vault:status", undefined),
    list: () => invoke("vault:list", undefined),
    create: (i) => invoke("vault:create", i),
    update: (i) => invoke("vault:update", i),
    delete: (i) => invoke("vault:delete", i),
    reveal: (i) => invoke("vault:reveal", i),
    forOrigin: (i) => invoke("vault:forOrigin", i),
    rotateKey: () => invoke("vault:rotateKey", undefined),
    export: (i) => invoke("vault:export", i),
    import: (i) => invoke("vault:import", i),
    destroy: () => invoke("vault:destroy", undefined),
  },

  security: {
    posture: () => invoke("security:posture", undefined),
    sites: () => invoke("security:sites", undefined),
    site: (i) => invoke("security:site", i),
    setSite: (i) => invoke("security:setSite", i),
    clearSites: (i = {}) => invoke("security:clearSites", i),
    revealStorage: () => invoke("security:revealStorage", undefined),
  },

  permission: {
    pending: () => invoke("permission:pending", undefined),
    answer: (i) => invoke("permission:answer", i),
    grants: () => invoke("permission:grants", undefined),
    forget: (i) => invoke("permission:forget", i),
  },

  page: {
    edit: (i) => invoke("page:edit", i),
    zoom: (i) => invoke("page:zoom", i),
    print: () => invoke("page:print", undefined),
    savePdf: (i) => invoke("page:savePdf", i),
    reloadHard: () => invoke("page:reloadHard", undefined),
    stop: () => invoke("page:stop", undefined),
    contextMenu: (i) => invoke("page:contextMenu", i),
  },

  autofill: {
    accept: (i) => invoke("autofill:accept", i),
    dismiss: (i) => invoke("autofill:dismiss", i),
    save: (i) => invoke("autofill:save", i),
  },

  devtools: {
    state: () => invoke("devtools:state", undefined),
    open: (i) => invoke("devtools:open", i),
    close: () => invoke("devtools:close", undefined),
    toggle: (i) => invoke("devtools:toggle", i),
    cssAudit: (i) => invoke("devtools:cssAudit", i),
    exportPage: (i) => invoke("devtools:exportPage", i),
    exportCssSheet: (i) => invoke("devtools:exportCssSheet", i),
    pageSource: (i) => invoke("devtools:pageSource", i),
    perf: (i) => invoke("devtools:perf", i),
    storage: (i) => invoke("devtools:storage", i),
  },
  auth: {
    state: () => invoke("auth:state", undefined),
    accounts: () => invoke("auth:accounts", undefined),
    challenge: () => invoke("auth:challenge", undefined),
    createAccount: (i) => invoke("auth:createAccount", i),
    signIn: (i) => invoke("auth:signIn", i),
    unlock: (i) => invoke("auth:unlock", i),
    signOut: () => invoke("auth:signOut", undefined),
    setLock: (i) => invoke("auth:setLock", i),
    setGoogleIdentity: (i) => invoke("auth:setGoogleIdentity", i),
    googleIdentity: () => invoke("auth:googleIdentity", undefined),
    deleteAccount: (i) => invoke("auth:deleteAccount", i),
    passwordProblem: (i) => invoke("auth:passwordProblem", i),
    localVerificationCode: (i) => invoke("auth:localVerificationCode", i),
    confirmVerification: (i) => invoke("auth:confirmVerification", i),
    attempts: () => invoke("auth:attempts", undefined),
    requireUnlocked: () => invoke("auth:requireUnlocked", undefined),
  },

  google: {
    clientId: () => invoke("google:clientId", undefined),
    beginSignIn: () => invoke("google:beginSignIn", undefined),
    setClientId: (i) => invoke("google:setClientId", i),
    setClientSecret: (i) => invoke("google:setClientSecret", i),
    hasClientSecret: () => invoke("google:hasClientSecret", undefined),
    lastAttempt: () => invoke("google:lastAttempt", undefined),
    redirectUri: () => invoke("google:redirectUri", undefined),
    status: () => invoke("google:status", undefined),
    signOut: () => invoke("google:signOut", undefined),
  },

  backend: {
    status: () => invoke("backend:status", undefined),
    setDomain: (i) => invoke("backend:setDomain", i),
    setEnabled: (i) => invoke("backend:setEnabled", i),
    checkUpdate: () => invoke("backend:checkUpdate", undefined),
    syncStatus: () => invoke("backend:syncStatus", undefined),
  },
  zen: {
    state: () => invoke("zen:state", undefined),
    set: (i) => invoke("zen:set", i),
  },
  power: {
    sweep: () => invoke("power:sweep", undefined),
  },
  events: { on },
  env,
};

/** The inert surface handed to third-party pages: metadata only, zero IPC. */
export function inertBridge(): NexusApi {
  return {
    env,
    tabs: undefined,
    windows: undefined,
    workspaces: undefined,
    bookmarks: undefined,
    history: undefined,
    downloads: undefined,
    passwords: undefined,
    dialogs: undefined,
    os: undefined,
    shell: undefined,
    search: undefined,
    settings: undefined,
    addons: undefined,
    ai: undefined,
    themes: undefined,
    vpn: undefined,
    google: undefined,
    auth: undefined,
    shield: undefined,
    capture: undefined,
    data: undefined,
    system: undefined,
    net: undefined,
    zen: undefined,
    power: undefined,
    events: { on: () => () => undefined },
  } as unknown as NexusApi;
}

export function expose(bridge: NexusApi): void {
  contextBridge.exposeInMainWorld("nexus", bridge);
}
