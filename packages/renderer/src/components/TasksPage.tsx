import { useEffect, useMemo, useState } from "react";
import { nexus } from "../lib/api";

/**
 * `nexus://tasks` - the task manager.
 *
 * Chrome's Shift+Esc. A tab IS a renderer process, so the two can be put
 * side by side honestly: which tab is using the CPU, and which one is
 * holding the memory.
 *
 * This is the page that makes the browser's own resource use legible. The
 * memory panel on the new-tab page shows a total; this shows where it went.
 */

type ProcessRow = {
  pid: number;
  type: string;
  title: string;
  url: string;
  tabId: string | null;
  memoryBytes: number;
  cpuSeconds: number;
  cpuPercent: number;
};

/** A friendly name for Electron's process types. */
const TYPE_LABEL: Record<string, string> = {
  Tab: "Tab",
  Browser: "Browser",
  GPU: "GPU",
  Utility: "Utility",
};

function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function TasksPage() {
  const [rows, setRows] = useState<ProcessRow[]>([]);
  const [sort, setSort] = useState<"memory" | "cpu" | "name">("memory");
  const [ended, setEnded] = useState<number[]>([]);

  useEffect(() => {
    let alive = true;
    const tick = (): void => {
      void nexus.system
        .processes()
        .then((r) => {
          if (alive) setRows(r);
        })
        .catch(() => {});
    };
    tick();
    // Every two seconds. The numbers are a sample, not a running total,
    // and a faster poll would cost more than it told you.
    const t = window.setInterval(tick, 2000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);

  const sorted = useMemo(() => {
    const copy = [...rows];
    if (sort === "name") {
      copy.sort((a, b) => a.type.localeCompare(b.type) || a.pid - b.pid);
    } else if (sort === "cpu") {
      copy.sort((a, b) => b.cpuPercent - a.cpuPercent);
    } else {
      copy.sort((a, b) => b.memoryBytes - a.memoryBytes);
    }
    return copy;
  }, [rows, sort]);

  const totalMemory = rows.reduce((sum, r) => sum + r.memoryBytes, 0);
  const totalCpu = rows.reduce((sum, r) => sum + r.cpuPercent, 0);

  /**
   * End a task.
   *
   * For a tab, that means closing it - which is the honest equivalent of
   * killing a runaway renderer, because the renderer goes with the tab.
   */
  const endTask = async (row: ProcessRow): Promise<void> => {
    if (!row.tabId) return;
    setEnded((cur) => [...cur, row.pid]);
    try {
      await nexus.tabs.close({ tabId: row.tabId });
    } catch {
      /* the tab may already be gone */
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-8 py-8">
      <header className="mb-6">
        <h1 className="nx-gradient-text-3 text-[30px] font-black tracking-tight">
          Task manager
        </h1>
        <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-fg-muted">
          Every process the browser is running, and the tab each one belongs
          to. A tab is a renderer process, so this is the same picture Chrome
          draws &mdash; and the quickest way to see which page is costing you.
        </p>
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="nx-card flex items-center gap-5 px-4 py-2.5">
          <span>
            <span className="block text-[10px] uppercase tracking-[0.14em] text-fg-muted">
              Memory
            </span>
            <span className="block text-[16px] font-semibold tabular-nums">
              {mb(totalMemory)}
            </span>
          </span>
          <span>
            <span className="block text-[10px] uppercase tracking-[0.14em] text-fg-muted">
              CPU
            </span>
            <span className="block text-[16px] font-semibold tabular-nums">
              {totalCpu.toFixed(1)}%
            </span>
          </span>
          <span>
            <span className="block text-[10px] uppercase tracking-[0.14em] text-fg-muted">
              Processes
            </span>
            <span className="block text-[16px] font-semibold tabular-nums">
              {rows.length}
            </span>
          </span>
        </div>

        <div className="nx-segmented">
          {(["memory", "cpu", "name"] as const).map((s) => (
            <button
              key={s}
              aria-selected={sort === s}
              onClick={() => setSort(s)}
              className="capitalize"
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <div className="nx-card overflow-hidden">
        <table className="nx-table">
          <thead>
            <tr>
              <th className="w-28">Process</th>
              <th>Task</th>
              <th className="w-24 text-right">Memory</th>
              <th className="w-24 text-right">CPU</th>
              <th className="w-24 text-right">Total CPU</th>
              <th className="w-24" />
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => (
              <tr key={row.pid}>
                <td className="nx-mono text-fg-muted">
                  {TYPE_LABEL[row.type] ?? row.type}
                </td>
                <td className="max-w-0">
                  <span className="block truncate">
                    {row.title || (row.url ? row.url : "—")}
                  </span>
                  {row.url && row.title && (
                    <span className="block truncate text-[11px] text-fg-muted">
                      {row.url}
                    </span>
                  )}
                </td>
                <td className="text-right tabular-nums">{mb(row.memoryBytes)}</td>
                <td className="text-right tabular-nums">
                  {row.cpuPercent.toFixed(1)}%
                </td>
                <td className="text-right tabular-nums text-fg-muted">
                  {row.cpuSeconds.toFixed(1)}s
                </td>
                <td className="text-right">
                  {row.tabId && !ended.includes(row.pid) && (
                    <button
                      onClick={() => void endTask(row)}
                      className="nx-btn nx-btn-ghost h-6 px-2 text-[11px]"
                      title="Close this tab and end its process"
                    >
                      End task
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-4 text-[11.5px] text-fg-muted">
        The numbers are a two-second sample, not a running total. Ending a
        task closes the tab it belongs to, which takes its renderer process
        with it.
      </p>
    </div>
  );
}
