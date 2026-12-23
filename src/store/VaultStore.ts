import { errorMessage } from "@/lib/ipcErrors";
import { create } from "zustand";
import { vaultApi } from "@/lib/tauri";
import type { TreeNode } from "@/types/vault";
import { useEditorStore } from "./EditorStore";
import { useSettingsStore } from "./SettingsStore";

type VaultState = {
  indexRevision: number;
  watchDegraded: boolean;
  tree: TreeNode[];
  expandedDirs: Set<string>;
  loading: boolean;
  error: string | null;
  /** Path briefly highlighted after Breadcrumb reveal (null = none). */
  revealedPath: string | null;
  loadTree: () => Promise<void>;
  toggleDir: (path: string) => void;
  expandDir: (path: string) => void;
  revealPath: (path: string) => void;
  createNote: (dir: string, title: string) => Promise<string | null>;
  createFolder: (dir: string, name: string) => Promise<void>;
  rename: (path: string, newName: string) => Promise<string | null>;
  remove: (path: string) => Promise<void>;
  move: (from: string, toDir: string) => Promise<string | null>;
};

const vault = () => useSettingsStore.getState().vaultPath;

let treeRequest = 0;
let revealTimer: NodeJS.Timeout | number | null = null;

// Apply file operations and their tab/tree effects together, not in each UI caller.
async function mutate(
  action: (root: string) => Promise<string | void>,
  options: { existing?: string; expand?: string } = {},
): Promise<string | null> {
  const root = vault();
  if (!root) return null;
  const { existing, expand } = options;
  const editor = useEditorStore.getState();
  if (existing && !(await editor.flush())) return null;
  if (vault() !== root) return null;
  try {
    const result = await action(root);
    if (vault() !== root) return null;
    if (existing) {
      if (result) editor.handleRename(existing, result);
      else editor.handleDelete(existing);
    }
    const store = useVaultStore.getState();
    if (expand) store.expandDir(expand);
    await store.loadTree();
    return vault() === root && result ? result : null;
  } catch (e) {
    if (vault() === root)
      useVaultStore.setState({ error: errorMessage(e, useSettingsStore.getState().t, "fileError") });
    return null;
  }
}

export const useVaultStore = create<VaultState>()((set, get) => ({
  tree: [],
  indexRevision: 0,
  watchDegraded: false,
  expandedDirs: new Set<string>(),
  loading: false,
  error: null,
  revealedPath: null,

  loadTree: async () => {
    const v = vault();
    if (!v) return;
    const request = ++treeRequest;
    set({ loading: true, error: null });
    try {
      const tree = await vaultApi.listVault(v);
      if (v === vault() && request === treeRequest) set({ tree, loading: false });
    } catch (e) {
      if (v === vault() && request === treeRequest)
        set({ error: errorMessage(e, useSettingsStore.getState().t, "fileError"), loading: false });
    }
  },

  toggleDir: (path) => {
    const expanded = new Set(get().expandedDirs);
    if (expanded.has(path)) expanded.delete(path);
    else expanded.add(path);
    set({ expandedDirs: expanded });
  },

  expandDir: (path) => {
    const expanded = new Set(get().expandedDirs);
    expanded.add(path);
    set({ expandedDirs: expanded });
  },

  revealPath: (path) => {
    const { expandedDirs } = get();
    const next = new Set(expandedDirs);
    // expand the dir itself and all its ancestors
    let cur = path;
    while (cur.includes("/")) {
      next.add(cur);
      cur = cur.slice(0, cur.lastIndexOf("/"));
    }
    set({ expandedDirs: next, revealedPath: path });
    // clear the highlight after a beat; replacing the timer keeps
    // rapid re-reveals of the same path highlighted for the full span
    if (revealTimer) clearTimeout(revealTimer);
    revealTimer = setTimeout(() => set({ revealedPath: null }), 1200);
  },

  createNote: (dir, title) => mutate((v) => vaultApi.createNote(v, dir, title), { expand: dir }),

  createFolder: async (dir, name) => {
    await mutate((v) => vaultApi.createFolder(v, dir, name), { expand: dir });
  },

  rename: (path, name) => mutate((v) => vaultApi.renameEntry(v, path, name), { existing: path }),

  remove: async (path) => {
    await mutate((v) => vaultApi.deleteEntry(v, path), { existing: path });
  },

  move: (from, toDir) =>
    mutate((v) => vaultApi.moveEntry(v, from, toDir), { existing: from, expand: toDir }),
}));
