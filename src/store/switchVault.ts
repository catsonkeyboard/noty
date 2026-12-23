import { open } from "@tauri-apps/plugin-dialog";
import { useEditorStore } from "./EditorStore";
import { useSettingsStore } from "./SettingsStore";
import { useVaultStore } from "./VaultStore";
import { useSyncStore } from "./SyncStore";

/** Both the status bar and settings must leave the current vault the same way. */
export async function switchVault() {
  const selected = await open({ directory: true, multiple: false });
  const { vaultPath, setVaultPath } = useSettingsStore.getState();
  if (typeof selected !== "string" || selected === vaultPath) return;
  if (useSyncStore.getState().status === "syncing") return;
  if (!(await useEditorStore.getState().closeAll())) return;

  await setVaultPath(selected);
  if (useSettingsStore.getState().vaultPath !== selected) return;
  useEditorStore.setState({ recentPaths: [] });
  useVaultStore.setState(useVaultStore.getInitialState());
  useSyncStore.setState(useSyncStore.getInitialState());
}
