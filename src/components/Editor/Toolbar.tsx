import {
  FileCode2Icon,
  InfoIcon,
  ListTreeIcon,
  MoveHorizontalIcon,
  SparklesIcon,
} from "lucide-react";
import { useUiStore } from "@/store/UiStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { useEditorStore } from "@/store/EditorStore";
import { cn } from "@/lib/utils";
import { buildCommands, titleWithShortcut } from "@/lib/commands";

const cmd = (id: string) => buildCommands().find((c) => c.id === id)!;

const ToolButton = ({
  title,
  active,
  onClick,
  children,
}: {
  title: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) => (
  <button
    className={cn(
      "grid h-7 w-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground",
      active && "bg-accent text-accent-foreground"
    )}
    aria-pressed={active}
    title={title}
    onClick={onClick}
  >
    {children}
  </button>
);

const Toolbar = () => {
  const t = useSettingsStore((s) => s.t);
  const viewMode = useUiStore((s) => s.viewMode);
  const rightPanel = useUiStore((s) => s.rightPanel);
  const toggleRightPanel = useUiStore((s) => s.toggleRightPanel);
  const setAiPanel = useUiStore((s) => s.setAiPanel);
  const editorWidth = useSettingsStore((s) => s.editorWidth);
  const setEditorWidth = useSettingsStore((s) => s.setEditorWidth);
  const saveStatus = useEditorStore((s) => s.saveStatus);

  return (
    <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
      <span role="status" className="mr-1 text-right text-xs text-muted-foreground">
        {saveStatus === "saving" && t.statusSaving}
        {saveStatus === "saved" && t.statusSaved}
        {saveStatus === "error" && t.statusError}
      </span>
      <ToolButton
        title={editorWidth === "normal" ? t.wideLayout : t.normalLayout}
        active={editorWidth === "wide"}
        onClick={() => setEditorWidth(editorWidth === "normal" ? "wide" : "normal")}
      >
        <MoveHorizontalIcon size={15} />
      </ToolButton>
      <ToolButton
        title={titleWithShortcut(cmd("view.source-toggle"))}
        active={viewMode === "source"}
        onClick={cmd("view.source-toggle").run}
      >
        <FileCode2Icon size={15} />
      </ToolButton>
      <ToolButton
        title={titleWithShortcut(cmd("view.outline"))}
        active={rightPanel === "outline"}
        onClick={() => toggleRightPanel("outline")}
      >
        <ListTreeIcon size={15} />
      </ToolButton>
      <ToolButton
        title={titleWithShortcut(cmd("view.properties"))}
        active={rightPanel === "properties"}
        onClick={() => toggleRightPanel("properties")}
      >
        <InfoIcon size={15} />
      </ToolButton>
      <ToolButton title={t.summarizeNote} onClick={() => setAiPanel("summarize")}>
        <SparklesIcon size={15} />
      </ToolButton>
    </div>
  );
};

export default Toolbar;
