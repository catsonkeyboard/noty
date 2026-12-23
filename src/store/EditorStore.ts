import { errorCode } from "@/lib/ipcErrors";
import { createPersistence } from "./editorPersistence";
import { createTabs, type TabPatch, emptyNote } from "./editorTabs";
import { confirm } from "@tauri-apps/plugin-dialog";
import { create } from "zustand";
import type { Editor } from "@tiptap/core";
import { vaultApi } from "@/lib/tauri";
import type { Frontmatter } from "@/types/vault";
import { pushRecent } from "./tabUtils";
import { useSettingsStore } from "./SettingsStore";

export type SaveStatus = "idle" | "saving" | "saved" | "error";

export type EditorState = {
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

export const useEditorStore = create<EditorState>()((set, get) => {
  let loadSequence = 0;
  let externalSequence = 0;
  const invalidate = () => ++loadSequence;
  const persistence = createPersistence(set, get, vault, invalidate);
  const { edit, flush, latestBody, resetDraft, stats } = persistence;

  // Only commit tab changes once the destination is readable. A newer
  // navigation or edit invalidates outstanding reads, even after autosave.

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

    ...createTabs(set, get, loadNote, invalidate, (seq) => seq === loadSequence),
    checkExternal: async (current) => {
      const request = ++externalSequence;
      const v = vault();
      const path = get().activePath;
      if (!path || !v) return;
      const writing = persistence.waitForWrite();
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
        !persistence.waitForWrite();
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
        if (!valid() || errorCode(error) !== "note_missing") return;
        if (!get().dirty) {
          get().handleDelete(path);
          return;
        }
      }
      persistence.cancelAutosave();
      set({ conflict: true, saveStatus: "error" });
    },
    reloadActive: async () => {
      const { activePath, dirty } = get();
      if (activePath && !dirty) await loadNote(activePath);
    },
  };
});
