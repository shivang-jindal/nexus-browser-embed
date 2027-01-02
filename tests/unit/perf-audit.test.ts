import { describe, it, expect } from "vitest";
import { summarizePerf, type CollectedPerf } from "../../packages/main/src/services/perf-audit";

/**
 * The perf summarizer behind `nexus://perf`: pure shaping of Performance
 * API data - rounding, null timing, slowest/largest ordering, totals.
 */

const resources = [
  { name: "https://x.test/app.js", type: "script", duration: 420.4, transferSize: 50_000, decodedBodySize: 90_000 },
  { name: "https://x.test/logo.png", type: "img", duration: 80.2, transferSize: 300_000, decodedBodySize: 310_000 },
  { name: "https://x.test/api", type: "fetch", duration: 900.9, transferSize: 2_000, decodedBodySize: 5_000 },
];

describe("summarizePerf", () => {
  it("rounds timing, totals transfers, and ranks slowest/largest", () => {
    const out = summarizePerf({
      url: "https://x.test/",
      title: "X",
      timing: { responseStart: 120.4, domContentLoaded: 640.6, loadEvent: 1500.2, duration: 1800.8 },
      resources,
    });
    expect(out.responseStart).toBe(120);
    expect(out.domContentLoaded).toBe(641);
    expect(out.loadEvent).toBe(1500);
    expect(out.duration).toBe(1801);
    expect(out.resourceCount).toBe(3);
    expect(out.totalTransferBytes).toBe(352_000);
    expect(out.slowest[0]?.name).toContain("/api");
    expect(out.slowest[0]?.duration).toBe(901);
    expect(out.largest[0]?.name).toContain("logo.png");
  });

  it("caps the slowest list at the limit", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      name: `r${i}.js`,
      type: "script",
      duration: i + 1,
      transferSize: i * 100,
      decodedBodySize: 0,
    }));
    const out = summarizePerf(
      { url: "https://x.test/", title: "", timing: null, resources: many },
      15,
    );
    expect(out.slowest).toHaveLength(15);
    expect(out.slowest[0]?.duration).toBe(40);
    expect(out.largest).toHaveLength(5);
    expect(out.largest[0]?.transferSize).toBe(3900);
  });

  it("reports null timing and zero totals for an empty page", () => {
    const out = summarizePerf({ url: "https://x.test/", title: "", timing: null, resources: [] });
    expect(out.duration).toBeNull();
    expect(out.responseStart).toBeNull();
    expect(out.resourceCount).toBe(0);
    expect(out.totalTransferBytes).toBe(0);
    expect(out.slowest).toEqual([]);
  });

  it("treats zero/negative timing fields as unavailable", () => {
    const out: CollectedPerf = {
      url: "https://x.test/",
      title: "",
      timing: { responseStart: 0, domContentLoaded: -5, loadEvent: 300, duration: 0 },
      resources: [],
    };
    const summary = summarizePerf(out);
    expect(summary.responseStart).toBeNull();
    expect(summary.domContentLoaded).toBeNull();
    expect(summary.loadEvent).toBe(300);
    expect(summary.duration).toBeNull();
  });
});
