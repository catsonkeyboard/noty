import { useAppLifecycle } from "@/hooks/useAppLifecycle";
import { useSyncSchedule } from "@/hooks/useSyncSchedule";
import { useHotkeys } from "@/hooks/useHotkeys";
import CommandPalette from "@/components/CommandPalette";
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

function App() {
  const configError = useSettingsStore((s) => (s.configError ? s.t.configError : null));
  const hydrated = useSettingsStore((s) => s.hydrated);
  const vaultPath = useSettingsStore((s) => s.vaultPath);
  useHotkeys();
  useAppLifecycle();
  useSyncSchedule();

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
