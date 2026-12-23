import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import { syncApi, type SyncPreview } from "@/lib/tauri";
import { useSettingsStore } from "./SettingsStore";
import { useVaultStore } from "./VaultStore";
import { useEditorStore } from "./EditorStore";

export type SyncStatus = "idle" | "syncing" | "success" | "error";

type SyncState = {
  status: SyncStatus;
  progress: { current: number; total: number } | null;
  lastSyncAt: number | null;
  lastError: string | null;
  /** Conflict copies created by the last sync (vault-relative paths). */
  lastConflicts: string[];
  preview: SyncPreview | null;
  reviewTarget: string | null;
  paused: boolean;
  skipped: string[];
  review: (accepted: boolean) => Promise<void>;
  lastSkippedDeletes: number;
  syncNow: (manual?: boolean, approval?: string) => Promise<void>;
};

function target() {
  const s = useSettingsStore.getState();
  return JSON.stringify([s.vaultPath, s.webdavUrl, s.webdavUsername, s.webdavRemoteDir]);
}

export const useSyncStore = create<SyncState>()((set, get) => ({
  status: "idle",
  progress: null,
  lastSyncAt: null,
  lastError: null,
  lastConflicts: [],
  lastSkippedDeletes: 0,

  preview: null,
  reviewTarget: null,
  paused: false,
  skipped: [],
  review: async (accepted) => {
    const { preview, reviewTarget } = get();
    set({ preview: null, reviewTarget: null });
    if (accepted && preview && reviewTarget === target()) await get().syncNow(true, preview.token);
  },
  syncNow: async (manual = true, approval) => {
    if (get().preview) return;
    const identity = target();
    const { vaultPath, webdavUrl } = useSettingsStore.getState();
    if (!vaultPath || !webdavUrl || get().status === "syncing") return;
    // claim the syncing slot BEFORE any await, or a timer tick and a manual
    // click racing through the flush below would both invoke sync_now
    set({ status: "syncing", lastError: null, progress: null });

    const isCurrent = () => {
      if (target() === identity) return true;
      if (useSettingsStore.getState().vaultPath === vaultPath) set({ status: "idle", progress: null });
      return false;
    };
    try {
      if (!(await useEditorStore.getState().flush())) {
        throw new Error("Could not save pending edits");
      }
      if (!isCurrent()) return;
      const summary = await syncApi.syncNow(vaultPath, manual, approval ?? null);
      if (!isCurrent()) return;
      if (summary.paused || summary.preview) {
        set({
          status: "idle",
          paused: summary.paused,
          preview: manual ? summary.preview : null,
          reviewTarget: identity,
          progress: null,
        });
        return;
      }
      const changedLocally = summary.downloaded.length > 0 || summary.deletedLocal.length > 0;
      if (changedLocally) {
        await useVaultStore.getState().loadTree();
        if (!isCurrent()) return;
        const editor = useEditorStore.getState();
        if (editor.activePath) {
          const active = editor.activePath.replaceAll("\\", "/");
          const root = vaultPath.replaceAll("\\", "/").replace(/\/$/, "");
          const rel = active.startsWith(root + "/") ? active.slice(root.length + 1) : active;
          if (summary.deletedLocal.includes(rel)) {
            editor.handleDelete(editor.activePath);
          } else if (summary.downloaded.includes(rel)) {
            await editor.reloadActive();
          }
        }
      }
      if (!isCurrent()) return;
      set({
        status: "success",
        paused: false,
        skipped: summary.skipped ?? [],
        lastSyncAt: Date.now(),
        lastConflicts: summary.conflicts,
        lastSkippedDeletes: summary.skippedDeletes,
        progress: null,
      });
    } catch (e) {
      if (!isCurrent()) return;
      set({ status: "error", lastError: String(e), progress: null });
      // a failed run may still have downloaded/deleted files before the
      // error — refresh the tree so the UI doesn't show stale entries
      await useVaultStore.getState().loadTree();
    }
  },
}));

listen<{ current: number; total: number; path: string }>("sync://progress", (event) => {
  if (useSyncStore.getState().status !== "syncing") return;
  useSyncStore.setState({
    progress: { current: event.payload.current, total: event.payload.total },
  });
});
