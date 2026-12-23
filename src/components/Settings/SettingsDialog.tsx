import { confirm } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { switchVault } from "@/store/switchVault";
import { CheckIcon, FolderOpenIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { useUiStore } from "@/store/UiStore";
import { useSettingsStore, type Theme } from "@/store/SettingsStore";
import CredentialField, { useCredential } from "./CredentialField";
import { syncApi } from "@/lib/tauri";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Language } from "@/lib/i18n";

type Tab = "general" | "ai" | "sync";

const SettingsDialog = () => {
  const open = useUiStore((s) => s.settingsOpen);
  return open ? <SettingsContent /> : null;
};

// Unmount on close so unsaved secret inputs do not live in a hidden dialog.
const SettingsContent = () => {
  const setOpen = useUiStore((s) => s.setSettingsOpen);
  const initial = useSettingsStore();
  const { vaultPath, theme, language, t, setTheme, setLanguage, saveService } = initial;
  const [llmBaseUrl, setLlmBaseUrl] = useState(initial.llmBaseUrl);
  const [llmModel, setLlmModel] = useState(initial.llmModel);
  const [dav, updateDav] = useState(() => ({
    webdavUrl: initial.webdavUrl,
    webdavUsername: initial.webdavUsername,
    webdavRemoteDir: initial.webdavRemoteDir,
    webdavSyncOnStart: initial.webdavSyncOnStart,
    webdavAutoSyncIntervalMins: initial.webdavAutoSyncIntervalMins,
  }));
  const { webdavUrl, webdavUsername, webdavRemoteDir, webdavSyncOnStart, webdavAutoSyncIntervalMins } =
    dav;
  const setWebdav = (patch: Partial<typeof dav>) => {
    updateDav((prev) => ({ ...prev, ...patch }));
    setTestState({ kind: "idle" });
  };
  const [tab, setTab] = useState<Tab>("general");
  const apiKey = useCredential("ai", tab === "ai");
  const davPassword = useCredential("sync", tab === "sync");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testState, setTestState] = useState<
    { kind: "idle" } | { kind: "testing" } | { kind: "ok" } | { kind: "fail"; msg: string }
  >({ kind: "idle" });

  const field = tab === "ai" ? apiKey : davPassword;
  const message = (error: unknown) => {
    switch (error) {
      case "invalid_endpoint":
        return t.badEndpoint;
      case "sync_busy":
        return t.syncBusy;
      case "credential_mismatch":
      case "credential_required":
        return t.needCredential;
      case "cleanup_pending":
        return t.cleanupPending;
      case "config_invalid":
      case "config_save_failed":
        return t.configError;
      default:
        return t.serviceFailed;
    }
  };
  const handleSave = async () => {
    setSaved(false);
    setSaving(true);
    setError("");
    try {
      const bind = field.status === "unbound" && !field.editing;
      if (field.editing && !field.value) throw "credential_required";
      if (bind) {
        const target = await invoke<string>("binding_target", {
          url: tab === "ai" ? llmBaseUrl : webdavUrl,
          username: tab === "sync" ? webdavUsername : "",
        });
        if (
          !(await confirm(`${t.bindPrevious}\n${target}`, { kind: "warning" })) ||
          !useUiStore.getState().settingsOpen
        )
          return;
      }
      const auth = { bind, secret: field.value || null };
      await saveService(
        tab === "ai"
          ? { kind: "ai", llm: { baseUrl: llmBaseUrl, model: llmModel }, ...auth }
          : {
              kind: "sync",
              webdav: {
                url: webdavUrl.trim() || null,
                username: webdavUsername.trim(),
                remoteDir: webdavRemoteDir,
                syncOnStart: webdavSyncOnStart,
                autoSyncIntervalMins: webdavAutoSyncIntervalMins,
              },
              ...auth,
            },
      );
      field.retry();
      setSaved(true);
    } catch (e) {
      if (e === "cleanup_pending") field.retry();
      setError(message(e));
    } finally {
      setSaving(false);
    }
  };

  const refreshModels = async () => {
    setLoadingModels(true);
    try {
      const list = await invoke<string[]>("list_models", {
        baseUrl: llmBaseUrl,
        key: apiKey.value || null,
      });
      setModels(list);
    } catch (e) {
      setError(message(e));
      setModels([]);
    } finally {
      setLoadingModels(false);
    }
  };

  const testConnection = async () => {
    setTestState({ kind: "testing" });
    try {
      await syncApi.testConnection(webdavUrl.trim(), webdavUsername.trim(), davPassword.value || null);
      setTestState({ kind: "ok" });
    } catch (e) {
      setTestState({ kind: "fail", msg: message(e) });
    }
  };

  const inputCls =
    "w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring";

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-24"
      onClick={() => setOpen(false)}
    >
      <div
        className="flex min-h-[320px] w-[560px] max-w-[90vw] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <span className="text-sm font-semibold">{t.settingsTitle}</span>
          <button
            className="grid h-6 w-6 place-items-center rounded hover:bg-accent"
            onClick={() => setOpen(false)}
          >
            <XIcon size={14} />
          </button>
        </div>

        <div className="flex gap-1 border-b border-border px-3 pt-2">
          {(["general", "ai", "sync"] as Tab[]).map((tabKey) => (
            <button
              key={tabKey}
              className={cn(
                "rounded-t-md px-3 py-1.5 text-sm capitalize",
                tab === tabKey
                  ? "border border-b-0 border-border bg-popover font-medium"
                  : "text-muted-foreground hover:text-foreground",
              )}
              disabled={saving || field.busy}
              onClick={() => {
                setTab(tabKey);
                setSaved(false);
                setError("");
              }}
            >
              {tabKey === "general" ? t.tabGeneral : tabKey === "ai" ? t.tabAi : t.tabSync}
            </button>
          ))}
        </div>

        <fieldset
          disabled={saving || field.busy}
          className="flex flex-col gap-5 p-5 max-h-[65vh] overflow-auto"
          onChange={() => {
            setSaved(false);
            setError("");
          }}
        >
          {tab === "general" && (
            <>
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">{t.vaultFolder}</label>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate rounded-md bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
                    {vaultPath}
                  </span>
                  <Button variant="outline" size="sm" className="shrink-0" onClick={switchVault}>
                    <FolderOpenIcon size={14} className="mr-1.5" />
                    {t.changeFolder}
                  </Button>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">{t.themeLabel}</label>
                <div className="flex gap-2">
                  {(["light", "dark", "system"] as Theme[]).map((th) => (
                    <Button
                      key={th}
                      variant={theme === th ? "default" : "outline"}
                      size="sm"
                      className="capitalize shrink-0"
                      onClick={() => setTheme(th)}
                    >
                      {th === "light" ? t.themeLight : th === "dark" ? t.themeDark : t.themeSystem}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">{t.languageLabel}</label>
                <div className="flex gap-2">
                  {(["en", "zh-CN"] as Language[]).map((lang) => (
                    <Button
                      key={lang}
                      variant={language === lang ? "default" : "outline"}
                      size="sm"
                      className="shrink-0"
                      onClick={() => setLanguage(lang)}
                    >
                      {lang === "en" ? t.langEn : t.langZhCN}
                    </Button>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === "ai" && (
            <>
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">{t.baseUrl}</label>
                <input
                  className={inputCls}
                  value={llmBaseUrl}
                  onChange={(e) => setLlmBaseUrl(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  spellCheck={false}
                />
                <p className="text-xs text-muted-foreground">{t.baseUrlHint}</p>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">{t.model}</label>
                <div className="flex items-center gap-2">
                  <input
                    className={cn(inputCls, "flex-1")}
                    value={llmModel}
                    onChange={(e) => setLlmModel(e.target.value)}
                    placeholder="gpt-4o-mini"
                    list="noty-models"
                    spellCheck={false}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={refreshModels}
                    disabled={loadingModels}
                    title="Fetch model list from the endpoint"
                  >
                    <RefreshCwIcon size={14} className={loadingModels ? "animate-spin" : ""} />
                  </Button>
                </div>
                <datalist id="noty-models">
                  {models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
              <CredentialField field={apiKey} />
            </>
          )}

          {tab === "sync" && (
            <>
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">{t.serverUrl}</label>
                <input
                  className={inputCls}
                  value={webdavUrl}
                  onChange={(e) => setWebdav({ webdavUrl: e.target.value })}
                  placeholder="https://dav.jianguoyun.com/dav/"
                  spellCheck={false}
                />
              </div>
              <div className="flex gap-3">
                <div className="flex flex-1 flex-col gap-1.5">
                  <label className="text-sm font-medium">{t.username}</label>
                  <input
                    className={inputCls}
                    value={webdavUsername}
                    onChange={(e) => setWebdav({ webdavUsername: e.target.value })}
                    placeholder="me@example.com"
                    spellCheck={false}
                  />
                </div>
                <div className="flex flex-1 flex-col gap-1.5">
                  <label className="text-sm font-medium">{t.remoteFolder}</label>
                  <input
                    className={inputCls}
                    value={webdavRemoteDir}
                    onChange={(e) => setWebdav({ webdavRemoteDir: e.target.value })}
                    placeholder="noty"
                    spellCheck={false}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <CredentialField field={davPassword} />
                <p className="text-xs text-muted-foreground">{t.davJianguoyunHint}</p>
              </div>
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={webdavSyncOnStart}
                    onChange={(e) => setWebdav({ webdavSyncOnStart: e.target.checked })}
                  />
                  {t.syncOnStartup}
                </label>
                <label className="flex items-center gap-2 text-sm">
                  {t.autoSyncEvery}
                  <input
                    className={cn(inputCls, "w-16 text-center")}
                    type="number"
                    min={0}
                    value={webdavAutoSyncIntervalMins}
                    onChange={(e) =>
                      setWebdav({
                        webdavAutoSyncIntervalMins: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                  />
                  {t.autoSyncMinUnit}
                </label>
              </div>
              <div className="flex items-center justify-between gap-3 pt-2">
                <div className="flex items-center gap-3">
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={testConnection}
                    disabled={testState.kind === "testing" || !webdavUrl.trim()}
                  >
                    {testState.kind === "testing" ? t.testing : t.testConnection}
                  </Button>
                  {testState.kind === "ok" && (
                    <span className="flex items-center gap-1 text-sm text-green-600 dark:text-green-500">
                      <CheckIcon size={14} /> {t.connected}
                    </span>
                  )}
                  {testState.kind === "fail" && (
                    <span className="text-sm text-red-500" title={testState.msg}>
                      {testState.msg}
                    </span>
                  )}
                </div>
              </div>
            </>
          )}
          {tab !== "general" && (
            <div className="flex items-center justify-end gap-2 border-t pt-3">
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
                  saving || field.busy || field.status === "checking" || field.status === "unavailable"
                }
              >
                {saving ? t.saving : t.saveSettings}
              </Button>
            </div>
          )}
        </fieldset>
      </div>
    </div>
  );
};

export default SettingsDialog;
