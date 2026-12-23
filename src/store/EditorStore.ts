import { countWords } from "@/lib/words";
import { confirm } from "@tauri-apps/plugin-dialog";
import { create } from "zustand";
import type { Editor } from "@tiptap/core";
import { vaultApi } from "@/lib/tauri";
import type { Frontmatter } from "@/types/vault";
import { pushClosed, pushRecent, reorder } from "./tabUtils";
import { useSettingsStore } from "./SettingsStore";

export type SaveStatus = "idle" | "saving" | "saved" | "error";

type EditorState = {
  /** Open tabs, as note paths in display order. */
  tabs: string[];
  /** Stack of closed tab paths, most recent last (for ⌘⇧T). */
  closedTabs: string[];
  /** Recently opened note paths, most recent first (palette empty state). */
  recentPaths: string[];
  /** Path of the note currently shown, null when nothing is open. */
  activePath: string | null;
  frontmatter: Frontmatter | null;
  /** Last loaded or successfully saved Markdown. */
  body: string;
  /** Synchronous for source mode, coalesced for rich text. Call latestBody for exact text. */
  liveBody: string;
  words: number;
  outlineBody: string;
  latestBody: () => string;
  markRichDirty: (read: () => string) => void;
  /** Bumped on every load so the editor can reset its content. */
  loadCounter: number;
  version: string;
  conflict: boolean;
  recovering: boolean;
  recoveryFailed: boolean;
  recover: (action: "copy" | "reload") => Promise<void>;
  dirty: boolean;
  saveStatus: SaveStatus;
  /** Persist the latest draft, waiting for any in-flight write. False keeps the draft open. */
  flush: () => Promise<boolean>;
  /** The live Tiptap instance (used by the AI panel / outline to read content). */
  editor: Editor | null;
  setEditor: (editor: Editor | null) => void;
  /**
   * Open a note. By default it replaces the note in the current tab;
   * pass `newTab: true` (Cmd/Ctrl+click) to open it in a new tab.
   * A note that is already open just gets activated.
   */
  openNote: (path: string, opts?: { newTab?: boolean }) => Promise<void>;
  closeTab: (path: string) => Promise<void>;
  reopenTab: () => Promise<void>;
  closeOthers: (path: string) => Promise<void>;
  closeAll: () => Promise<boolean>;
  closeToRight: (path: string) => Promise<void>;
  reorderTab: (from: number, to: number) => void;
  /** Re-read the active note from disk (after sync downloaded a new version). No-op when dirty. */
  reloadActive: () => Promise<void>;
  checkExternal: (current: () => boolean) => Promise<void>;
  markDirty: (liveBody: string) => void;
  handleRename: (oldPath: string, newPath: string) => void;
  handleDelete: (path: string) => void;
};

const vault = () => useSettingsStore.getState().vaultPath;

/** Rewrite a path affected by a rename of `from` (itself or a folder above it). */
const remap = (path: string, from: string, to: string) =>
  path === from
    ? to
    : path.startsWith(from + "/") || path.startsWith(from + "\\")
      ? to + path.slice(from.length)
      : path;

