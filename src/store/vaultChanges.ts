import { listen } from "@tauri-apps/api/event";
import { vaultApi } from "@/lib/tauri";
import { useEditorStore } from "./EditorStore";
import { useVaultStore } from "./VaultStore";
import { useSettingsStore } from "./SettingsStore";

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

const under = (path: string, parent: string) =>
  path === parent || path.startsWith(parent + "/") || path.startsWith(parent + "\\");
export async function applyUpdate(event: VaultUpdate, current: () => boolean) {
  if (!current()) return;
  const editor = useEditorStore.getState();
  for (const [from, to] of event.renames) editor.handleRename(from, to);
  const active = useEditorStore.getState().activePath;
  for (const path of event.removed) {
    if (!active || !under(active, path)) editor.handleDelete(path);
  }
  useVaultStore.setState((s) => ({
    indexRevision:
      s.indexRevision +
      Number(
        event.structure || event.paths.length > 0 || event.rescan || s.watchDegraded !== event.degraded,
      ),
    watchDegraded: event.degraded,
  }));
  const tree = event.structure ? useVaultStore.getState().loadTree() : undefined;
  if (
    active &&
    (event.rescan ||
      event.touched.some((p) => under(active, p)) ||
      event.paths.includes(active) ||
      event.removed.some((p) => under(active, p)))
  ) {
    await editor.checkExternal(current);
  }
  await tree;
}

// Subscribe before the first scan. Serialize lifecycle IPC, including React
// strict-mode cleanup, so a slow start cannot supersede the next session.
let transition = Promise.resolve();
export function observeVault(vault: string) {
  const session = crypto.randomUUID();
  let active = true;
  const current = () => active && useSettingsStore.getState().vaultPath === vault;
  let unlisten: (() => void) | undefined;
  const failed = () => {
    if (current()) useVaultStore.setState({ watchDegraded: true });
  };
  const refresh = () => {
    if (current()) void vaultApi.refresh(session).catch(failed);
  };
  transition = transition
    .then(async () => {
      if (!current()) return;
      unlisten = await listen<VaultUpdate>("vault://changes", ({ payload }) => {
        if (payload.session === session) void applyUpdate(payload, current).catch(failed);
      });
      if (current()) await vaultApi.watch(vault, session);
    })
    .catch(failed);
  window.addEventListener("focus", refresh);
  return () => {
    active = false;
    window.removeEventListener("focus", refresh);
    transition = transition
      .then(async () => {
        unlisten?.();
        await vaultApi.unwatch(session);
      })
      .catch(() => {});
  };
}
