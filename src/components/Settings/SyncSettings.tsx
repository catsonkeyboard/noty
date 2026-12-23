import { useSettingsStore } from "@/store/SettingsStore";
import { Button } from "@/components/ui/button";
import CredentialField from "./CredentialField";
import { inputCls, useProbe, type Field } from "./useServiceSettings";
import { cn } from "@/lib/utils";
import { CheckIcon } from "lucide-react";
import { syncApi } from "@/lib/tauri";
import type { WebdavSettings } from "@/store/SettingsStore";
type Props = {
  dav: WebdavSettings;
  setWebdav: (patch: Partial<WebdavSettings>) => void;
  davPassword: Field;
};
export default function SyncSettings({ dav, setWebdav, davPassword }: Props) {
  const t = useSettingsStore((s) => s.t);
  const { webdavUrl, webdavUsername, webdavRemoteDir, webdavSyncOnStart, webdavAutoSyncIntervalMins } =
    dav;
  const { result: testState, run } = useProbe<void>(davPassword, webdavUrl, webdavUsername);
  const testConnection = () =>
    run(() =>
      syncApi.testConnection(webdavUrl.trim(), webdavUsername.trim(), davPassword.value || null),
    );
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="settings-serverUrl" className="text-sm font-medium">{t.serverUrl}</label>
        <input
          id="settings-serverUrl"
          className={inputCls}
          value={webdavUrl}
          onChange={(e) => setWebdav({ webdavUrl: e.target.value })}
          placeholder="https://dav.jianguoyun.com/dav/"
          spellCheck={false}
        />
      </div>
      <div className="flex gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor="settings-username" className="text-sm font-medium">{t.username}</label>
          <input
            id="settings-username"
            className={inputCls}
            value={webdavUsername}
            onChange={(e) => setWebdav({ webdavUsername: e.target.value })}
            placeholder="me@example.com"
            spellCheck={false}
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor="settings-remoteFolder" className="text-sm font-medium">{t.remoteFolder}</label>
          <input
            id="settings-remoteFolder"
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
      <div className="flex flex-wrap items-center gap-4">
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
  );
}
