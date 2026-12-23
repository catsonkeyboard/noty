import { useEffect, useRef } from "react";
import { useSyncStore } from "@/store/SyncStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { Button } from "@/components/ui/button";

export default function SyncReview() {
  const preview = useSyncStore((s) => s.preview);
  const review = useSyncStore((s) => s.review);
  const t = useSettingsStore((s) => s.t);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (preview) node?.showModal();
    return () => node?.close();
  }, [preview]);
  if (!preview) return null;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="sync-heading"
      onCancel={() => void review(false)}
      className="m-auto w-[32rem] max-w-[90vw] rounded-xl border bg-popover p-5 text-popover-foreground shadow-xl backdrop:bg-black/40"
    >
      <h2 id="sync-heading" className="font-semibold">
        {preview.kind === "create"
          ? t.createRemote
          : preview.kind === "initialize"
            ? t.initialSync
            : t.confirmDeletes}
      </h2>
      <div className="my-3 whitespace-pre-wrap break-all text-sm">{preview.target}</div>
      <p className="text-xs text-muted-foreground">
        {preview.kind === "create" ? t.createHint : t.syncLegend}
      </p>
      <ul className="my-3 max-h-[40vh] overflow-auto rounded bg-muted p-2 font-mono text-xs">
        {preview.paths.map((path) => (
          <li key={path} className="break-all">
            <bdi>{path}</bdi>
          </li>
        ))}
      </ul>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => void review(false)}>
          {t.cancel}
        </Button>
        <Button
          variant={preview.kind === "delete" ? "destructive" : "default"}
          onClick={() => void review(true)}
        >
          {t.continueSync}
        </Button>
      </div>
    </dialog>
  );
}
