import type { StateCreator } from "zustand";

/**
 * Reusable Zustand helpers.
 *
 * zustand v5's `StateCreator` is heavily generic over store mutators, which
 * makes it painful to annotate inline. Each factory below therefore builds a
 * plainly-typed slice with `SetState`/`GetState` and is lifted into a
 * `StateCreator` through the single `toCreator` adapter at the bottom.
 */

type SetState<S> = (
  partial: S | Partial<S> | ((state: S) => S | Partial<S>),
  replace?: boolean,
) => void;
type GetState<S> = () => S;

/**
 * Apply a partial update.
 *
 * TypeScript cannot reduce `Partial<CrudSlice<T> & E>` for a generic `E`, so
 * the updater is funnelled through here rather than casting at every call site.
 */
function patch<S>(
  set: SetState<S>,
  fn: (state: S) => Record<string, unknown>,
): void {
  set(((state: S) => fn(state)) as unknown as (state: S) => Partial<S>);
}

/** Adapt a plain `(set, get) => slice` builder into a zustand slice creator. */
function toCreator<S>(build: (set: SetState<S>, get: GetState<S>) => S) {
  return build as unknown as StateCreator<S, [], []>;
}

/* ------------------------------- logger ------------------------------- */

/**
 * Middleware that logs every state transition. Wraps the store's `set` before
 * the real slice creators observe it.
 */
export function withLogger<S extends object>(
  config: StateCreator<S, [], []>,
  name = "store",
): StateCreator<S, [], []> {
  return ((set, get, api) =>
    config(
      ((...args: Parameters<typeof set>) => {
        const before = get();
        set(...args);
        const after = get();
        if (before !== after) {
          console.info(`[store:${name}] changed`, Object.keys(after as object));
        }
      }) as typeof set,
      get,
      api,
    )) as StateCreator<S, [], []>;
}

/* -------------------------------- crud -------------------------------- */

export type CrudSlice<T extends { id: string }> = {
  items: Record<string, T>;
  ids: string[];
  activeId: string | null;
  setActive: (id: string | null) => void;
  create: (partial?: Partial<Omit<T, "id">>) => T;
  update: (id: string, patch: Partial<T>) => T;
  upsert: (item: T) => T;
  remove: (id: string) => boolean;
  find: (id: string) => T | undefined;
  list: () => T[];
};

export function createCrudSlice<T extends { id: string }, E extends object = object>(
  defaultItemFactory: () => Omit<T, "id">,
  makeId: () => string,
): StateCreator<CrudSlice<T> & E, [], []> {
  type S = CrudSlice<T> & E;

  return toCreator<S>((set, get) => {
    const slice: CrudSlice<T> = {
      items: {},
      ids: [],
      activeId: null,

      setActive: (id) => set({ activeId: id } as Partial<S>),

      create: (partial) => {
        const id = makeId();
        const item = { ...defaultItemFactory(), ...(partial ?? {}), id } as T;
        patch(set, (s) => ({ items: { ...s.items, [id]: item }, ids: [...s.ids, id] }));
        return item;
      },

      update: (id, patchData) => {
        const prev = get().items[id];
        if (!prev) throw new Error(`Missing entity: ${id}`);
        const next = { ...prev, ...patchData };
        patch(set, (s) => ({ items: { ...s.items, [id]: next } }));
        return next;
      },

      upsert: (item) => {
        if (get().items[item.id]) return get().update(item.id, item);
        patch(set, (s) => ({
          items: { ...s.items, [item.id]: item },
          ids: s.ids.includes(item.id) ? s.ids : [...s.ids, item.id],
        }));
        return item;
      },

      remove: (id) => {
        if (!get().items[id]) return false;
        patch(set, (s) => {
          const items = { ...s.items };
          delete items[id];
          return {
            items,
            ids: s.ids.filter((x) => x !== id),
            activeId: s.activeId === id ? null : s.activeId,
          };
        });
        return true;
      },

      find: (id) => get().items[id],

      list: () =>
        get()
          .ids.map((id) => get().items[id])
          .filter((t): t is T => t !== undefined),
    };

    return slice as S;
  });
}

/* -------------------------------- async -------------------------------- */

export type AsyncSlice<T, E = Error> = {
  data: T | null;
  error: E | null;
  loading: boolean;
  run: (
    fn: (signal: AbortSignal) => Promise<T>,
    options?: { append?: boolean },
  ) => Promise<T>;
  reset: () => void;
};

/**
 * Request slice with automatic cancellation: starting a new `run` aborts the
 * previous caller's AbortSignal so stale responses can be discarded.
 */
export function createAsyncSlice<T, E = Error>(): StateCreator<AsyncSlice<T, E>, [], []> {
  return toCreator<AsyncSlice<T, E>>((set, get) => {
    let controller: AbortController | null = null;

    return {
      data: null,
      error: null,
      loading: false,

      run: async (fn, options) => {
        controller?.abort();
        controller = new AbortController();
        const signal = controller.signal;
        set({ loading: true, error: null });

        try {
          const data = await fn(signal);
          if (signal.aborted) return data;

          const existing = get().data;
          if (options?.append && Array.isArray(existing) && Array.isArray(data)) {
            set({
              loading: false,
              data: [...(existing as unknown[]), ...(data as unknown[])] as unknown as T,
            });
          } else {
            set({ loading: false, data });
          }
          return data;
        } catch (err) {
          if (signal.aborted) throw err;
          set({ loading: false, error: err as E, data: null });
          throw err;
        }
      },

      reset: () => {
        controller?.abort();
        controller = null;
        set({ data: null, error: null, loading: false });
      },
    };
  });
}

/* ------------------------------ selection ------------------------------ */

export type SelectionSlice<TKey extends string = string> = {
  selected: Set<TKey>;
  toggle: (key: TKey) => void;
  select: (key: TKey) => void;
  deselect: (key: TKey) => void;
  clearSelection: () => void;
  isSelected: (key: TKey) => boolean;
};

export function createSelectionSlice<
  TKey extends string = string,
>(): StateCreator<SelectionSlice<TKey>, [], []> {
  return toCreator<SelectionSlice<TKey>>((set, get) => ({
    selected: new Set<TKey>(),

    toggle: (key) =>
      set((s) => {
        const next = new Set(s.selected);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return { selected: next };
      }),

    select: (key) => set((s) => ({ selected: new Set(s.selected).add(key) })),

    deselect: (key) =>
      set((s) => {
        const next = new Set(s.selected);
        next.delete(key);
        return { selected: next };
      }),

    clearSelection: () => set({ selected: new Set<TKey>() }),

    isSelected: (key) => get().selected.has(key),
  }));
}