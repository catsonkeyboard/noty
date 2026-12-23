import type { Language } from "./i18n";
import { listen } from "@tauri-apps/api/event";
import { Channel, invoke } from "@tauri-apps/api/core";
import type { Frontmatter, NoteFile, SearchHit, TreeNode } from "@/types/vault";

export type Theme = "dark" | "light" | "system";
export type EditorWidth = "normal" | "wide";

/** Mirrors AppConfig in src-tauri/src/config.rs (~/.noty/config.json). */
export type AppConfig = {
  vaultPath: string | null;
  theme: Theme | null;
  language: Language | null;
  editorWidth: EditorWidth | null;
  llm: {
    baseUrl: string | null;
    model: string | null;
  };
  webdav: {
    url: string | null;
    username: string | null;
    remoteDir: string | null;
    syncOnStart: boolean | null;
    autoSyncIntervalMins: number | null;
  };
};

export type LlmEvent =
  { type: "delta"; data: string } | { type: "done" } | { type: "error"; data: string };

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type VaultUpdate = {
  session: string;
  paths: string[];
  touched: string[];
  removed: string[];
  renames: [string, string][];
  structure: boolean;
  rescan: boolean;
  degraded: boolean;
};

export type ConfigPatch = Partial<{
  vaultPath: string;
  language: Language;
  theme: Theme;
  editorWidth: EditorWidth;
}>;
export type ServiceRequest = (
  { kind: "ai"; llm: AppConfig["llm"] } | { kind: "sync"; webdav: AppConfig["webdav"] }
) & { secret: string | null; bind: boolean };
export const configApi = {
  load: () => invoke<AppConfig>("load_config"),
  save: (patch: ConfigPatch) => invoke<void>("save_config", { patch }),
  saveService: (service: ServiceRequest) => invoke<AppConfig>("save_service", { service }),
};
export const llmApi = {
  models: (baseUrl: string, key: string | null) => invoke<string[]>("list_models", { baseUrl, key }),
  cancel: (requestId: number) => invoke<void>("llm_cancel", { requestId }),
  stream: (
    requestId: number,
    model: string,
    messages: ChatMessage[],
    onmessage: (event: LlmEvent) => void,
  ) => {
    const onEvent = new Channel<LlmEvent>();
    onEvent.onmessage = onmessage;
    return invoke<void>("llm_stream", { requestId, request: { model, messages }, onEvent });
  },
};
export const vaultApi = {
  onChanges: (receive: (value: VaultUpdate) => void) =>
    listen<VaultUpdate>("vault://changes", (e) => receive(e.payload)),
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
  bindingTarget: (url: string, username: string) => invoke<string>("binding_target", { url, username }),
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

export type SyncProgress = { current: number; total: number; path: string };
export const syncApi = {
  onProgress: (receive: (value: SyncProgress) => void) =>
    listen<SyncProgress>("sync://progress", (e) => receive(e.payload)),
  syncNow: (vault: string, manual: boolean, approval: string | null) =>
    invoke<SyncSummary>("sync_now", { vault, manual, approval }),
  testConnection: (url: string, username: string, password: string | null) =>
    invoke<void>("webdav_test_connection", { url, username, password }),
};
