import { errorMessage } from "@/lib/ipcErrors";
import { pathName } from "@/lib/vaultPaths";
import dayjs from "dayjs";
import { switchVault } from "@/store/switchVault";
import { CloudIcon, CloudOffIcon, FolderIcon, RefreshCwIcon } from "lucide-react";
import { useSettingsStore } from "@/store/SettingsStore";
import { useEditorStore } from "@/store/EditorStore";
import { useSyncStore } from "@/store/SyncStore";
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
      ? `${t.syncFailedLabel}: ${errorMessage(lastError, t, "syncFailedLabel")}`
      : status === "syncing" && progress
        ? `${t.statusSyncing} ${progress.current}/${progress.total}`
        : paused
          ? t.manualRequired
          : lastSkippedDeletes > 0 || skipped.length
            ? `${t.syncSkipped} (${lastSkippedDeletes + skipped.length})\n${skipped.join("\n")}`
            : lastConflicts.length > 0
              ? `${t.syncCopies} (${lastConflicts.length})\n${lastConflicts.join("\n")}`
              : lastSyncAt
                ? `${t.lastSync} ${dayjs(lastSyncAt).format("HH:mm")}\n${t.clickSync}`
                : t.clickSync;

  return (
    <button
      className="flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-accent hover:text-accent-foreground"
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
  const words = useEditorStore((s) => s.words);
  const frontmatter = useEditorStore((s) => s.frontmatter);
  const toast = useUiStore((s) => s.toast);

  if (!vaultPath) return null;
  const vaultName = pathName(vaultPath) || t.breadcrumbRoot;

  return (
    <footer className="relative flex h-6 w-full shrink-0 items-center justify-between border-t border-border bg-background px-3 text-xs text-muted-foreground select-none">
      {toast && (
        <span role="status" className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 max-w-[90%] -translate-x-1/2 rounded-md border bg-popover px-3 py-2 text-center break-words text-destructive shadow-warm">
          {toast}
        </span>
      )}
      <div className="flex min-w-0 items-center gap-1">
        <button
          className="flex min-w-0 items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-accent hover:text-accent-foreground"
          title={`${vaultName}\n${t.switchVault}`}
          onClick={switchVault}
        >
          <FolderIcon size={12} className="shrink-0" />
          <span className="truncate">{vaultName}</span>
        </button>
        <SyncIndicator />
      </div>
      {activePath && (
        <div className="ml-2 flex shrink-0 items-center gap-4">
          <span>{t.wordsCount.replace("{count}", String(words))}</span>
          {frontmatter?.updated && (
            <span title={`${t.propCreated} ${dayjs(frontmatter.created).format("YYYY-MM-DD HH:mm")}`}>
              {dayjs(frontmatter.updated).format("YYYY-MM-DD HH:mm")}
            </span>
          )}
        </div>
      )}
    </footer>
  );
};

export default StatusBar;
