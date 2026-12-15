/*
 * A throwaway visual harness: renders the real chrome against a mocked
 * window.nexus so it can be screenshotted without Electron.
 */
import React from "react";
import { createRoot } from "react-dom/client";
import "../src/styles/theme.css";
import "../src/styles/components.css";

type Any = Record<string, any>;

const settings = {
  verticalTabs: false,
  lowPowerMode: false,
  ecoMode: false,
  ramCap: 5,
  privacyNotificationsEnabled: true,
  autoSleepMinutes: 5,
  themeId: "obsidian",
  wallpaper: "aurora",
  reduceMotion: false,
  onboarded: true,
};

const tabs = [
  {
    id: "tab-1",
    workspaceId: "ws-1",
    url: "nexus://newtab",
    title: "New Tab",
    favicon: null,
    isLoading: false,
    isPinned: false,
    isAudible: false,
    isMuted: false,
    state: "active",
    canGoBack: false,
    canGoForward: false,
  },
  {
    id: "tab-2",
    workspaceId: "ws-1",
    url: "https://github.com/nexus-browser/nexus",
    title: "nexus-browser/nexus: a local-first browser",
    favicon: null,
    isLoading: true,
    isPinned: false,
    isAudible: true,
    isMuted: false,
    state: "loading",
    canGoBack: true,
    canGoForward: false,
  },
  {
    id: "tab-3",
    workspaceId: "ws-1",
    url: "https://developer.mozilla.org/en-US/docs/Web/CSS",
    title: "CSS: Cascading Style Sheets | MDN",
    favicon: null,
    isLoading: false,
    isPinned: true,
    isAudible: false,
    isMuted: true,
    state: "inactive",
    canGoBack: true,
    canGoForward: true,
  },
];

const workspace = {
  id: "ws-1",
  profileId: "default",
  name: "Personal",
  color: "#8c8c8c",
  order: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const noop = (): (() => void) => () => {};

/** A namespace where any method I did not bother to mock resolves quietly. */
const ns = (obj: Any): Any =>
  new Proxy(obj, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      if (prop === "then") return undefined;
      return async () => undefined;
    },
  });

const known: Any = {
  settings: ns({
    get: async () => settings,
    update: async () => settings,
  }),
  tabs: ns({
    list: async () => tabs,
    sleeping: async () => [],
    getSplitView: async () => ({
      primaryTabId: null,
      secondaryTabId: null,
      ratio: 0.5,
    }),
    thumbnail: async () => null,
  }),
  workspaces: ns({
    list: async () => [workspace],
    create: async () => workspace,
    reorder: async () => [workspace],
  }),
  events: ns({ on: noop }),
  zen: ns({ state: async () => ({ active: false }) }),
  auth: ns({ state: async () => ({ locked: false }) }),
  vpn: ns({
    status: async () => ({ connected: false, mode: "off", killSwitch: false, lastError: null }),
  }),
  permission: ns({ pending: async () => [] }),
  themes: ns({ list: async () => [] }),
  history: ns({ search: async () => [] }),
  bookmarks: ns({ list: async () => [] }),
  shield: ns({ stats: async () => ({ blocked: 0, enabled: true }) }),
  windows: ns({
    list: async () => [],
    toggleMaximize: async () => ({ maximized: false }),
  }),
  search: ns({ query: async () => [], acrossTabs: async () => [] }),
};

function fallback(): any {
  return new Proxy(
    function () {},
    {
      get(_target, prop) {
        if (prop === "then") return undefined;
        return fallback();
      },
      apply() {
        return Promise.resolve(undefined);
      },
    },
  );
}

(window as Any).nexus = new Proxy(known, {
  get(target, prop) {
    if (prop in target) return target[prop as string];
    return fallback();
  },
});

const { Chrome } = await import("../src/components/Chrome");

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");

createRoot(root).render(
  <React.StrictMode>
    <Chrome />
  </React.StrictMode>,
);
