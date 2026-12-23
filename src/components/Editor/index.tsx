import { lazy, Suspense, useEffect, useRef } from "react";
import { NotebookPenIcon, XIcon } from "lucide-react";
import { formatShortcut } from "@/lib/hotkeys";
import { useEditorStore } from "@/store/EditorStore";
import { useVaultStore } from "@/store/VaultStore";
import { useUiStore } from "@/store/UiStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { Button } from "@/components/ui/button";
import { buildCommands } from "@/lib/commands";
import RightPanel from "@/components/RightPanel";
import SourceEditor from "./SourceEditor";
import TabBar from "./TabBar";
import Breadcrumb from "./Breadcrumb";
import Toolbar from "./Toolbar";

const NoteEditor = lazy(() => import("./NoteEditor"));

const EditorArea = () => {
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const conflict = useEditorStore((s) => s.conflict);
  const recovering = useEditorStore((s) => s.recovering);
  const recoveryFailed = useEditorStore((s) => s.recoveryFailed);
  const recover = useEditorStore((s) => s.recover);
  const activePath = useEditorStore((s) => s.activePath);
  const body = useEditorStore((s) => s.body);
  const loadCounter = useEditorStore((s) => s.loadCounter);
  const markRichDirty = useEditorStore((s) => s.markRichDirty);
  const onChangeMarkdown = useEditorStore((s) => s.markDirty);
  const rename = useVaultStore((s) => s.rename);
  const viewMode = useUiStore((s) => s.viewMode);
  const emptyHintDismissed = useUiStore((s) => s.emptyHintDismissed);
  const dismissEmptyHint = useUiStore((s) => s.dismissEmptyHint);
  const wide = useSettingsStore((s) => s.editorWidth) === "wide";
  const t = useSettingsStore((s) => s.t);

  // Esc dismisses the empty-state card (click-outside handled on the backdrop)
  useEffect(() => {
    if (activePath || emptyHintDismissed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
      if (!document.querySelector("dialog[open], [role=alertdialog]")) dismissEmptyHint();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activePath, emptyHintDismissed, dismissEmptyHint]);

  const onRenameTitle = async (newName: string) => {
    if (!activePath) return;
    await rename(activePath, newName);
  };

  return (
    <div className="flex h-full w-full min-w-0 flex-col">
      <TabBar />
      {conflict && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b bg-muted px-4 py-2 text-sm"
        >
          <span className="flex-1">{recoveryFailed ? t.recoveryFailed : t.noteConflict}</span>
          <Button
            size="sm"
            disabled={recovering}
            onClick={async () => {
              await recover("copy");
              await useVaultStore.getState().loadTree();
            }}
          >
            {t.copyDraft}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={recovering}
            onClick={() => {
              void recover("reload");
            }}
          >
            {t.reloadDisk}
          </Button>
        </div>
      )}
      {activePath ? (
        <div id="note-panel" role="tabpanel" aria-labelledby="active-note-tab" className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-6 pt-2 pb-1">
            <Breadcrumb path={activePath} onRename={onRenameTitle} />
            <Toolbar />
          </div>
          <div className="flex min-h-0 w-full flex-1">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {viewMode === "rich" ? (
                <Suspense fallback={null}>
                  <NoteEditor
                    body={body}
                    loadCounter={loadCounter}
                    wide={wide}
                    onChangeMarkdown={markRichDirty}
                  />
                </Suspense>
              ) : (
                <SourceEditor
                  ref={sourceRef}
                  key={`${activePath}:${loadCounter}:source`}
                  wide={wide}
                  onChangeMarkdown={onChangeMarkdown}
                />
              )}
            </div>
            <RightPanel sourceRef={sourceRef} />
          </div>
        </div>
      ) : emptyHintDismissed ? (
        <div className="flex h-full w-full items-center justify-center text-sm text-muted-foreground">
          {formatShortcut("mod+n")} {t.newNote} · {formatShortcut("mod+k")} {t.cmdSearch} ·{" "}
          {formatShortcut("mod+p")} {t.cmdPalette}
        </div>
      ) : (
        <div className="flex h-full w-full items-center justify-center" onClick={dismissEmptyHint}>
          <div
            className="relative flex w-[320px] flex-col items-center gap-4 rounded-xl border border-border bg-card p-8 text-card-foreground shadow-warm"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-accent/10 hover:text-foreground"
              title={t.closeEsc}
              onClick={dismissEmptyHint}
            >
              <XIcon size={14} />
            </button>
            <NotebookPenIcon size={32} className="text-muted-foreground" />
            <div className="text-center">
              <p className="text-sm font-semibold">{t.startWriting}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t.emptyHintDesc}</p>
            </div>
            <div className="flex w-full flex-col gap-2">
              <Button
                onClick={() =>
                  void buildCommands()
                    .find((c) => c.id === "file.new-note")!
                    .run()
                }
              >
                {t.newNote}
              </Button>
              <Button variant="outline" onClick={() => useUiStore.getState().setSearchOpen(true)}>
                {t.searchNotes}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EditorArea;
