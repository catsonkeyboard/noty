import { errorCode } from "@/lib/ipcErrors";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { secretsApi } from "@/lib/tauri";
import { useSettingsStore } from "@/store/SettingsStore";

type Kind = "ai" | "sync";
type Status = "checking" | "bound" | "unbound" | "missing" | "mismatch" | "unavailable";

export function useCredential(kind: Kind, enabled: boolean) {
  const [status, setStatus] = useState<Status>("checking");
  const [attempt, setAttempt] = useState(0);
  const [input, setInput] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [cleanup, setCleanup] = useState(false);
  const retry = () => setAttempt((n) => n + 1);
  useEffect(() => {
    setInput("");
    setEditing(false);
    setFailed(false);
    setStatus("checking");
    setCleanup(false);
    if (!enabled) return;
    let active = true;
    window.addEventListener("credentials-changed", retry);
    secretsApi.status(kind).then(
      (info) => {
        if (active) {
          setStatus(info.state);
          setCleanup(info.cleanup);
        }
      },
      () => {
        if (active) setStatus("unavailable");
      },
    );
    return () => {
      active = false;
      window.removeEventListener("credentials-changed", retry);
    };
  }, [enabled, kind, attempt]);

  const remove = async (cleanupOnly: boolean) => {
    setBusy(true);
    try {
      await secretsApi.manage(kind, cleanupOnly);
      retry();
    } catch (err) {
      if (errorCode(err) === "cleanup_pending") retry();
      else setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return {
    kind,
    status,
    busy,
    failed,
    input,
    value: kind === "ai" ? input.trim() : input,
    setInput,
    editing,
    setEditing,
    remove,
    retry,
    cleanup,
  };
}

export default function CredentialField({ field }: { field: ReturnType<typeof useCredential> }) {
  const t = useSettingsStore((s) => s.t);
  const ai = field.kind === "ai";
  const label = ai ? t.apiKey : t.password;
  const exists = field.status !== "missing";
  const unavailable = field.status === "unavailable";
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {field.cleanup && (
        <div role="alert">
          {t.cleanupPending}{" "}
          <Button size="sm" disabled={field.busy} onClick={() => field.remove(true)}>
            {t.retry}
          </Button>
        </div>
      )}
      {field.status === "checking" ? (
        t.credentialChecking
      ) : unavailable ? (
        <div role="alert">
          {t.credentialError}{" "}
          <Button size="sm" onClick={field.retry}>
            {t.retry}
          </Button>
        </div>
      ) : exists && !field.editing ? (
        <div className="flex items-center gap-2 rounded-md bg-muted/40 px-3 py-2">
          <span className="flex-1 text-xs">
            {field.status === "bound"
              ? ai
                ? t.keySetNotice
                : t.davKeySetNotice
              : field.status === "unbound"
                ? t.bindPrevious
                : t.needCredential}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => field.setEditing(true)}
            disabled={field.busy}
          >
            {t.change}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => field.remove(false)} disabled={field.busy}>
            {t.remove}
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <input
            className="min-w-0 flex-1 rounded-md border border-input bg-transparent px-3 py-1.5 text-sm"
            type="password"
            autoComplete="off"
            aria-label={label}
            value={field.input}
            disabled={field.busy}
            onChange={(e) => field.setInput(e.target.value)}
          />
          {exists && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                field.setEditing(false);
                field.setInput("");
              }}
            >
              {t.cancel}
            </Button>
          )}
        </div>
      )}
      {field.failed && (
        <span role="alert" className="text-xs text-destructive">
          {t.credentialError}
        </span>
      )}
    </div>
  );
}
