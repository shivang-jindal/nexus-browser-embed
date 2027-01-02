/**
 * Performance audit for the open page — the `nexus://perf` developer page.
 *
 * The page's own PerformanceObserver data (navigation timing + resource
 * timing) is read from an isolated world and summarized here: totals plus
 * the slowest and largest resources. The summarizer is pure and tested;
 * the collector is a single self-contained expression returning JSON.
 */

export type PerfResource = {
  name: string;
  type: string;
  duration: number;
  transferSize: number;
  decodedBodySize: number;
};

export type PerfTiming = {
  responseStart: number;
  domContentLoaded: number;
  loadEvent: number;
  duration: number;
} | null;

export type CollectedPerf = {
  url: string;
  title: string;
  timing: PerfTiming;
  resources: PerfResource[];
};

export type PerfResourceSummary = {
  name: string;
  type: string;
  duration: number;
  transferSize: number;
};

export type PerfSummary = {
  url: string;
  title: string;
  responseStart: number | null;
  domContentLoaded: number | null;
  loadEvent: number | null;
  duration: number | null;
  resourceCount: number;
  totalTransferBytes: number;
  slowest: PerfResourceSummary[];
  largest: PerfResourceSummary[];
};

function roundMs(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
}

function slim(r: PerfResource): PerfResourceSummary {
  return {
    name: r.name,
    type: r.type || "other",
    duration: Math.round(r.duration || 0),
    transferSize: r.transferSize || 0,
  };
}

/** Shape collected timing data into the page summary. Pure. */
export function summarizePerf(collected: CollectedPerf, limit = 15): PerfSummary {
  const resources = Array.isArray(collected.resources) ? collected.resources : [];
  const slowest = [...resources].sort((a, b) => b.duration - a.duration).slice(0, limit).map(slim);
  const largest = [...resources].sort((a, b) => b.transferSize - a.transferSize).slice(0, 5).map(slim);
  const timing = collected.timing;
  return {
    url: collected.url,
    title: collected.title,
    responseStart: timing ? roundMs(timing.responseStart) : null,
    domContentLoaded: timing ? roundMs(timing.domContentLoaded) : null,
    loadEvent: timing ? roundMs(timing.loadEvent) : null,
    duration: timing ? roundMs(timing.duration) : null,
    resourceCount: resources.length,
    totalTransferBytes: resources.reduce((sum, r) => sum + (r.transferSize || 0), 0),
    slowest,
    largest,
  };
}

/**
 * Runs inside the page (isolated world). Resource entries are capped at
 * 500 and names at 300 chars to bound the IPC payload; durations and
 * transfer sizes are the Performance API's own numbers.
 */
export const PERF_COLLECTOR = `(() => {
  let timing = null;
  try {
    const nav = performance.getEntriesByType("navigation")[0];
    if (nav) {
      timing = {
        responseStart: nav.responseStart,
        domContentLoaded: nav.domContentLoadedEventEnd,
        loadEvent: nav.loadEventEnd,
        duration: nav.duration,
      };
    }
  } catch (e) { timing = null; }
  let resources = [];
  try {
    resources = performance.getEntriesByType("resource").slice(0, 500).map((e) => ({
      name: String(e.name || "").slice(0, 300),
      type: e.initiatorType || "other",
      duration: Math.round(e.duration || 0),
      transferSize: e.transferSize || 0,
      decodedBodySize: e.decodedBodySize || 0,
    }));
  } catch (e) { resources = []; }
  return JSON.stringify({ timing, resources });
})()`;

/** World id for the perf collector; css audit uses 9912, extensions 9910/9911. */
export const PERF_WORLD_ID = 9913;

/** Collect performance data from a page's webContents. Null when unreadable. */
export async function collectPerf(wc: Electron.WebContents): Promise<CollectedPerf | null> {
  try {
    const raw = (await wc.executeJavaScriptInIsolatedWorld(
      PERF_WORLD_ID,
      [{ code: PERF_COLLECTOR }],
      false,
    )) as string;
    const parsed = JSON.parse(raw) as { timing: PerfTiming; resources: PerfResource[] };
    return {
      url: wc.getURL(),
      title: wc.getTitle(),
      timing: parsed.timing ?? null,
      resources: Array.isArray(parsed.resources) ? parsed.resources : [],
    };
  } catch {
    return null;
  }
}
