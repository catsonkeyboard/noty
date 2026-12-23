import { useEffect, useRef } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useSettingsStore } from "@/store/SettingsStore";
import { useVaultStore } from "@/store/VaultStore";
import { useEditorStore } from "@/store/EditorStore";
import { observeVault } from "@/store/vaultChanges";

export function useAppLifecycle() {
  const vaultPath = useSettingsStore((s) => s.vaultPath);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void useSettingsStore.getState().hydrate();
  }, []);
  const loadTree = useVaultStore((s) => s.loadTree);
  useEffect(() => {
    if (!vaultPath) return;
    void loadTree();
    return observeVault(vaultPath);
  }, [vaultPath, loadTree]);
  useEffect(() => {
    const win = getCurrentWebviewWindow();
    let active = true;
    let closing = false;
    const registration = win.onCloseRequested(async (event) => {
      // Each Tauri listener independently destroys the window unless it
      // prevents the default, even while its async detach is pending.
      if (!active) {
        event.preventDefault();
        return;
      }
      const { dirty, flush } = useEditorStore.getState();
      if (!dirty && !closing) return;
      event.preventDefault();
      if (closing) return;
      closing = true;
      try {
        if ((await flush()) && active && !useEditorStore.getState().dirty) await win.destroy();
      } finally {
        closing = false;
      }
    });
    return () => {
      active = false;
      void registration.then((off) => off());
    };
  }, []);
}
