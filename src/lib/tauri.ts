import { invoke } from "@tauri-apps/api/core";
import type { Frontmatter, NoteFile, SearchHit, TreeNode } from "@/types/vault";

export const vaultApi = {
  watch: (vault: string, session: string) => invoke<void>("watch_vault", { vault, session }),
  refresh: (session: string) => invoke<void>("refresh_vault", { session }),
  unwatch: (session: string) => invoke<void>("unwatch_vault", { session }),
  ensureDefaultVault: () => invoke<string>("ensure_default_vault"),
  listVault: (vault: string) => invoke<TreeNode[]>("list_vault", { vault }),
  readNote: (vault: string, path: string) => invoke<NoteFile>("read_note", { vault, path }),
  writeNote: (
    vault: string,
    path: string,
    frontmatter: Frontmatter,
    body: string,
    expectedVersion: string,
  ) => invoke<NoteFile>("write_note", { vault, path, frontmatter, body, expectedVersion }),
  saveDraftCopy: (vault: string, path: string, frontmatter: Frontmatter, body: string) =>
    invoke<{ path: string; note: NoteFile }>("save_draft_copy", { vault, path, frontmatter, body }),
  createNote: (vault: string, dir: string, title: string) =>
    invoke<string>("create_note", { vault, dir, title }),
  createFolder: (vault: string, dir: string, name: string) =>
    invoke<string>("create_folder", { vault, dir, name }),
  renameEntry: (vault: string, path: string, newName: string) =>
    invoke<string>("rename_entry", { vault, path, newName }),
  deleteEntry: (vault: string, path: string) => invoke<void>("delete_entry", { vault, path }),
  moveEntry: (vault: string, from: string, toDir: string) =>
    invoke<string>("move_entry", { vault, from, toDir }),
  searchVault: (vault: string, query: string) => invoke<SearchHit[]>("search_vault", { vault, query }),
};

export const secretsApi = {
  hasLegacyCredentials: () => invoke<boolean>("has_legacy_credentials"),
  migrateLegacyCredentials: () => invoke<void>("migrate_legacy_credentials"),
  status: (kind: "ai" | "sync") =>
    invoke<{ state: "bound" | "unbound" | "missing" | "mismatch"; cleanup: boolean }>(
      "credential_status",
      { kind },
    ),
  hasApiKey: async () => (await secretsApi.status("ai")).state === "bound",
  manage: (kind: "ai" | "sync", cleanup = false) => invoke<void>("manage_credential", { kind, cleanup }),
};

export type SyncPreview = {
  kind: "initialize" | "create" | "delete";
  target: string;
  paths: string[];
  token: string;
};
export type SyncSummary = {
  preview: SyncPreview | null;
  paused: boolean;
  skipped: string[];
  uploaded: number;
  downloaded: string[];
  conflicts: string[];
  deletedLocal: string[];
  deletedRemote: number;
  /** Local deletions skipped because the remote listing came back empty. */
  skippedDeletes: number;
};

export const syncApi = {
  syncNow: (vault: string, manual: boolean, approval: string | null) =>
    invoke<SyncSummary>("sync_now", { vault, manual, approval }),
  testConnection: (url: string, username: string, password: string | null) =>
    invoke<void>("webdav_test_connection", { url, username, password }),
};
