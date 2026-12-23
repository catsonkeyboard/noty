import dayjs from "dayjs";
import { switchVault } from "@/store/switchVault";
import { CloudIcon, CloudOffIcon, FolderIcon, RefreshCwIcon } from "lucide-react";
import { useSettingsStore } from "@/store/SettingsStore";
import { useEditorStore } from "@/store/EditorStore";
import { useSyncStore } from "@/store/SyncStore";
import { countWords } from "@/lib/words";
import { useUiStore } from "@/store/UiStore";

const SyncIndicator = () => {
  const t = useSettingsStore((s) => s.t);
  const paused = useSyncStore((s) => s.paused);
  const skipped = useSyncStore((s) => s.skipped);
  const status = useSyncStore((s) => s.status);
  const progress = useSyncStore((s) => s.progress);
  const lastSyncAt = useSyncStore((s) => s.lastSyncAt);
  const lastError = useSyncStore((s) => s.lastError);
  const lastConflicts = useSyncStore((s) => s.lastConflicts);
  const lastSkippedDeletes = useSyncStore((s) => s.lastSkippedDeletes);
  const syncNow = useSyncStore((s) => s.syncNow);
  const configured = useSettingsStore((s) => Boolean(s.webdavUrl));

  if (!configured) return null;

  const title =
    status === "error"
      ? `${t.syncFailedLabel}: ${lastError === "missing_root" ? t.missingRoot : lastError === "incomplete_listing" ? t.incompleteListing : lastError?.startsWith("credential_") ? t.needCredential : lastError}`
      : status === "syncing" && progress
        ? `Syncing ${progress.current}/${progress.total}`
        : paused
          ? t.manualRequired
          : lastSkippedDeletes > 0 || skipped.length
            ? `${t.syncSkipped} (${lastSkippedDeletes + skipped.length})\n${skipped.join("\n")}`
            : lastConflicts.length > 0
              ? `Synced with ${lastConflicts.length} conflict cop${lastConflicts.length === 1 ? "y" : "ies"}:\n${lastConflicts.join("\n")}`
              : lastSyncAt
                ? `Last synced ${dayjs(lastSyncAt).format("HH:mm")}\nClick to sync`
                : "Click to sync";

  return (
    <button
      className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-accent hover:text-accent-foreground"
      title={title}
      onClick={() => void syncNow()}
      disabled={status === "syncing"}
    >
      {status === "syncing" ? (
        <RefreshCwIcon size={12} className="animate-spin" />
      ) : status === "error" ? (
        <CloudOffIcon size={12} className="text-red-500" />
      ) : (
        <CloudIcon
          size={12}
          className={
            paused || skipped.length || lastConflicts.length > 0 || lastSkippedDeletes > 0
              ? "text-amber-500"
              : ""
          }
        />
      )}
      {status === "syncing" && progress && (
        <span>
          {progress.current}/{progress.total}
        </span>
      )}
      {status === "error" && <span className="text-red-500">{t.syncFailedLabel}</span>}
      {status === "idle" && paused && <span>{t.manualRequired}</span>}
      {status === "success" && (lastSkippedDeletes > 0 || skipped.length > 0) && (
        <span>⚠ {lastSkippedDeletes + skipped.length}</span>
      )}
    </button>
  );
};

const StatusBar = () => {
  const vaultPath = useSettingsStore((s) => s.vaultPath);
  const t = useSettingsStore((s) => s.t);
  const activePath = useEditorStore((s) => s.activePath);
  const liveBody = useEditorStore((s) => s.liveBody);
  const frontmatter = useEditorStore((s) => s.frontmatter);
  const toast = useUiStore((s) => s.toast);

  if (!vaultPath) return null;
  const vaultName = vaultPath.split("/").pop() ?? vaultPath;

  return (
    <footer className="relative flex h-6 w-full shrink-0 items-center justify-between border-t border-border bg-background px-3 text-xs text-muted-foreground select-none">
      {toast && (
        <span className="absolute left-1/2 -translate-x-1/2 truncate text-destructive">{toast}</span>
      )}
      <div className="flex items-center gap-1">
        <button
          className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-accent hover:text-accent-foreground"
          title={`${vaultPath}\nClick to switch vault`}
          onClick={switchVault}
        >
          <FolderIcon size={12} />
          {vaultName}
        </button>
        <SyncIndicator />
      </div>
      {activePath && (
        <div className="flex items-center gap-4">
          <span>{t.wordsCount.replace("{count}", String(countWords(liveBody)))}</span>
          {frontmatter?.updated && (
            <span title={`Created ${dayjs(frontmatter.created).format("YYYY-MM-DD HH:mm")}`}>
              {dayjs(frontmatter.updated).format("YYYY-MM-DD HH:mm")}
            </span>
          )}
        </div>
      )}
    </footer>
  );
};

export default StatusBar;
