import { Modal } from "@/components/ui/Modal";
import { useState } from "react";
import { XIcon } from "lucide-react";
import { useUiStore } from "@/store/UiStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useCredential } from "./CredentialField";
import { useServiceSave } from "./useServiceSettings";
import AiSettings from "./AiSettings";
import GeneralSettings from "./GeneralSettings";
import SyncSettings from "./SyncSettings";

type Tab = "general" | "ai" | "sync";

const SettingsDialog = () => {
  const open = useUiStore((s) => s.settingsOpen);
  return open ? <SettingsContent /> : null;
};

// Unmount on close so unsaved secret inputs do not live in a hidden dialog.
const SettingsContent = () => {
  const setOpen = useUiStore((s) => s.setSettingsOpen);
  const initial = useSettingsStore();
  const { t } = initial;
  const [llmBaseUrl, setLlmBaseUrl] = useState(initial.llmBaseUrl);
  const [llmModel, setLlmModel] = useState(initial.llmModel);
  const [dav, updateDav] = useState(() => ({
    webdavUrl: initial.webdavUrl,
    webdavUsername: initial.webdavUsername,
    webdavRemoteDir: initial.webdavRemoteDir,
    webdavSyncOnStart: initial.webdavSyncOnStart,
    webdavAutoSyncIntervalMins: initial.webdavAutoSyncIntervalMins,
  }));
  const [tab, setTab] = useState<Tab>("general");
  const apiKey = useCredential("ai", tab === "ai");
  const davPassword = useCredential("sync", tab === "sync");
  const field = tab === "ai" ? apiKey : davPassword;
  const { save, saving, saved, error, clear } = useServiceSave();
  const handleSave = () =>
    save(
      tab === "ai"
        ? { kind: "ai", llm: { baseUrl: llmBaseUrl, model: llmModel } }
        : {
            kind: "sync",
            webdav: {
              url: dav.webdavUrl.trim() || null,
              username: dav.webdavUsername.trim(),
              remoteDir: dav.webdavRemoteDir,
              syncOnStart: dav.webdavSyncOnStart,
              autoSyncIntervalMins: dav.webdavAutoSyncIntervalMins,
            },
          },
      field,
    );

  return (
    <Modal label={t.settingsTitle} onDismiss={() => setOpen(false)}>
      <div
        className="flex max-h-full w-[560px] max-w-full flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
          <span className="text-sm font-semibold">{t.settingsTitle}</span>
          <button
            aria-label={t.closeEsc}
            className="grid h-6 w-6 place-items-center rounded hover:bg-accent hover:text-accent-foreground"
            onClick={() => setOpen(false)}
          >
            <XIcon size={14} />
          </button>
        </div>

        <div className="flex shrink-0 gap-1 border-b border-border px-3 pt-2">
          {(["general", "ai", "sync"] as Tab[]).map((tabKey) => (
            <button
              key={tabKey}
              aria-pressed={tab === tabKey}
              className={cn(
                "rounded-t-md px-3 py-1.5 text-sm capitalize",
                tab === tabKey
                  ? "border border-b-0 border-border bg-popover font-medium"
                  : "text-muted-foreground hover:text-foreground",
              )}
              disabled={saving || field.busy}
              onClick={() => {
                setTab(tabKey);
                clear();
              }}
            >
              {tabKey === "general" ? t.tabGeneral : tabKey === "ai" ? t.tabAi : t.tabSync}
            </button>
          ))}
        </div>

        <div className="min-h-0 overflow-y-auto">
          <fieldset
            disabled={saving || field.busy}
            className="flex min-w-0 flex-col gap-5 p-5"
            onChange={clear}
          >
            {tab === "general" && <GeneralSettings />}
            {tab === "ai" && (
              <AiSettings {...{ llmBaseUrl, llmModel, setLlmBaseUrl, setLlmModel, apiKey }} />
            )}
            {tab === "sync" && (
              <SyncSettings
                dav={dav}
                setWebdav={(patch) => updateDav((prev) => ({ ...prev, ...patch }))}
                davPassword={davPassword}
              />
            )}
          </fieldset>
        </div>
        {tab !== "general" && (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t px-5 py-3">
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
            {saved && <span className="text-xs">{t.saveSuccess}</span>}
            <Button
              size="sm"
              onClick={handleSave}
              disabled={
                saving ||
                field.busy ||
                (field.editing && !field.value) ||
                field.status === "checking" ||
                field.status === "unavailable"
              }
            >
              {saving ? t.saving : t.saveSettings}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default SettingsDialog;
