import { errorCode } from "@/lib/ipcErrors";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { secretsApi } from "@/lib/tauri";
import { useSettingsStore } from "@/store/SettingsStore";

type State = "hidden" | "pending" | "busy" | "conflict" | "fileError" | "storeError" | "done";

export default function CredentialMigrationNotice() {
  const t = useSettingsStore((s) => s.t);
  const [state, setState] = useState<State>("hidden");

  useEffect(() => {
    let active = true;
    secretsApi.hasLegacyCredentials().then(
      (found) => {
        if (active && found) setState("pending");
      },
      () => {
        if (active) setState("fileError");
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const migrate = async () => {
    setState("busy");
    try {
      await secretsApi.migrateLegacyCredentials();
      setState("done");
    } catch (err) {
      if (errorCode(err) === "legacy_conflict") setState("conflict");
      else if (errorCode(err) === "legacy_file_error") setState("fileError");
      else setState("storeError");
    } finally {
      window.dispatchEvent(new Event("credentials-changed"));
    }
  };

  if (state === "hidden") return null;
  const messages = {
    pending: t.legacyNotice,
    busy: t.saving,
    done: t.legacyDone,
    conflict: t.legacyConflict,
    fileError: t.legacyFileError,
    storeError: t.legacyStoreError,
  };
  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-between gap-3 border-b bg-muted px-4 py-2 text-xs"
    >
      <span>{messages[state]}</span>
      {state === "done" ? (
        <Button variant="ghost" size="sm" onClick={() => setState("hidden")}>
          {t.close}
        </Button>
      ) : (
        <Button size="sm" disabled={state === "busy"} onClick={migrate}>
          {t.migrateCredentials}
        </Button>
      )}
    </div>
  );
}