const emptyNote = {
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

const SAVE_DEBOUNCE_MS = 800;

export const useEditorStore = create<EditorState>()((set, get) => {
  let loadSequence = 0;
  let externalSequence = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<boolean> | undefined;

  let pending: (() => string) | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let maxTimer: ReturnType<typeof setTimeout> | undefined;
  let editGeneration = 0;
  const resetDraft = () => {
    clearTimeout(idleTimer);
    clearTimeout(maxTimer);
    idleTimer = maxTimer = undefined;
    pending = undefined;
  };
  const stats = (text: string) => ({ words: countWords(text), outlineBody: text });
  const latestBody = () => {
    let text: string;
    try {
      text = pending ? pending() : get().liveBody;
    } catch {
      set({ saveStatus: "error" });
      throw new Error("markdown_serialization_failed");
    }
    resetDraft();
    if (text !== get().outlineBody || text !== get().liveBody) set({ liveBody: text, ...stats(text) });
    return text;
  };
  const updateDerived = () => {
    try {
      latestBody();
    } catch {
      /* Retain the failing snapshot until corrected or retried. */
    }
  };
  const edit = (value: string | (() => string)) => {
    if (!get().activePath) return;
    ++loadSequence;
    ++editGeneration;
    pending = typeof value === "string" ? undefined : value;
    set({
      dirty: true,
      ...(typeof value === "string" ? { liveBody: value } : {}),
      saveStatus: writing ? "saving" : "idle",
    });
    clearTimeout(idleTimer);
    idleTimer = setTimeout(updateDerived, 150);
    maxTimer ??= setTimeout(updateDerived, 1000);
    clearTimeout(timer);
    if (!get().conflict) timer = setTimeout(flush, SAVE_DEBOUNCE_MS);
  };

  // New rich input may not yet have a string when an earlier IPC write returns.
  const writeDraft = async () => {
    if (get().conflict) return false;
    while (get().dirty) {
      const { activePath, frontmatter, loadCounter, version } = get();
      const generation = editGeneration;
      const v = vault();
      if (!v || !activePath || !frontmatter) return false;
      set({ saveStatus: "saving" });
      try {
        const liveBody = latestBody();
        const updated = await vaultApi.writeNote(v, activePath, frontmatter, liveBody, version);
        if (v !== vault() || get().loadCounter !== loadCounter || get().activePath !== activePath) {
          return false;
        }
        const dirty = editGeneration !== generation;
        set({
          frontmatter: updated.frontmatter,
          version: updated.version,
          body: liveBody,
          dirty,
          saveStatus: dirty ? "saving" : "saved",
        });
      } catch (e) {
        if (e === "note_conflict") {
          clearTimeout(timer);
          set({ conflict: true, saveStatus: "error" });
        } else {
          set({ saveStatus: "error" });
          if (!(e instanceof Error && e.message === "markdown_serialization_failed"))
            console.error("failed to save note:", e);
        }
        return false;
      }
    }
    return true;
  };

  const flush = () => {
    clearTimeout(timer);
    if (writing) return writing;
    if (!get().dirty) return Promise.resolve(true);
    writing = writeDraft().finally(() => {
      writing = undefined;
    });
    return writing;
  };

  // Only commit tab changes once the destination is readable. A newer
  // navigation or edit invalidates outstanding reads, even after autosave.
  type TabPatch = Partial<Pick<EditorState, "tabs" | "closedTabs">>;
  const loadNote = async (path: string, patch: TabPatch = {}) => {
    const seq = ++loadSequence;
    const v = vault();
    if (!v || !(await flush()) || seq !== loadSequence || get().dirty) return;
    try {
      const note = await vaultApi.readNote(v, path);
      if (seq !== loadSequence || vault() !== v) return;
      set((s) => ({
        ...patch,
        activePath: path,
        recentPaths: pushRecent(s.recentPaths, path),
        version: note.version,
        conflict: false,
        recoveryFailed: false,
        frontmatter: note.frontmatter,
        body: note.body,
        liveBody: note.body,
        ...stats(note.body),
        loadCounter: s.loadCounter + 1,
        dirty: false,
        saveStatus: "idle",
      }));
    } catch (e) {
      if (seq === loadSequence) {
        set({ saveStatus: "error" });
        console.error("failed to open note:", e);
      }
    }
  };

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
    const seq = ++loadSequence;
    if (!tabs.length) {
      if (!(await flush()) || seq !== loadSequence || get().dirty) return;
      set({ ...patch, ...emptyNote });
    } else {
      set(patch);
    }
  };

  return {
    ...emptyNote,
    tabs: [],
    closedTabs: [],
    recentPaths: [],
    loadCounter: 0,
    editor: null,
    setEditor: (editor) => set({ editor }),
    flush,
    recover: async (action) => {
      const { conflict, recovering, activePath, frontmatter } = get();
      const v = vault();
      if (!v || !conflict || recovering || !activePath || !frontmatter) return;
      const seq = ++loadSequence;
      set({ recovering: true, recoveryFailed: false });
      try {
        if (action === "reload") {
          const approved = await confirm(useSettingsStore.getState().t.discardDraft, {
            kind: "warning",
          });
          if (!approved || seq !== loadSequence || v !== vault()) return;
        }
        const { path, note } =
          action === "copy"
            ? await vaultApi.saveDraftCopy(v, activePath, frontmatter, latestBody())
            : { path: activePath, note: await vaultApi.readNote(v, activePath) };
        if (v !== vault() || seq !== loadSequence || get().activePath !== activePath) return;
        resetDraft();
        set((s) => ({
          activePath: path,
          tabs: s.tabs.map((p) => (p === activePath ? path : p)),
          recentPaths: pushRecent(s.recentPaths, path),
          frontmatter: note.frontmatter,
          body: note.body,
          liveBody: note.body,
          ...stats(note.body),
          version: note.version,
          dirty: false,
          conflict: false,
          loadCounter: s.loadCounter + 1,
          saveStatus: "saved",
        }));
      } catch {
        set({ recoveryFailed: true });
      } finally {
        set({ recovering: false });
      }
    },
    markDirty: edit,
    markRichDirty: edit,
    latestBody,

    openNote: async (path, opts) => {
      const { tabs, activePath } = get();
      if (activePath === path) {
        ++loadSequence;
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

    checkExternal: async (current) => {
      const request = ++externalSequence;
      const v = vault();
      const path = get().activePath;
      if (!path || !v) return;
      if (writing) await writing;
      const { loadCounter, version } = get();
      const seq = loadSequence;
      const valid = () =>
        current() &&
        v === vault() &&
        request === externalSequence &&
        seq === loadSequence &&
        get().loadCounter === loadCounter &&
        get().activePath === path &&
        get().version === version &&
        !writing;
      if (!valid()) return;
      try {
        const note = await vaultApi.readNote(v, path);
        if (!valid() || version === note.version) return;
        if (!get().dirty) {
          set({
            body: note.body,
            liveBody: note.body,
            ...stats(note.body),
            frontmatter: note.frontmatter,
            version: note.version,
            loadCounter: loadCounter + 1,
            saveStatus: "idle",
          });
          return;
        }
      } catch (error) {
        if (!valid() || error !== "note_missing") return;
        if (!get().dirty) {
          get().handleDelete(path);
          return;
        }
      }
      clearTimeout(timer);
      set({ conflict: true, saveStatus: "error" });
    },
    reloadActive: async () => {
      const { activePath, dirty } = get();
      if (activePath && !dirty) await loadNote(activePath);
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
      ++loadSequence;
      set((s) => ({ tabs: reorder(s.tabs, from, to) }));
    },

    handleRename: (oldPath, newPath) => {
      ++loadSequence;
      const rewrite = (path: string) => remap(path, oldPath, newPath);
      set((s) => ({
        tabs: s.tabs.map(rewrite),
        closedTabs: s.closedTabs.map(rewrite),
        recentPaths: s.recentPaths.map(rewrite),
        activePath: s.activePath ? rewrite(s.activePath) : null,
      }));
    },

    handleDelete: (path) => {
      ++loadSequence;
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
});
