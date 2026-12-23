import { observeVault } from "@/store/vaultChanges";
import { useHotkeys } from "@/hooks/useHotkeys";
import CommandPalette from "@/components/CommandPalette";
import { useEffect, useRef } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import "./App.css";
import AppBar from "./components/AppBar";
import FileTree from "./components/FileTree";
import EditorArea from "./components/Editor";
import VaultPicker from "./components/VaultPicker";
import SearchBar from "./components/SearchBar";
import AiPanel from "./components/AiPanel";
import CredentialMigrationNotice from "./components/Settings/CredentialMigrationNotice";
import SettingsDialog from "./components/Settings/SettingsDialog";
import SyncReview from "./components/SyncReview";
import StatusBar from "./components/StatusBar";
import { ThemeProvider } from "@/components/theme-provider";
import { useSettingsStore } from "@/store/SettingsStore";
import { useVaultStore } from "@/store/VaultStore";
import { useEditorStore } from "@/store/EditorStore";
import { useSyncStore } from "@/store/SyncStore";

function App() {
  const configError = useSettingsStore((s) => (s.configError ? s.t.configError : null));
  const hydrated = useSettingsStore((s) => s.hydrated);
  const vaultPath = useSettingsStore((s) => s.vaultPath);
  const hydrate = useSettingsStore((s) => s.hydrate);
  const loadTree = useVaultStore((s) => s.loadTree);
  useHotkeys();

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!vaultPath) return;
    void loadTree();
    return observeVault(vaultPath);
  }, [vaultPath, loadTree]);

  // don't lose the last debounce window of typing when the app is closed
  useEffect(() => {
    const appWindow = getCurrentWebviewWindow();
    const unlisten = appWindow.onCloseRequested(async (event) => {
      const { dirty, flush } = useEditorStore.getState();
      if (!dirty) return;
      event.preventDefault();
      if (await flush()) await appWindow.destroy();
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const webdavUrl = useSettingsStore((s) => s.webdavUrl);
  const webdavSyncOnStart = useSettingsStore((s) => s.webdavSyncOnStart);
  const webdavAutoSyncIntervalMins = useSettingsStore((s) => s.webdavAutoSyncIntervalMins);
  const didStartSync = useRef(false);

  // sync once on startup
  useEffect(() => {
    if (!hydrated || didStartSync.current) return;
    didStartSync.current = true;
    if (!vaultPath || !webdavUrl || !webdavSyncOnStart) return;
    useSyncStore.getState().syncNow(false);
  }, [hydrated, vaultPath, webdavUrl, webdavSyncOnStart]);

  // periodic auto-sync; skipped while the editor has unsaved changes
  useEffect(() => {
    if (!hydrated || !vaultPath || !webdavUrl || !webdavAutoSyncIntervalMins) return;
    const id = window.setInterval(() => {
      if (!useEditorStore.getState().dirty) useSyncStore.getState().syncNow(false);
    }, webdavAutoSyncIntervalMins * 60_000);
    return () => window.clearInterval(id);
  }, [hydrated, vaultPath, webdavUrl, webdavAutoSyncIntervalMins]);

  return (
    <ThemeProvider>
      {configError && (
        <div role="alert" className="fixed bottom-8 z-[60] bg-popover p-3 text-destructive">
          {configError}
        </div>
      )}
      <main className="relative w-full h-screen flex flex-col bg-background text-foreground select-none overflow-hidden">
        <AppBar />
        {hydrated && (
          <>
            <CredentialMigrationNotice />
            <div className="relative w-full flex-1 min-h-0 flex">
              {vaultPath ? (
                <>
                  <FileTree />
                  <EditorArea />
                  <SearchBar />
                  <AiPanel />
                </>
              ) : (
                <VaultPicker />
              )}
              <CommandPalette />
              <SettingsDialog />
            </div>
            <StatusBar />
            <SyncReview />
          </>
        )}
      </main>
    </ThemeProvider>
  );
}

export default App;
