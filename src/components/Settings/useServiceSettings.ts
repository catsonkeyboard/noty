import { useEffect, useRef, useState } from "react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { useSettingsStore } from "@/store/SettingsStore";
import { useUiStore } from "@/store/UiStore";
import { secretsApi, type ServiceRequest } from "@/lib/tauri";
import { errorCode, errorMessage } from "@/lib/ipcErrors";
import type { useCredential } from "./CredentialField";

export type Field = ReturnType<typeof useCredential>;
export const inputCls =
  "w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring";
type Draft =
  | Pick<Extract<ServiceRequest, { kind: "ai" }>, "kind" | "llm">
  | Pick<Extract<ServiceRequest, { kind: "sync" }>, "kind" | "webdav">;

export function useServiceSave() {
  const t = useSettingsStore((s) => s.t);
  const saveService = useSettingsStore((s) => s.saveService);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const clear = () => {
    setSaved(false);
    setError("");
  };
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const save = async (draft: Draft, field: Field) => {
    if (saving || field.busy || draft.kind !== field.kind) return;
    clear();
    setSaving(true);
    try {
      const bind = field.status === "unbound" && !field.editing;
      if (field.editing && !field.value) {
        setError(t.needCredential);
        return;
      }
      if (bind) {
        const target =
          draft.kind === "ai"
            ? await secretsApi.bindingTarget(draft.llm.baseUrl ?? "", "")
            : await secretsApi.bindingTarget(draft.webdav.url ?? "", draft.webdav.username ?? "");
        if (
          !open.current ||
          !(await confirm(`${t.bindPrevious}\n${target}`, { kind: "warning" })) ||
          !open.current ||
          !useUiStore.getState().settingsOpen
        )
          return;
      }
      await saveService({ ...draft, bind, secret: field.value || null });
      field.retry();
      setSaved(true);
    } catch (e) {
      if (errorCode(e) === "cleanup_pending") field.retry();
      setError(errorMessage(e, t));
    } finally {
      setSaving(false);
    }
  };
  return { save, saving, saved, error, clear };
}

// Probe results are valid for one edit of the destination and credential only.
export function useProbe<T>(field: Field, url: string, username = "") {
  const t = useSettingsStore((s) => s.t);
  const sequence = useRef(0);
  const [result, setResult] = useState<
    { kind: "idle" | "testing" } | { kind: "ok"; value: T } | { kind: "fail"; msg: string }
  >({ kind: "idle" });
  useEffect(() => {
    setResult({ kind: "idle" });
    return () => {
      ++sequence.current;
    };
  }, [url, username, field.input, field.editing, field.status]);
  const run = async (request: () => Promise<T>) => {
    const seq = ++sequence.current;
    setResult({ kind: "testing" });
    try {
      const value = await request();
      if (sequence.current === seq) setResult({ kind: "ok", value });
    } catch (e) {
      if (sequence.current === seq) setResult({ kind: "fail", msg: errorMessage(e, t) });
    }
  };
  return { result, run };
}
