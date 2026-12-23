import type { StoreApi } from "zustand";
import type { EditorState } from "./EditorStore";
import { pushClosed, reorder } from "./tabUtils";
export type TabPatch = Partial<Pick<EditorState, "tabs" | "closedTabs">>;
type TabActions = Pick<
  EditorState,
  | "openNote"
  | "closeTab"
  | "closeAll"
  | "reopenTab"
  | "closeOthers"
  | "closeToRight"
  | "reorderTab"
  | "handleRename"
  | "handleDelete"
>;
export const emptyNote = {
  activePath: null,
  frontmatter: null,
  version: "",
  conflict: false,
  recovering: false,
  recoveryFailed: false,
  body: "",
  liveBody: "",
  words: 0,
  outlineBody: "",
  dirty: false,
  saveStatus: "idle" as const,
};

/** Rewrite a path affected by a rename of `from` (itself or a folder above it). */
const remap = (path: string, from: string, to: string) =>
  path === from
    ? to
    : path.startsWith(from + "/") || path.startsWith(from + "\\")
      ? to + path.slice(from.length)
      : path;

export function createTabs(
  set: StoreApi<EditorState>["setState"],
  get: () => EditorState,
  loadNote: (path: string, patch?: TabPatch) => Promise<void>,
  invalidate: () => number,
  current: (seq: number) => boolean,
): TabActions {
  const keepTabs = async (
    tabs: string[],
    fallback: string | undefined,
    closedTabs = get().closedTabs,
  ) => {
    const { activePath } = get();
    const patch = { tabs, closedTabs };
    if (activePath && !tabs.includes(activePath) && fallback) {
      await loadNote(fallback, patch);
      return;
    }
    const seq = invalidate();
    if (!tabs.length) {
      if (!(await get().flush()) || !current(seq) || get().dirty) return;
      set({ ...patch, ...emptyNote });
    } else {
      set(patch);
    }
  };

  return {
    openNote: async (path, opts) => {
      const { tabs, activePath } = get();
      if (activePath === path) {
        invalidate();
        return;
      }
      let next = tabs;
      if (!tabs.includes(path)) {
        next =
          opts?.newTab || !activePath ? [...tabs, path] : tabs.map((t) => (t === activePath ? path : t));
      }
      await loadNote(path, { tabs: next });
    },

    closeTab: async (path) => {
      const { tabs, closedTabs } = get();
      const index = tabs.indexOf(path);
      if (index < 0) return;
      const next = tabs.filter((t) => t !== path);
      await keepTabs(next, next[Math.min(index, next.length - 1)], pushClosed(closedTabs, path));
    },

    closeAll: async () => {
      await keepTabs([], undefined, []);
      return get().tabs.length === 0;
    },

    reopenTab: async () => {
      const { closedTabs } = get();
      const path = closedTabs.at(-1);
      if (!path) return;
      await get().openNote(path, { newTab: true });
      if (get().activePath === path) set({ closedTabs: closedTabs.slice(0, -1) });
    },

    closeOthers: async (path) => {
      if (get().tabs.includes(path)) await keepTabs([path], path);
    },

    closeToRight: async (path) => {
      const { tabs } = get();
      const index = tabs.indexOf(path);
      if (index >= 0) await keepTabs(tabs.slice(0, index + 1), path);
    },

    reorderTab: (from, to) => {
      invalidate();
      set((s) => ({ tabs: reorder(s.tabs, from, to) }));
    },

    handleRename: (oldPath, newPath) => {
      invalidate();
      const rewrite = (path: string) => remap(path, oldPath, newPath);
      set((s) => ({
        tabs: s.tabs.map(rewrite),
        closedTabs: s.closedTabs.map(rewrite),
        recentPaths: s.recentPaths.map(rewrite),
        activePath: s.activePath ? rewrite(s.activePath) : null,
      }));
    },

    handleDelete: (path) => {
      invalidate();
      const keep = (t: string) => t !== path && !t.startsWith(path + "/") && !t.startsWith(path + "\\");
      const { tabs, activePath, dirty, recentPaths, closedTabs } = get();
      // A remote deletion may race with typing. Keep a new local draft open.
      const removedActive = activePath && !keep(activePath) && !dirty;
      const remaining = tabs.filter((t) => keep(t) || (dirty && t === activePath));
      set({
        tabs: remaining,
        recentPaths: recentPaths.filter(keep),
        closedTabs: closedTabs.filter(keep),
        ...(removedActive ? emptyNote : {}),
      });
      if (removedActive && remaining.length) void loadNote(remaining[remaining.length - 1]);
    },
  };
}
