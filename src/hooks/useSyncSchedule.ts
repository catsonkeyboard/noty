import { useEffect, useRef } from "react";
import { syncApi } from "@/lib/tauri";
import { useEditorStore } from "@/store/EditorStore";
import { useSyncStore } from "@/store/SyncStore";
import { useSettingsStore } from "@/store/SettingsStore";

export function useSyncSchedule() {
  const hydrated = useSettingsStore((s) => s.hydrated);
  const vaultPath = useSettingsStore((s) => s.vaultPath);
  useEffect(() => {
    let active = true;
    const registration = syncApi.onProgress(({ current, total }) => {
      if (active && useSyncStore.getState().status === "syncing")
        useSyncStore.setState({ progress: { current, total } });
    });
    return () => {
      active = false;
      void registration.then((off) => off());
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
}
